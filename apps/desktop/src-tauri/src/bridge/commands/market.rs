//! Market and control surface: terminal lifecycle, bridge/chart readers,
//! history and tick-profile requests, symbol search and the reconciliation
//! status reader.

use super::super::profile_live::{
    keep_live_windows_of, release_live_window, replace_live_window, start_live_profile,
    wants_live_profile, PROFILE_BARS_LIVE_KEY,
};
use super::super::{
    cache_line, cached_tick_size, can_estimate, clear_profile_request_slots,
    invalidate_validated_order_check, is_unavailable_other_symbol, log_decision, log_info, now_ms,
    series_slots, session_gate, supported_timeframes, ticks_slots, AccountView, BridgeState,
    BridgeStatus, ChartEvent, HistoryRequest, IndicatorSeriesRequest, IndicatorTicksRequest,
    LiveTarget, MarketSnapshot, Mt5BackendState, Mt5BackendStatus, PortfolioView, ProfileSettings,
    ProfileSource, QuoteView, ReconciliationStatus, SourceDecision, SourceReason, State,
    SymbolInfoRequest, SymbolSearchRequest, SymbolSearchResultView, TickHistoryRequest,
    TickProfileCancelledView, TickProfileProgress, TickProfileRequest, TickProfileResult,
};
use super::{require_connected, require_supported_timeframe, shows_symbol};
use tauri::Emitter;
use trading_core::volume_profile::{value_area_fraction, RowLayout};

/// Async so the process inspection (PowerShell on Windows takes hundreds of
/// milliseconds) runs off the main thread, which sync commands would block.
#[tauri::command]
pub(crate) async fn get_mt5_backend_status(
    state: State<'_, Mt5BackendState>,
) -> Result<Mt5BackendStatus, String> {
    let backend = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backend.status())
        .await
        .map_err(|error| format!("MT5 status inspection failed: {error}"))
}

/// Manual control op — allowed regardless of the auto-start flag; refuses to
/// double-start an already-running terminal.
#[tauri::command]
pub(crate) fn start_mt5_backend(
    state: State<'_, Mt5BackendState>,
) -> Result<Mt5BackendStatus, String> {
    state.start()
}

#[tauri::command]
pub(crate) fn stop_mt5_backend(
    state: State<'_, Mt5BackendState>,
) -> Result<Mt5BackendStatus, String> {
    state.stop()
}

#[tauri::command]
pub(crate) fn get_bridge_status(state: State<'_, BridgeState>) -> BridgeStatus {
    state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .clone()
}

#[tauri::command]
pub(crate) fn get_market_snapshot(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
) -> Result<MarketSnapshot, String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    let snapshot = chart.market.lock().expect("market mutex poisoned").clone();
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn get_quote_snapshot(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
) -> Result<Option<QuoteView>, String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    let quote = chart.quote.lock().expect("quote mutex poisoned").clone();
    Ok(quote)
}

#[tauri::command]
pub(crate) fn get_account_snapshot(state: State<'_, BridgeState>) -> Option<AccountView> {
    state
        .account
        .lock()
        .expect("account mutex poisoned")
        .clone()
}

#[tauri::command]
pub(crate) fn get_portfolio_snapshot(state: State<'_, BridgeState>) -> Option<PortfolioView> {
    state
        .portfolio
        .lock()
        .expect("portfolio mutex poisoned")
        .clone()
}

#[tauri::command]
pub(crate) fn request_history(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    symbol: String,
    timeframe: String,
    bars: u16,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    if let Some(cancelled) = request_history_inner(&chart, symbol, timeframe, bars)? {
        let _ = app.emit("tick-profile-cancelled", ChartEvent::new(&chart, cancelled));
    }
    Ok(())
}

