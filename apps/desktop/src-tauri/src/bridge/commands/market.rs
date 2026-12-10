//! Market and control surface: terminal lifecycle, bridge/chart readers,
//! history and tick-profile requests, symbol search and the reconciliation
//! status reader.

use super::super::profile_live::{start_live_from_seed, wants_live_profile, LiveSeed};
use super::super::{
    build_streamed_tick_profile, build_tick_profile, cache_line, can_estimate,
    clear_profile_bar_slots, drop_live_profile, invalidate_validated_order_check,
    is_unavailable_other_symbol, log_decision, log_info, now_ms, series_slots, target_live_profile,
    ticks_slots, AccountView, BridgeState, BridgeStatus, HistoryRequest, IndicatorSeriesRequest,
    IndicatorTicksRequest, LiveTarget, MarketSnapshot, Mt5BackendState, Mt5BackendStatus,
    PortfolioView, ProfileSettings, ProfileSource, QuoteView, ReconciliationStatus, SourceDecision,
    SourceReason, State, SymbolInfoRequest, SymbolSearchRequest, SymbolSearchResultView,
    TickHistoryRequest, TickPageResult, TickProfileCancelledView, TickProfileProgress,
    TickProfileRequest, TickProfileResult,
};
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
pub(crate) fn get_market_snapshot(state: State<'_, BridgeState>) -> MarketSnapshot {
    state.market.lock().expect("market mutex poisoned").clone()
}

#[tauri::command]
pub(crate) fn get_quote_snapshot(state: State<'_, BridgeState>) -> Option<QuoteView> {
    state.quote.lock().expect("quote mutex poisoned").clone()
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
    symbol: String,
    timeframe: String,
    bars: u16,
) -> Result<(), String> {
    if let Some(cancelled) = request_history_inner(&state, symbol, timeframe, bars)? {
        let _ = app.emit("tick-profile-cancelled", cancelled);
    }
    Ok(())
}

/// Queues a new chart window. Returns the tick-profile load it had to drop
/// (a different symbol), so the caller can tell the frontend it was cancelled.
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
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    if !state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .supported_timeframes
        .contains(&request.timeframe)
    {
        return Err("timeframe is not supported by the connected EA".into());
    }
    invalidate_validated_order_check(state);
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
    // Profile data is timeframe-independent, so a same-symbol window request
    // (a timeframe switch) leaves the load running. A different symbol drops
    // it, and the awaiting frontend must hear about that like any cancel.
    let keeps_profile = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .cancelled_view()
        .is_some_and(|active| active.symbol == request.symbol);
    let cancelled = if keeps_profile {
        None
    } else {
        cancel_tick_profile_locked(state)
    };
    *state
        .pending_symbol_info
        .lock()
        .expect("symbol info mutex poisoned") = Some(SymbolInfoRequest {
        symbol: request.symbol,
    });
    *state
        .expected_symbol_info
        .lock()
        .expect("symbol info mutex poisoned") = None;
    state.wake_outbound();
    Ok(cancelled)
}

/// One older-history page, anchored strictly before `before_ms`. Kept separate
/// from [`request_history`] because a page must not disturb the live bar feed
/// (the EA's active-symbol/`last_bar` anchors), the symbol metadata, or the
/// tick-profile download the window request resets.
#[tauri::command]
pub(crate) fn request_history_page(
    state: State<'_, BridgeState>,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: i64,
) -> Result<(), String> {
    let request = HistoryRequest {
        symbol,
        timeframe,
        bars,
        before_ms: Some(before_ms),
    };
    request.validate().map_err(str::to_owned)?;
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    if !state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .supported_timeframes
        .contains(&request.timeframe)
    {
        return Err("timeframe is not supported by the connected EA".into());
    }
    // Latest page wins: replacing the expected slot also drops a page whose
    // response is still on the wire, so nothing stale can be prepended.
    *state
        .pending_history_page
        .lock()
        .expect("history page mutex poisoned") = Some(request);
    *state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = None;
    state.wake_outbound();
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
    key: String,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: Option<i64>,
) -> Result<(), String> {
    request_indicator_series_inner(&state, key, symbol, timeframe, bars, before_ms)
}

pub(crate) fn request_indicator_series_inner(
    state: &BridgeState,
    key: String,
    symbol: String,
    timeframe: String,
    bars: u16,
    before_ms: Option<i64>,
) -> Result<(), String> {
    let request = IndicatorSeriesRequest::build(key, symbol, timeframe, bars, before_ms, now_ms())?;
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    let chart_symbol_is_requested = {
        let market = state.market.lock().expect("market mutex poisoned");
        market.symbol.as_deref() == Some(request.page.symbol.as_str())
    };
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
    if !state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .supported_timeframes
        .contains(&request.page.timeframe)
    {
        return Err("timeframe is not supported by the connected EA".into());
    }
    series_slots(state).queue(request);
    state.wake_outbound();
    Ok(())
}

/// Read-only raw ticks for an indicator calculated on N-tick bars: a range of
/// the chart symbol, published on `indicator-ticks` and routed by the caller's
/// `key`, so several reads can be in flight at once. Kept apart from the tick
/// profile because it must not displace its request, cache or events, and it
/// never asks for price counts; it reuses the tick history message, so the wire
/// is unchanged.
#[tauri::command]
pub(crate) fn request_indicator_ticks(
    state: State<'_, BridgeState>,
    key: String,
    symbol: String,
    from_ms: i64,
    to_ms: i64,
    max_ticks: u32,
) -> Result<(), String> {
    request_indicator_ticks_inner(&state, key, symbol, from_ms, to_ms, max_ticks)
}

