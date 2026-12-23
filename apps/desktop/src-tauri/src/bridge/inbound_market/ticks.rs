//! Frames of the desktop's indicator ticks route (see
//! [`super::super::indicator_ticks`]): the raw tick pages and correlated errors
//! of the requests it issued, plus the requests the EA stopped answering. They
//! are matched by their `rust-indicator-ticks-` ids, so the tick profile's own
//! stream, cache and events never see them.
//!
//! The host's own footprint reads travel the same route under their reserved keys: their answers
//! fill the chart's feed and never reach the frontend. The chart's tick bars read travels it the same
//! way, under keys of its own: one for the walk it opens and scrolls, one for the live tail its
//! quotes read. The open price profile's live read travels it under a key of its own too. Every open
//! chart keeps its own slots, so an answer is looked for in every open chart's, one chart's slots at
//! a time, and what it publishes names the chart that asked.

use super::super::profile_live::end_profile_live_read;
use super::super::{
    abandon_chart_tick_read, abandon_footprint_read, abandon_profile_live_read,
    accept_chart_tick_page, accept_footprint_counts_page, accept_footprint_page,
    accept_profile_live_page, bridge_emit, claim_for_session, log_warn, ticks_slots, BridgeEvents,
    BridgeState, Inbound, InboundOutcome, IndicatorTickView, IndicatorTicksRequest,
    IndicatorTicksUnavailableView, IndicatorTicksView, KeyedRoute, CHART_TICK_BARS_LIVE_KEY,
    PROFILE_LIVE_KEY, TICK_ANSWER_TIMEOUT,
};
use std::{sync::Arc, time::Instant};
use trading_core::protocol::{
    Envelope, ErrorCode, TickFootprintHistorySnapshot, TickHistorySnapshot,
};

/// What a request the EA never answered fails its key with: the host's own
/// wording, because the terminal sent no message of its own.
const UNANSWERED_TICK_MESSAGE: &str = "the terminal did not answer the tick history request";

/// The open chart that awaits the tick answer `request_id`, if any.
fn awaiting_ticks_chart(state: &BridgeState, request_id: &str) -> Option<BridgeState> {
    state
        .open_charts()
        .into_iter()
        .find(|chart| ticks_slots(chart).awaits(request_id))
}

/// Handles `tick_history_snapshot` when it answers an awaited indicator ticks
/// request; `None` when it is not one, so the caller keeps routing it to the tick
/// profile. The caller holds the session gate.
pub(super) fn ticks_snapshot(
    inbound: &Inbound<'_>,
    snapshot: &TickHistorySnapshot,
) -> Option<InboundOutcome> {
    let chart = awaiting_ticks_chart(inbound.state, &snapshot.request_id)?;
    let request = ticks_slots(&chart).take_awaited(&snapshot.request_id)?;
    if snapshot.validate(&request.page).is_err() {
        if request.key == CHART_TICK_BARS_LIVE_KEY {
            // The live page will never be answered, so the tail is told to ask its window again
            // instead of waiting for it in flight on every later quote.
            abandon_chart_tick_read(&chart, inbound.events, &request.key);
        }
        if request.key == PROFILE_LIVE_KEY {
            // The page the live read waited for is gone: the windows waiting on it end until a full
            // load seeds them again.
            end_profile_live_read(&chart);
        }
        return Some(InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid tick history snapshot",
        ));
    }
    deliver_tick_page(&chart, inbound.events, request, snapshot);
    Some(InboundOutcome::Continue)
}

/// Hands one raw tick page to the read that asked for it under `request`'s key: the host's own
/// reads fold it in, and a frontend read hears it as `indicator-ticks`, named with the chart that
/// asked for it.
fn deliver_tick_page(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorTicksRequest,
    snapshot: &TickHistorySnapshot,
) {
    if accept_chart_tick_page(chart, events, &request.key, snapshot) {
        return;
    }
    if accept_footprint_page(chart, events, &request.key, snapshot) {
        return;
    }
    if accept_profile_live_page(chart, events, &request.key, snapshot) {
        return;
    }
    bridge_emit(
        events,
        "indicator-ticks",
        IndicatorTicksView {
            chart_id: chart.chart_id.as_str().to_owned(),
            key: request.key,
            symbol: snapshot.symbol.clone(),
            from_ms: snapshot.from_ms,
            to_ms: snapshot.to_ms,
            complete: snapshot.complete,
            ticks: snapshot.ticks.iter().map(IndicatorTickView::from).collect(),
        },
    );
}

