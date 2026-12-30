use super::super::views::MarketSnapshotView;
use super::super::{
    bridge_emit, clear_indicator_series, clear_indicator_ticks, clear_profile_bar_slots,
    drop_chart_tick_read, drop_footprint_feed, drop_live_profile, follow_chart_tick_quote,
    follow_footprint_quote, follow_profile_bars_quote, follow_profile_quote, footprint_needed,
    invalidate_validated_order_check, reset_live_ticks, retain_live_reads, start_footprint_read,
    AccountSnapshot, AccountView, BarUpdate, BridgeEvents, BridgeState, MarketSnapshot,
    QuoteUpdate, QuoteView,
};
use crate::chart_footprint;
use std::sync::Arc;

pub(crate) fn publish_market(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    session_id: &str,
    snapshot: MarketSnapshot,
) {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    publish_market_inner(events, state, session_id, snapshot);
}

/// Applies and publishes a market snapshot while the caller owns
/// `state.session_work`; use this only inside a session-scoped critical section.
pub(crate) fn publish_market_inner(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    session_id: &str,
    snapshot: MarketSnapshot,
) {
    if !state.is_current_session(session_id) {
        return;
    }
    let active_chart = state.is_active_chart();
    let symbol_changed = {
        let mut market = state.market.lock().expect("market mutex poisoned");
        let changed = market.symbol != snapshot.symbol;
        *market = snapshot.clone();
        changed
    };
    if symbol_changed {
        // A page still in flight belongs to the symbol being replaced; dropping
        // the expectation makes the bridge ignore its response instead of
        // emitting a `history-page` for a series the chart no longer shows.
        state.clear_history_page_slots();
        // The chart's series, its own tick reads, its footprint feed, its live
        // profile windows, its streamed ticks and its quote belong to the symbol
        // being replaced, whichever chart it is.
        clear_indicator_series(state);
        clear_indicator_ticks(state);
        drop_chart_tick_read(state);
        drop_footprint_feed(state);
        drop_live_profile(state);
        drop_profile_bars_for_other_symbol(state, snapshot.symbol.as_deref());
        clear_chart_symbol_state(state);
        // The checked order request is read for the active chart's market, so
        // another chart's symbol change leaves it alone.
        if active_chart {
            invalidate_validated_order_check(state);
        }
    }
    // The chart footprint computes over the window the bridge just accepted for this session, on the
    // chart the handle works on: a background chart's window restarts no other chart's read, and its
    // own footprint reads it when it is on and the chart draws no tick-built series. A snapshot with
    // no symbol or timeframe (the handshake's empty reset) has no chart to compute over, so it reads
    // nothing.
    read_footprint(state, &snapshot);
    bridge_emit(
        events,
        "market-snapshot",
        MarketSnapshotView {
            chart_id: state.chart_id.as_str().to_owned(),
            snapshot,
        },
    );
}

/// Drops what the chart the handle works on holds for its previous symbol: the
/// streamed live ticks its live reads followed and its quote. Only that chart
/// is touched, whichever chart it is.
pub(crate) fn clear_chart_symbol_state(state: &BridgeState) {
    // The ticks the live reads of the symbol being replaced followed are stale.
    reset_live_ticks(state);
    *state.quote.lock().expect("quote mutex poisoned") = None;
}

/// Drops what the active chart's previous symbol leaves behind: the checked order
/// request, which the order ticket reads for the active chart's market, and the
/// newly active chart's own live ticks and quote.
pub(crate) fn clear_active_symbol_state(state: &BridgeState) {
    invalidate_validated_order_check(state);
    clear_chart_symbol_state(state);
}

