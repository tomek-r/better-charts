//! Frames of the desktop's indicator series route (see
//! [`super::super::indicator_series`]): the page snapshots and correlated errors
//! of the requests it issued. They are matched by their `rust-series-` ids, so
//! the chart's window and page slots never see them.

use super::super::{
    accept_profile_bars_page, bridge_emit, end_profile_bars_read,
    indicator_series::IndicatorSeriesRequest, indicator_slots::answer_every_read,
    indicator_slots::fail_awaited_reads, indicator_slots::take_awaited_reads, log_warn,
    mark_unavailable_other_symbol, series_slots, BridgeEvents, BridgeState, Inbound,
    InboundOutcome, IndicatorSeriesUnavailableView, IndicatorSeriesView,
    UNAVAILABLE_OTHER_SYMBOL_MESSAGE,
};
use std::sync::Arc;
use trading_core::protocol::{ErrorCode, HistorySnapshot};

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

/// Handles `snapshot` when it answers an awaited series request — of every open
/// chart, and of every read that awaits its id, also two of one chart; `None`
/// when no read awaits it, so the caller keeps routing it. The caller holds the
/// session gate.
pub(super) fn series_snapshot(
    inbound: &Inbound<'_>,
    snapshot: &HistorySnapshot,
) -> Option<InboundOutcome> {
    answer_every_read(
        take_awaited_reads(inbound.state, &snapshot.request_id, series_slots),
        |chart, request| answer_series_read(&chart, inbound.events, request, snapshot),
    )
}

/// Answers the one series read `request` of `chart` with the EA's candles, or
/// with the frame error the caller reports when the page does not answer the
/// request it was claimed with.
fn answer_series_read(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorSeriesRequest,
    snapshot: &HistorySnapshot,
) -> Option<InboundOutcome> {
    if snapshot.validate(&request.page).is_err() {
        return Some(InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid history snapshot",
        ));
    }
    if accept_profile_bars_page(chart, events, &request.key, snapshot) {
        return None;
    }
    // The newest page of another symbol came back empty: the broker holds no
    // history for it at all, so the read ends here and the session stops asking.
    if request.before_ms.is_none()
        && snapshot.candles.is_empty()
        && is_other_symbol(chart, &snapshot.symbol)
    {
        mark_unavailable_other_symbol(chart, &snapshot.symbol);
        bridge_emit(
            events,
            "indicator-series-unavailable",
            IndicatorSeriesUnavailableView {
                chart_id: chart.chart_id.as_str().to_owned(),
                key: request.key,
                symbol: snapshot.symbol.clone(),
                timeframe: snapshot.timeframe.clone(),
                message: UNAVAILABLE_OTHER_SYMBOL_MESSAGE.to_owned(),
            },
        );
        return None;
    }
    bridge_emit(
        events,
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
    None
}

/// A correlated series failure (the EA could not synchronize that timeframe in
/// time). Only the reads awaiting that id end, each with the EA's message; the
/// session and every other request stay up. A stale id, whose reads were answered
/// or replaced, is ignored like a stale page.
pub(super) fn series_error(
    inbound: &Inbound<'_>,
    request_id: &str,
    message: String,
) -> InboundOutcome {
    fail_awaited_reads(inbound, request_id, series_slots, |chart, request| {
        fail_series_read(chart, inbound.events, request, &message)
    })
}

/// Ends the one series read `request` of `chart` with the EA's `message`.
fn fail_series_read(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorSeriesRequest,
    message: &str,
) {
    log_warn(&format!(
        "indicator series {} {} {} failed: {message}",
        request.key, request.page.symbol, request.page.timeframe
    ));
    // The host's own live bar read never reaches the frontend.
    if end_profile_bars_read(chart, &request.key) {
        return;
    }
    // A broker that cannot serve another symbol will not serve it on the next
    // try either: the read that just failed is its last one this session.
    if is_other_symbol(chart, &request.page.symbol) {
        mark_unavailable_other_symbol(chart, &request.page.symbol);
    }
    bridge_emit(
        events,
        "indicator-series-unavailable",
        IndicatorSeriesUnavailableView {
            chart_id: chart.chart_id.as_str().to_owned(),
            key: request.key,
            symbol: request.page.symbol,
            timeframe: request.page.timeframe,
            message: message.to_owned(),
        },
    );
}