pub(crate) fn request_indicator_ticks_inner(
    state: &BridgeState,
    key: String,
    symbol: String,
    from_ms: i64,
    to_ms: i64,
    max_ticks: u32,
) -> Result<(), String> {
    let page_ticks_limit = state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned")
        .max_ticks_per_page;
    let request =
        IndicatorTicksRequest::build(key, symbol, from_ms, to_ms, max_ticks, page_ticks_limit)?;
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    if state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .as_deref()
        != Some(request.page.symbol.as_str())
    {
        return Err("symbol is not the chart's symbol".into());
    }
    ticks_slots(state).queue(request);
    state.wake_outbound();
    Ok(())
}

/// Loads the tick profile of a chart-symbol range. `live_until_ms` names the
/// range's own end when the frontend wants that window kept live after this
/// load; a missing or null value asks for a one-off profile.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) fn request_tick_profile(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    rows_layout: RowLayout,
    value_area_percent: u8,
    live_until_ms: Option<i64>,
) -> Result<(), String> {
    match start_tick_profile(
        &state,
        symbol,
        from_ms,
        end_ms,
        rows_layout,
        value_area_percent,
        live_until_ms,
    )? {
        ProfileStart::Ready(result) => {
            let _ = app.emit("tick-profile", *result);
        }
        ProfileStart::Loading(Some(progress)) => {
            let _ = app.emit("tick-profile-progress", progress);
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

/// Starts a tick-profile load of a chart-symbol range and records the window
/// the frontend wants kept live: only a live end after the request's own end
/// keeps anything live, every accepted request supersedes the previous window,
/// and a refused one leaves that window alone.
pub(crate) fn start_tick_profile(
    state: &BridgeState,
    symbol: String,
    from_ms: i64,
    end_ms: i64,
    layout: RowLayout,
    value_area_percent: u8,
    live_until_ms: Option<i64>,
) -> Result<ProfileStart, String> {
    layout
        .validate_request()
        .map_err(|error| error.to_string())?;
    let value_area = value_area_fraction(value_area_percent).map_err(|error| error.to_string())?;
    let session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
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
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    if state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .as_deref()
        != Some(symbol.as_str())
    {
        return Err("profile symbol does not match the active chart".into());
    }
    // Every accepted request supersedes the previous live window, including
    // one that keeps nothing live.
    target_live_profile(state, live_target(&symbol, from_ms, end_ms, live_until_ms));
    let profile = TickProfileRequest {
        wire: wire.clone(),
        settings: ProfileSettings { layout, value_area },
    };
    // Invalidate the old wire request before creating a new generation.  A
    // response already in flight retains its old generation and is ignored.
    *state
        .pending_tick_profile
        .lock()
        .expect("tick profile mutex poisoned") = None;
    *state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned") = None;
    clear_profile_bar_slots(state);
    let supported_timeframes = state
        .status
        .lock()
        .expect("bridge status mutex poisoned")
        .supported_timeframes
        .clone();
    let (cached, progress) = {
        let mut controller = state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned");
        let gaps = controller.begin(profile.clone());
        if gaps.is_empty() {
            let final_page =
                if let Some((compact, request)) = controller.final_streamed_from_cache() {
                    Ok(TickPageResult::Streamed(compact, request))
                } else {
                    controller
                        .final_from_cache()
                        .map(|(snapshot, request)| TickPageResult::Final(snapshot, request))
                };
            controller.finish();
            (Some(final_page), None)
        } else {
            (None, controller.progress())
        }
    };
    if let Some(snapshot) = cached {
        drop(session_work);
        let (built, request, seed) = match snapshot.map_err(str::to_owned)? {
            TickPageResult::Final(snapshot, request) => {
                let seed = wants_live_profile(state, &request)
                    .then_some(&snapshot)
                    .and_then(LiveSeed::from_snapshot);
                (build_tick_profile(state, snapshot, &request), request, seed)
            }
            TickPageResult::Streamed(compact, request) => {
                let seed = wants_live_profile(state, &request)
                    .then(|| LiveSeed::from_counts(compact.counts.clone(), compact.complete));
                (
                    build_streamed_tick_profile(state, compact, &request),
                    request,
                    seed,
                )
            }
            _ => return Err("invalid cached profile result".into()),
        };
        let result = built.map_err(str::to_owned)?;
        // A cached profile keeps the window the frontend asked for live too.
        start_live_from_seed(state, &request, seed);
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
            .begin_estimate(&supported_timeframes);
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
    symbol: &str,
    from_ms: i64,
    end_ms: i64,
    live_until_ms: Option<i64>,
) -> Option<LiveTarget> {
    let live_until_ms = live_until_ms.filter(|until_ms| *until_ms > end_ms)?;
    Some(LiveTarget {
        symbol: symbol.to_owned(),
        from_ms,
        to_ms: end_ms,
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
) -> Result<(), String> {
    if let Some(cancelled) = cancel_active_tick_profile(&state) {
        let _ = app.emit("tick-profile-cancelled", cancelled);
    }
    Ok(())
}

pub(crate) fn cancel_active_tick_profile(state: &BridgeState) -> Option<TickProfileCancelledView> {
    let _session_work = state
        .session_work
        .lock()
        .expect("bridge session mutex poisoned");
    cancel_tick_profile_locked(state)
}

/// Cancels the active profile load; the caller already holds `session_work`.
/// The live window it seeded goes with the load, so nothing keeps following
/// the chart symbol. Returns the view the frontend needs to stop waiting for
/// it.
fn cancel_tick_profile_locked(state: &BridgeState) -> Option<TickProfileCancelledView> {
    drop_live_profile(state);
    *state
        .pending_tick_profile
        .lock()
        .expect("tick profile mutex poisoned") = None;
    *state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned") = None;
    clear_profile_bar_slots(state);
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
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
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