/// Queues a new chart window on the chart the handle works on; no other chart's
/// selection changes. Returns the tick-profile load this chart had to drop (a
/// different symbol), so the caller can tell the frontend it was cancelled. The
/// chart keeps only the live windows of the new symbol and cancels its own
/// profile load of another symbol; only the active chart also queues the symbol
/// metadata lookup.
pub(crate) fn request_history_inner(
    state: &BridgeState,
    symbol: String,
    timeframe: String,
    bars: u16,
) -> Result<Option<TickProfileCancelledView>, String> {
    let request = HistoryRequest {
        symbol,
        timeframe,
        bars,
        before_ms: None,
    };
    request.validate().map_err(str::to_owned)?;
    let _gate = session_gate(state)?;
    require_connected(state)?;
    require_supported_timeframe(state, &request.timeframe)?;
    if state.is_active_chart() {
        invalidate_validated_order_check(state);
    }
    *state
        .pending_history
        .lock()
        .expect("history mutex poisoned") = Some(request.clone());
    // A new window is a new selection: any lazy-loading page in flight or queued
    // belongs to the symbol/timeframe being replaced, so it is dropped here.
    *state
        .pending_history_page
        .lock()
        .expect("history page mutex poisoned") = None;
    *state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = None;
    let cancelled = if state.is_active_chart() {
        apply_active_window_selection(state, &request.symbol)
    } else {
        apply_window_selection(state, &request.symbol)
    };
    state.wake_outbound();
    Ok(cancelled)
}

/// Applies a selected window's symbol to the reads of the chart the handle works
/// on: its live windows follow that symbol, and its tick profile load of another
/// symbol is cancelled (returned for the frontend).
fn apply_window_selection(state: &BridgeState, symbol: &str) -> Option<TickProfileCancelledView> {
    // Live windows follow the chart symbol: a window keyed to another symbol
    // must not keep following once the selection moved on.
    keep_live_windows_of(state, symbol);
    // Profile data is timeframe-independent, so a same-symbol window request
    // (a timeframe switch) leaves the load running. A different symbol drops
    // it, and the awaiting frontend must hear about that like any cancel.
    let keeps_profile = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .cancelled_view()
        .is_some_and(|active| active.symbol.as_str() == symbol);
    if keeps_profile {
        return None;
    }
    cancel_tick_profile_locked(state)
}

/// Applies a selected window's symbol to the active chart's reads and queues the
/// symbol metadata lookup for it.
pub(crate) fn apply_active_window_selection(
    state: &BridgeState,
    symbol: &str,
) -> Option<TickProfileCancelledView> {
    let cancelled = apply_window_selection(state, symbol);
    *state
        .pending_symbol_info
        .lock()
        .expect("symbol info mutex poisoned") = Some(SymbolInfoRequest {
        symbol: symbol.to_owned(),
    });
    *state
        .expected_symbol_info
        .lock()
        .expect("symbol info mutex poisoned") = None;
    cancelled
}

/// One older-history page, anchored strictly before `before_ms`. Kept separate
/// from [`request_history`] because a page must not disturb the live bar feed
/// (the EA's active-symbol/`last_bar` anchors), the symbol metadata, or the
/// tick-profile download the window request resets.
#[tauri::command]
pub(crate) fn request_history_page(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: i64,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    let request = HistoryRequest {
        symbol,
        timeframe,
        bars,
        before_ms: Some(before_ms),
    };
    request.validate().map_err(str::to_owned)?;
    let _gate = session_gate(&chart)?;
    require_connected(&chart)?;
    require_supported_timeframe(&chart, &request.timeframe)?;
    // Latest page wins: replacing the expected slot also drops a page whose
    // response is still on the wire, so nothing stale can be prepended.
    *chart
        .pending_history_page
        .lock()
        .expect("history page mutex poisoned") = Some(request);
    *chart
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = None;
    chart.wake_outbound();
    Ok(())
}

/// Read-only candles for an indicator: any supported timeframe of the chart
/// symbol — or of another symbol once the EA negotiated `other_symbol_series` —
/// published on `indicator-series` and routed by the caller's `key`, so
/// several reads can be in flight at once. Kept apart from [`request_history`]
/// and [`request_history_page`] because it must not displace the chart's window
/// or its lazy pages, reset the live feed or cancel the tick profile; it reuses
/// the older-history page message, so the wire is unchanged.
#[tauri::command]
pub(crate) fn request_indicator_series(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    key: String,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: Option<i64>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    request_indicator_series_inner(&chart, key, symbol, timeframe, bars, before_ms)
}

