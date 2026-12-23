//! Frames of the desktop's indicator series route (see
//! [`super::super::indicator_series`]): the page snapshots and correlated errors
//! of the requests it issued. They are matched by their `rust-series-` ids, so
//! the chart's window and page slots never see them.

use super::super::{
    accept_profile_bars_page, bridge_emit, claim_for_session, end_profile_bars_read, log_warn,
    mark_unavailable_other_symbol, series_slots, BridgeState, Inbound, InboundOutcome,
    IndicatorSeriesUnavailableView, IndicatorSeriesView, UNAVAILABLE_OTHER_SYMBOL_MESSAGE,
};
use trading_core::protocol::{ErrorCode, HistorySnapshot};

/// The open chart that awaits the series `request_id`, if any.
fn awaiting_series_chart(state: &BridgeState, request_id: &str) -> Option<BridgeState> {
    state
        .open_charts()
        .into_iter()
        .find(|chart| series_slots(chart).awaits(request_id))
}

/// Whether `symbol` is one the chart is not showing. The route serves those only
/// through the EA's `other_symbol_series` capability, so a broker that does not
/// list the symbol answers every page of it with no candle.
fn is_other_symbol(chart: &BridgeState, symbol: &str) -> bool {
    chart
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .as_deref()
        != Some(symbol)
}

/// Handles `snapshot` when it answers an awaited series request; `None` when it
/// is not one, so the caller keeps routing it. The caller holds the session gate.
pub(super) fn series_snapshot(
    inbound: &Inbound<'_>,
    snapshot: &HistorySnapshot,
) -> Option<InboundOutcome> {
    let chart = awaiting_series_chart(inbound.state, &snapshot.request_id)?;
    let request = series_slots(&chart).take_awaited(&snapshot.request_id)?;
    if snapshot.validate(&request.page).is_err() {
        return Some(InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid history snapshot",
        ));
    }
    if accept_profile_bars_page(&chart, inbound.events, &request.key, snapshot) {
        return Some(InboundOutcome::Continue);
    }
    // The newest page of another symbol came back empty: the broker holds no
    // history for it at all, so the read ends here and the session stops asking.
    if request.before_ms.is_none()
        && snapshot.candles.is_empty()
        && is_other_symbol(&chart, &snapshot.symbol)
    {
        mark_unavailable_other_symbol(&chart, &snapshot.symbol);
        bridge_emit(
            inbound.events,
            "indicator-series-unavailable",
            IndicatorSeriesUnavailableView {
                chart_id: chart.chart_id.as_str().to_owned(),
                key: request.key,
                symbol: snapshot.symbol.clone(),
                timeframe: snapshot.timeframe.clone(),
                message: UNAVAILABLE_OTHER_SYMBOL_MESSAGE.to_owned(),
            },
        );
        return Some(InboundOutcome::Continue);
    }
    bridge_emit(
        inbound.events,
        "indicator-series",
        IndicatorSeriesView {
            chart_id: chart.chart_id.as_str().to_owned(),
            key: request.key,
            symbol: snapshot.symbol.clone(),
            timeframe: snapshot.timeframe.clone(),
            complete: snapshot.complete,
            before_ms: request.before_ms,
            candles: snapshot.candles.clone(),
        },
    );
    Some(InboundOutcome::Continue)
}

/// A correlated series failure (the EA could not synchronize that timeframe in
/// time). Only that key ends, with the EA's message; the session and every other
/// request stay up. A stale id, whose key was answered or replaced, is ignored
/// like a stale page.
pub(super) fn series_error(
    inbound: &Inbound<'_>,
    request_id: &str,
    message: String,
) -> InboundOutcome {
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        let Some(chart) = awaiting_series_chart(inbound.state, request_id) else {
            return;
        };
        let Some(request) = series_slots(&chart).take_awaited(request_id) else {
            return;
        };
        log_warn(&format!(
            "indicator series {} {} {} failed: {message}",
            request.key, request.page.symbol, request.page.timeframe
        ));
        // The host's own live bar read never reaches the frontend.
        if end_profile_bars_read(&chart, &request.key) {
            return;
        }
        // A broker that cannot serve another symbol will not serve it on the next
        // try either: the read that just failed is its last one this session.
        if is_other_symbol(&chart, &request.page.symbol) {
            mark_unavailable_other_symbol(&chart, &request.page.symbol);
        }
        bridge_emit(
            inbound.events,
            "indicator-series-unavailable",
            IndicatorSeriesUnavailableView {
                chart_id: chart.chart_id.as_str().to_owned(),
                key: request.key,
                symbol: request.page.symbol,
                timeframe: request.page.timeframe,
                message,
            },
        );
    });
    InboundOutcome::Continue
}