/// Drops the chart's profile bar request when it reads another symbol: a profile
/// bar page of the old symbol must not paint the new one.
fn drop_profile_bars_for_other_symbol(state: &BridgeState, symbol: Option<&str>) {
    let dropped = state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .drop_bar_job_for_other_symbol(symbol);
    if dropped {
        clear_profile_bar_slots(state);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BarUpdateAcceptance {
    Applied,
    Stale,
    Invalid,
}

/// Validates and applies one live candle directly to the stored market of the
/// chart the handle works on. The common path replaces the last candle in place
/// and never clones the full (up to 1000 element) history vector.
pub(crate) fn accept_bar_update(
    state: &BridgeState,
    session_id: &str,
    update: &BarUpdate,
) -> BarUpdateAcceptance {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    if !state.is_current_session(session_id) {
        return BarUpdateAcceptance::Stale;
    }
    if update.validate(&update.symbol, &update.timeframe).is_err() {
        return BarUpdateAcceptance::Invalid;
    }
    let mut market = state.market.lock().expect("market mutex poisoned");
    // After a symbol or chart change the EA sends bars of the old feed until it
    // reads the new chart_feed_request.
    if market.symbol.as_deref() != Some(update.symbol.as_str())
        || market.timeframe.as_deref() != Some(update.timeframe.as_str())
    {
        return BarUpdateAcceptance::Stale;
    }

    // Set when the accepted bar lands before the newest one: it changed the
    // history the reads already hold, so the window's ticks are read again
    // instead of keeping the spans of the old window.
    let mut rewrote_history = false;
    if let Some(last) = market.candles.last_mut() {
        if last.time_ms == update.candle.time_ms {
            *last = update.candle.clone();
            return BarUpdateAcceptance::Applied;
        }
        if last.time_ms < update.candle.time_ms {
            market.candles.push(update.candle.clone());
        } else if let Some(existing) = market
            .candles
            .iter_mut()
            .rev()
            .find(|candle| candle.time_ms == update.candle.time_ms)
        {
            *existing = update.candle.clone();
            return BarUpdateAcceptance::Applied;
        } else {
            market.candles.push(update.candle.clone());
            market.candles.sort_by_key(|candle| candle.time_ms);
            rewrote_history = true;
        }
    } else {
        market.candles.push(update.candle.clone());
    }
    if market.candles.len() > 1000 {
        market.candles.remove(0);
    }
    drop(market);
    if rewrote_history {
        // After the trim, so the read covers the window this chart keeps, whose stored market the
        // bar update replaced.
        read_stored_window(state);
    }
    BarUpdateAcceptance::Applied
}

/// Reads the stored window's ticks for the chart footprint and any observer of them: a chart that
/// turned its footprint on after the window loaded asks for them the moment it does, unless it draws
/// a tick-built series, whose footprints its own ticks name.
pub(crate) fn read_footprint_ticks(state: &BridgeState) {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    read_stored_window(state);
}

/// Reads the stored window's ticks of the chart the handle works on; the caller already holds
/// `session_work`.
pub(crate) fn read_stored_window(state: &BridgeState) {
    let market = state.market.lock().expect("market mutex poisoned").clone();
    read_footprint(state, &market);
}

/// Resolves the chart footprint's row width from `market`'s window and starts the read of that
/// window's ticks when the chart asked for a footprint of the window's bars and draws no tick-built
/// series — such a series computes its own — or, on the active chart, an observer needs them. A chart
/// that needs neither costs no tick, and the row width comes from the window just accepted, never
/// from a live tick, so the rows do not move while the chart reads them. The caller holds
/// `session_work`.
fn read_footprint(state: &BridgeState, market: &MarketSnapshot) {
    let Some(symbol) = market.symbol.as_deref() else {
        return;
    };
    // A snapshot without a timeframe is the handshake's empty reset: no chart to publish rows for.
    if market.timeframe.is_none() {
        return;
    }
    let mintick = chart_footprint::mintick_of(state, symbol);
    chart_footprint::resolve_row_size(state, &market.candles, mintick);
    if footprint_needed(state) {
        start_footprint_read(state, symbol, &market.candles);
    }
}

/// Accepts one quote for the chart `state` works on, taking the session gate itself. A live quote
/// update already holds `session_work` and calls [`accept_quote_locked`]; this entry is the one a
/// caller outside that gate uses.
#[allow(dead_code)]
pub(crate) fn accept_quote(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    session_id: &str,
    quote: QuoteUpdate,
) -> Option<QuoteView> {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    accept_quote_locked(events, state, session_id, quote)
}

/// Accepts one quote for the chart `state` works on; the caller already holds `session_work`.
pub(crate) fn accept_quote_locked(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    session_id: &str,
    quote: QuoteUpdate,
) -> Option<QuoteView> {
    if !state.is_current_session(session_id) {
        return None;
    }
    // A quote is offered to the chart of the handle it is given: only the chart
    // showing the quote's symbol takes it, and that chart's live reads follow it.
    let market = state.market.lock().expect("market mutex poisoned");
    let symbol = market.symbol.as_deref()?;
    if quote.validate(symbol).is_err() {
        return None;
    }
    drop(market);
    // The quote only says the chart symbol traded: the forming bar's footprint comes from MT5's tick
    // history, which the quote makes the host read again, as far as the quote's own millisecond.
    follow_footprint_quote(state, events, quote.time_ms);
    // The tick chart's live bars come from MT5's tick history too, as far as the quote's own
    // millisecond.
    follow_chart_tick_quote(state, quote.time_ms);
    // The open price profile's ticks come from MT5's tick history too, so the quote asks for them.
    follow_profile_quote(state, quote.time_ms);
    // The open profile's live bar windows read their newest bars from that history too.
    follow_profile_bars_quote(state, quote.time_ms);
    // The live reads just followed are the only bound on the streamed ticks: the buffer keeps what
    // they may still ask for and nothing else.
    retain_live_reads(state);
    let view = QuoteView::from(quote);
    *state.quote.lock().expect("quote mutex poisoned") = Some(view.clone());
    Some(view)
}

pub(crate) fn accept_account(
    state: &BridgeState,
    session_id: &str,
    account: AccountSnapshot,
) -> Result<Option<AccountView>, &'static str> {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    if account.validate().is_err() {
        return Err("invalid account snapshot");
    }
    if !state.is_current_session(session_id) {
        return Ok(None);
    }
    let status = state.status.lock().expect("bridge status mutex poisoned");
    if status.account.as_deref() != Some(account.account_login.as_str())
        || status.server.as_deref() != Some(account.broker_server.as_str())
    {
        return Err("account identity changed");
    }
    let view = AccountView::from(account);
    let mut account = state.account.lock().expect("account mutex poisoned");
    let contract_changed = account.as_ref().map_or(true, |previous| {
        previous.currency != view.currency
            || previous.currency_digits != view.currency_digits
            || previous.leverage != view.leverage
            || previous.margin_mode != view.margin_mode
            || previous.trade_allowed != view.trade_allowed
            || previous.expert_allowed != view.expert_allowed
            || previous.account_trade_mode != view.account_trade_mode
    });
    *account = Some(view.clone());
    drop(account);
    // Equity/free-margin ticks do not change the checked request. The EA runs
    // a new OrderCheck over the exact request immediately before OrderSend.
    if contract_changed {
        invalidate_validated_order_check(state);
    }
    Ok(Some(view))
}