pub(crate) fn request_indicator_series_inner(
    state: &BridgeState,
    key: String,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: Option<i64>,
) -> Result<(), String> {
    if key == PROFILE_BARS_LIVE_KEY {
        return Err("invalid indicator series key".into());
    }
    let request = IndicatorSeriesRequest::build(key, symbol, timeframe, bars, before_ms, now_ms())?;
    let _gate = session_gate(state)?;
    require_connected(state)?;
    let chart_symbol_is_requested = shows_symbol(state, &request.page.symbol);
    // Another symbol is read only when the EA negotiated `other_symbol_series`
    // for this session; without it the chart symbol is the only one served.
    let other_symbol_negotiated = state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .other_symbol_series;
    if !chart_symbol_is_requested && !other_symbol_negotiated {
        return Err("symbol is not the chart's symbol".into());
    }
    // This broker already answered the symbol with no history this session, so
    // another read of it only wastes a round trip: the chart symbol is served,
    // another one is refused before it is queued.
    if !chart_symbol_is_requested && is_unavailable_other_symbol(state, &request.page.symbol) {
        return Err("symbol is not available on this broker".into());
    }
    require_supported_timeframe(state, &request.page.timeframe)?;
    series_slots(state).queue(request);
    state.wake_outbound();
    Ok(())
}

/// Read-only raw ticks for an indicator calculated on N-tick bars: a range of
/// the chart symbol, published on `indicator-ticks` and routed by the caller's
/// `key`, so several reads can be in flight at once. Kept apart from the tick
/// profile because it must not displace its request, cache or events, and it
/// never asks for price counts; it reuses the tick history message, so the wire
/// is unchanged. `chart_id` names the open chart the read belongs to; `None`
/// asks for the active one.
#[tauri::command]
pub(crate) fn request_indicator_ticks(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    key: String,
    symbol: String,
    from_ms: i64,
    to_ms: i64,
    max_ticks: u32,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    request_indicator_ticks_inner(&chart, key, symbol, from_ms, to_ms, max_ticks)
}

pub(crate) fn request_indicator_ticks_inner(
    chart: &BridgeState,
    key: String,
    symbol: String,
    from_ms: i64,
    to_ms: i64,
    max_ticks: u32,
) -> Result<(), String> {
    let page_ticks_limit = chart
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned")
        .max_ticks_per_page;
    let request =
        IndicatorTicksRequest::build(key, symbol, from_ms, to_ms, max_ticks, page_ticks_limit)?;
    let _gate = session_gate(chart)?;
    require_connected(chart)?;
    if !shows_symbol(chart, &request.page.symbol) {
        return Err("symbol is not the chart's symbol".into());
    }
    ticks_slots(chart).queue(request);
    chart.wake_outbound();
    Ok(())
}

/// A live window a profile request names by its `key`, with the end it should
/// keep following until when it outlasts the requested range.
#[derive(Debug)]
pub(crate) struct LiveWindowRequest {
    key: String,
    live_until_ms: Option<i64>,
}

impl LiveWindowRequest {
    pub(crate) fn parse(
        live_key: Option<String>,
        live_until_ms: Option<i64>,
    ) -> Result<Option<Self>, String> {
        let Some(key) = live_key else {
            return if live_until_ms.is_some() {
                Err("a live window end requires a live key".into())
            } else {
                Ok(None)
            };
        };
        if key.is_empty() {
            return Err("a live window key must not be empty".into());
        }
        Ok(Some(Self { key, live_until_ms }))
    }
}

/// Loads the tick profile of a chart-symbol range on the open chart `chart_id`
/// names (`None` asks for the active one). `live_key` names the window the
/// frontend wants kept live after this load and `live_until_ms` its end;
/// omitting both asks for a one-off profile, while a live end requires a key.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) fn request_tick_profile(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    rows_layout: RowLayout,
    value_area_percent: u8,
    live_until_ms: Option<i64>,
    live_key: Option<String>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    let live = LiveWindowRequest::parse(live_key, live_until_ms)?;
    match start_tick_profile(
        &chart,
        symbol,
        from_ms,
        end_ms,
        rows_layout,
        value_area_percent,
        live,
    )? {
        ProfileStart::Ready(result) => {
            let _ = app.emit("tick-profile", ChartEvent::new(&chart, *result));
        }
        ProfileStart::Loading(Some(progress)) => {
            let _ = app.emit("tick-profile-progress", ChartEvent::new(&chart, progress));
        }
        ProfileStart::Loading(None) => {}
    }
    Ok(())
}