/// Handles `tick_footprint_history_snapshot`: the counted answer to a footprint read, under the key
/// that read was issued for. A page is matched by its request id, so a stale or foreign id is ignored
/// like a stale page, and a page that does not answer the request it was claimed with is handled like
/// a correlated error: the read it belongs to ends and every other read keeps going.
pub(crate) fn footprint_counts_snapshot(
    inbound: &Inbound<'_>,
    message: Envelope,
) -> InboundOutcome {
    let Ok(snapshot) = serde_json::from_value::<TickFootprintHistorySnapshot>(message.payload)
    else {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid tick footprint history snapshot",
        );
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        let Some(chart) = awaiting_ticks_chart(inbound.state, &snapshot.request_id) else {
            return InboundOutcome::Continue;
        };
        let Some(request) = ticks_slots(&chart).take_awaited(&snapshot.request_id) else {
            return InboundOutcome::Continue;
        };
        let answers_its_request = request
            .counts_request()
            .is_some_and(|counts| snapshot.validate(&counts).is_ok());
        if !answers_its_request {
            abandon_footprint_read(&chart, inbound.events, &request.key);
            return InboundOutcome::Continue;
        }
        accept_footprint_counts_page(&chart, inbound.events, &request.key, &snapshot);
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// A correlated ticks failure (the EA could not read that range in time). Only
/// that key ends, with the EA's message; the session, the tick profile and every
/// other request stay up. A stale id, whose key was answered or replaced, is
/// ignored like a stale page.
pub(super) fn ticks_error(
    inbound: &Inbound<'_>,
    request_id: &str,
    message: String,
) -> InboundOutcome {
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        let Some(chart) = awaiting_ticks_chart(inbound.state, request_id) else {
            return;
        };
        let Some(request) = ticks_slots(&chart).take_awaited(request_id) else {
            return;
        };
        fail_awaited_tick(&chart, inbound.events, request, message);
    });
    InboundOutcome::Continue
}

/// Answers every waiting read of the live feed out of the streamed ticks, when the stream covers the
/// window the read asks for: the request leaves the slot the EA would have been asked from, and its
/// page is delivered exactly as an answer of the EA's would be. Every open chart's reads are answered,
/// one chart's slots at a time, and a page that does not come out of the stream stays queued for the
/// history reader. One pass — the connection loop runs it again after anything new is queued.
pub(crate) fn answer_streamed_reads(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    session_id: &str,
) {
    let _ = claim_for_session(state, session_id, || {
        for chart in state.open_charts() {
            for (request, snapshot) in streamed_answers(&chart) {
                deliver_tick_page(&chart, events, request, &snapshot);
            }
        }
    });
}

/// The waiting reads of `chart` the streamed ticks answer, each with the page the stream holds for it,
/// taken out of the chart's tick slots so the EA is never asked for them. The slots and the stream are
/// locked in that order and released before any page is delivered.
fn streamed_answers(chart: &BridgeState) -> Vec<(IndicatorTicksRequest, TickHistorySnapshot)> {
    let mut slots = ticks_slots(chart);
    let live_ticks = chart.live_ticks.lock().expect("live ticks mutex poisoned");
    let mut answered = Vec::new();
    let streamed = slots.take_waiting(|request| {
        stream_may_answer(request) && live_ticks.answer(&request.page).is_some()
    });
    for request in streamed {
        let Some(snapshot) = live_ticks.answer(&request.page) else {
            continue;
        };
        answered.push((request, snapshot));
    }
    answered
}

/// Whether `request` is a read the stream may answer: one that follows the live feed and asks for raw
/// ticks, because a counted page must come from the EA.
fn stream_may_answer(request: &IndicatorTicksRequest) -> bool {
    request.follows_feed() && request.footprint_counts.is_none()
}

/// Fails the tick request of any open chart the history reader has not answered within
/// [`TICK_ANSWER_TIMEOUT`], which frees the host's one tick history slot for the requests queued
/// behind it. The connection loop calls this at every iteration, so a stalled answer is noticed
/// within a heartbeat or two.
pub(crate) fn expire_awaited_ticks(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    session_id: &str,
) {
    let _ = claim_for_session(state, session_id, || {
        for chart in state.open_charts() {
            let expired = ticks_slots(&chart).take_expired(Instant::now(), TICK_ANSWER_TIMEOUT);
            if let Some(expired) = expired {
                fail_awaited_tick(
                    &chart,
                    events,
                    expired.request,
                    UNANSWERED_TICK_MESSAGE.to_owned(),
                );
            }
        }
    });
}

/// Ends one awaited tick request with `message`, exactly like a correlated error:
/// the host warns, a reserved read of the chart's own ticks folds what it kept,
/// the open profile's read is released for the next quote, and a frontend read
/// reports its key as unavailable, named with the chart that asked for it.
fn fail_awaited_tick(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorTicksRequest,
    message: String,
) {
    log_warn(&format!(
        "indicator ticks {} {} {}..{} failed: {message}",
        request.key, request.page.symbol, request.page.from_ms, request.page.to_ms
    ));
    if abandon_chart_tick_read(chart, events, &request.key) {
        // No frontend waits for either of the chart's keys: a walk page ends with the bars its pages
        // built still drawn, and a lost live page is asked for again by the next quote.
        return;
    }
    if abandon_footprint_read(chart, events, &request.key) {
        // No frontend waits for a reserved key: the bars each read took whole keep their
        // footprints.
        return;
    }
    if abandon_profile_live_read(chart, &request.key) {
        // No frontend waits for the live profile's key: the next quote reads those ticks again.
        return;
    }
    bridge_emit(
        events,
        "indicator-ticks-unavailable",
        IndicatorTicksUnavailableView {
            chart_id: chart.chart_id.as_str().to_owned(),
            key: request.key,
            symbol: request.page.symbol,
            message,
        },
    );
}