/// How a profile request started.
pub(crate) enum ProfileStart {
    /// The tick cache already covered the range.
    Ready(Box<TickProfileResult>),
    /// Work was queued: a bar estimate first when the symbol metadata and a
    /// bar timeframe allow one, otherwise the tick load directly.
    Loading(Option<TickProfileProgress>),
}

/// Starts a tick-profile load of a chart-symbol range on the chart the handle
/// works on and records the live window named by its key: a live end after the
/// request's own end keeps that key's window following, a shorter or missing live
/// end clears it, and a request without a live key leaves existing windows alone.
/// A refused request changes none of them.
pub(crate) fn start_tick_profile(
    state: &BridgeState,
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    layout: RowLayout,
    value_area_percent: u8,
    live: Option<LiveWindowRequest>,
) -> Result<ProfileStart, String> {
    layout
        .validate_request()
        .map_err(|error| error.to_string())?;
    let value_area = value_area_fraction(value_area_percent).map_err(|error| error.to_string())?;
    let session_work = session_gate(state)?;
    let wire = TickHistoryRequest {
        symbol: symbol.clone(),
        from_ms,
        to_ms: end_ms,
        max_ticks: state
            .transfer_limits
            .lock()
            .expect("transfer limits mutex poisoned")
            .max_ticks_per_page,
    };
    wire.validate().map_err(str::to_owned)?;
    require_connected(state)?;
    if !shows_symbol(state, &symbol) {
        return Err("profile symbol does not match the chart".into());
    }
    let profile = TickProfileRequest {
        wire: wire.clone(),
        settings: ProfileSettings { layout, value_area },
    };
    // A request naming a live window replaces only that key's window; a live
    // end at or before the request's own end clears it.
    if let Some(live) = live {
        let target = live_target(&live.key, &profile, live.live_until_ms, end_ms);
        replace_live_window(state, &live.key, target);
    }
    // Invalidate the old wire request before creating a new generation.  A
    // response already in flight retains its old generation and is ignored.
    clear_profile_request_slots(state);
    let supported = supported_timeframes(state);
    let (cached, progress) = {
        let mut controller = state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned");
        let gaps = controller.begin(profile.clone());
        if gaps.is_empty() {
            let final_page = controller.finished_from_cache();
            controller.finish();
            (Some(final_page), None)
        } else {
            (None, controller.progress())
        }
    };
    if let Some(cached_page) = cached {
        drop(session_work);
        let (ticks, request) = cached_page.map_err(str::to_owned)?;
        let (built, seed) = ticks.build(
            cached_tick_size(state, &request.wire.symbol),
            &request,
            wants_live_profile(state, &request),
        );
        let result = built.map_err(str::to_owned)?;
        // A cached profile keeps the window the frontend asked for live too.
        start_live_profile(state, &request, seed);
        log_info(&cache_line(&request, ProfileSource::Ticks));
        return Ok(ProfileStart::Ready(Box::new(result)));
    }
    // The load is not cached: ask the bars what it would cost before choosing
    // between the exact tick load and the approximate bar profile. Without the
    // metadata the estimate needs, the tick load starts directly.
    let estimate = if can_estimate(state, &symbol) {
        let first_page = state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .begin_estimate(&supported);
        if first_page.is_none() {
            log_decision(
                state,
                &profile,
                &SourceDecision::ticks(SourceReason::NoTimeframeFits),
            );
        }
        first_page
    } else {
        log_decision(
            state,
            &profile,
            &SourceDecision::ticks(SourceReason::NoSymbolMetadata),
        );
        None
    };
    if let Some(first_page) = estimate {
        *state
            .pending_profile_bars
            .lock()
            .expect("profile bars mutex poisoned") = Some(first_page);
    } else {
        *state
            .pending_tick_profile
            .lock()
            .expect("tick profile mutex poisoned") = Some(profile);
    }
    state.wake_outbound();
    drop(session_work);
    Ok(ProfileStart::Loading(progress))
}

/// The live window an accepted request asks for, `None` when the range ends
/// with the request: a live end at or before `end_ms` keeps nothing live.
fn live_target(
    key: &str,
    request: &TickProfileRequest,
    live_until_ms: Option<i64>,
    end_ms: i64,
) -> Option<LiveTarget> {
    let live_until_ms = live_until_ms.filter(|until_ms| *until_ms > end_ms)?;
    Some(LiveTarget {
        key: key.to_owned(),
        request: request.clone(),
        live_until_ms,
    })
}

/// The tests' entry point for a profile that keeps nothing live.
#[cfg(test)]
pub(crate) fn request_tick_profile_inner(
    state: &BridgeState,
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    layout: RowLayout,
    value_area_percent: u8,
) -> Result<ProfileStart, String> {
    start_tick_profile(
        state,
        symbol,
        from_ms,
        end_ms,
        layout,
        value_area_percent,
        None,
    )
}

#[tauri::command]
pub(crate) fn cancel_tick_profile(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    if let Some(cancelled) = cancel_active_tick_profile(&chart) {
        let _ = app.emit("tick-profile-cancelled", ChartEvent::new(&chart, cancelled));
    }
    Ok(())
}

/// Releases the live window the frontend keyed as `live_key` on the open chart
/// `chart_id` names (`None` asks for the active one); an unknown key is not an
/// error.
#[tauri::command]
pub(crate) fn release_live_tick_profile(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    live_key: String,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    release_live_window(&chart, &live_key);
    Ok(())
}

pub(crate) fn cancel_active_tick_profile(state: &BridgeState) -> Option<TickProfileCancelledView> {
    let _session_work = state
        .session_work
        .lock()
        .expect("bridge session mutex poisoned");
    cancel_tick_profile_locked(state)
}

/// Cancels the profile load of the chart the handle works on; the caller already
/// holds `session_work`. Live windows are keyed by the frontend, so a cancel
/// stops only the load and leaves them alone. Returns the view the frontend needs
/// to stop waiting for it; `None` when the chart had no load running.
pub(super) fn cancel_tick_profile_locked(state: &BridgeState) -> Option<TickProfileCancelledView> {
    clear_profile_request_slots(state);
    let mut controller = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned");
    let cancelled = controller.cancelled_view();
    controller.cancel();
    cancelled
}

#[tauri::command]
pub(crate) fn search_symbols(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    query: String,
    limit: u8,
) -> Result<(), String> {
    if let Some(view) = search_symbols_inner(&state, query, limit)? {
        let _ = app.emit("symbol-search-result", view);
    }
    Ok(())
}

/// Returns the cached-result view to publish immediately when no bridge
/// session is active, or `None` after queueing the live request for the EA.
pub(crate) fn search_symbols_inner(
    state: &BridgeState,
    query: String,
    limit: u8,
) -> Result<Option<SymbolSearchResultView>, String> {
    let query = query.trim().to_string();
    if query
        .chars()
        .any(|character| character.is_control() || matches!(character, '"' | '\\'))
    {
        return Err("search query contains unsupported characters".into());
    }
    let request = SymbolSearchRequest {
        query: query.clone(),
        limit,
    };
    request.validate().map_err(str::to_owned)?;
    let _gate = session_gate(state)?;
    if !state.has_session() {
        let symbols = state
            .symbol_cache
            .lock()
            .expect("symbol cache mutex poisoned")
            .cache
            .search(&query, limit)
            .into_iter()
            .map(Into::into)
            .collect();
        return Ok(Some(SymbolSearchResultView {
            source: "cached".into(),
            query,
            symbols,
        }));
    }
    *state
        .pending_symbol_search
        .lock()
        .expect("symbol search mutex poisoned") = Some(request);
    *state
        .expected_symbol_search
        .lock()
        .expect("symbol search mutex poisoned") = None;
    state.wake_outbound();
    Ok(None)
}

/// Last-wins outcome for a live `symbol_search_result` message.
pub(crate) enum SymbolSearchOutcome {
    /// A newer request replaced this one, or no request is expected.
    Stale,
    /// The payload failed protocol validation.
    Invalid,
    /// The result matched the expected request and was cached.
    Accepted(SymbolSearchResultView),
}

#[tauri::command]
pub(crate) fn get_reconciliation_status(state: State<'_, BridgeState>) -> ReconciliationStatus {
    state
        .reconciliation_status
        .lock()
        .expect("reconciliation status mutex poisoned")
        .clone()
}
