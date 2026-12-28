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
//! chart keeps its own slots, so an answer is looked for in every open chart's and reaches every read
//! that awaits its id, one chart's slots at a time, and what it publishes names the chart that asked.

use super::super::profile_live::end_profile_live_read;
use super::super::{
    abandon_chart_tick_read, abandon_footprint_read, abandon_profile_live_read,
    accept_chart_tick_page, accept_footprint_counts_page, accept_footprint_page,
    accept_profile_live_page, accept_walk_page_priced, bridge_emit, claim_for_session,
    indicator_slots::answer_every_read, indicator_slots::fail_awaited_reads,
    indicator_slots::take_awaited_reads, log_warn, ticks_slots, BridgeEvents, BridgeState, Inbound,
    InboundOutcome, IndicatorTickView, IndicatorTicksRequest, IndicatorTicksUnavailableView,
    IndicatorTicksView, KeyedRoute, CHART_TICK_BARS_LIVE_KEY, PROFILE_LIVE_KEY,
    TICK_ANSWER_TIMEOUT,
};
use crate::tick_store::PricedTickPage;
use std::{sync::Arc, time::Instant};
use trading_core::protocol::{
    ErrorCode, RawEnvelope, TickFootprintHistorySnapshot, TickHistorySnapshot,
};

/// What a request the EA never answered fails its key with: the host's own
/// wording, because the terminal sent no message of its own.
const UNANSWERED_TICK_MESSAGE: &str = "the terminal did not answer the tick history request";

/// Handles `tick_history_snapshot` when it answers an awaited indicator ticks
/// request — of every open chart, and of every read that awaits its id, also two
/// of one chart; `None` when no read awaits it, so the caller keeps routing it to
/// the tick profile. The caller holds the session gate.
pub(crate) fn ticks_snapshot(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickHistorySnapshot,
) -> Option<InboundOutcome> {
    answer_every_read(
        take_awaited_reads(state, &snapshot.request_id, ticks_slots),
        |chart, request| answer_ticks_read(&chart, events, request, snapshot),
    )
}

/// Delivers the priced page the stored ticks answered to every read that awaits its id: each walk
/// read folds it in as it is, with no wire tick parsed back out of text.
pub(crate) fn ticks_priced_snapshot(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    page: &PricedTickPage,
) {
    for (chart, _request) in take_awaited_reads(state, &page.request_id, ticks_slots) {
        accept_walk_page_priced(&chart, events, page);
    }
}

/// Answers the one ticks read `request` of `chart` with the EA's page, or with the
/// frame error the caller reports when the page does not answer the request it
/// was claimed with — releasing what the read's key held, because that page will
/// never come.
fn answer_ticks_read(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorTicksRequest,
    snapshot: &TickHistorySnapshot,
) -> Option<InboundOutcome> {
    if snapshot.validate(&request.page).is_ok() {
        deliver_tick_page(chart, events, request, snapshot);
        return None;
    }
    if request.key == CHART_TICK_BARS_LIVE_KEY {
        // The live page will never be answered, so the tail is told to ask its window again
        // instead of waiting for it in flight on every later quote.
        abandon_chart_tick_read(chart, events, &request.key);
    }
    if request.key == PROFILE_LIVE_KEY {
        // The page the live read waited for is gone: the windows waiting on it end until a full
        // load seeds them again.
        end_profile_live_read(chart);
    }
    Some(InboundOutcome::ErrorFrame(
        ErrorCode::InvalidMessage,
        "invalid tick history snapshot",
    ))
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

/// Handles `tick_footprint_history_snapshot`: the counted answer to a footprint read, under the
/// key that read was issued for. A page is matched by its request id, so a stale or foreign id is
/// ignored like a stale page, and every read that awaited the id is answered; the read a page
/// does not answer the request of ends, like a correlated error, and every other read keeps going.
pub(crate) fn footprint_counts_snapshot(
    inbound: &Inbound<'_>,
    message: RawEnvelope,
) -> InboundOutcome {
    let Ok(snapshot) = message.deserialize_payload::<TickFootprintHistorySnapshot>() else {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid tick footprint history snapshot",
        );
    };
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        let reads = take_awaited_reads(inbound.state, &snapshot.request_id, ticks_slots);
        for (chart, request) in reads {
            deliver_footprint_counts(&chart, inbound.events, request, &snapshot);
        }
    });
    InboundOutcome::Continue
}

/// Delivers the counted page `snapshot` to the one footprint read `request` of
/// `chart`; a page that does not answer the request the read was claimed with
/// ends that read, while every other read keeps going.
fn deliver_footprint_counts(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorTicksRequest,
    snapshot: &TickFootprintHistorySnapshot,
) {
    let answers_its_request = request
        .counts_request()
        .is_some_and(|counts| snapshot.validate(&counts).is_ok());
    if !answers_its_request {
        abandon_footprint_read(chart, events, &request.key);
        return;
    }
    accept_footprint_counts_page(chart, events, &request.key, snapshot);
}

/// A correlated ticks failure (the EA could not read that range in time). Only
/// the reads awaiting that id end, each with the EA's message; the session, the
/// tick profile and every other request stay up. A stale id, whose reads were
/// answered or replaced, is ignored like a stale page.
pub(super) fn ticks_error(
    inbound: &Inbound<'_>,
    request_id: &str,
    message: String,
) -> InboundOutcome {
    fail_awaited_reads(inbound, request_id, ticks_slots, |chart, request| {
        fail_awaited_tick(chart, inbound.events, request, &message)
    })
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
    let streamed = slots
        .take_waiting(|request| stream_may_answer(request) && live_ticks.covers(&request.page));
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

/// Fails every tick read of any open chart the history reader has not answered within
/// [`TICK_ANSWER_TIMEOUT`], which frees the host's one tick history slot for the requests queued
/// behind it. The connection loop calls this at every iteration, so a stalled answer is noticed
/// within a heartbeat or two.
pub(crate) fn expire_awaited_ticks(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    session_id: &str,
) {
    let _ = claim_for_session(state, session_id, || {
        let now = Instant::now();
        for chart in state.open_charts() {
            expire_chart_ticks(&chart, events, now);
        }
    });
}

/// Fails every read of `chart` that waited [`TICK_ANSWER_TIMEOUT`] or longer: two reads may await
/// one write, and a read that joined another's claim expires with it, so they are taken until none
/// is left. The slots are unlocked before a failed read is handled.
fn expire_chart_ticks(chart: &BridgeState, events: &Arc<dyn BridgeEvents>, now: Instant) {
    loop {
        let taken = ticks_slots(chart).take_expired(now, TICK_ANSWER_TIMEOUT);
        let Some(expired) = taken else {
            return;
        };
        fail_awaited_tick(chart, events, expired.request, UNANSWERED_TICK_MESSAGE);
    }
}

/// Ends one awaited tick request with `message`, exactly like a correlated error:
/// the host warns, a reserved read of the chart's own ticks folds what it kept,
/// the open profile's read is released for the next quote, and a frontend read
/// reports its key as unavailable, named with the chart that asked for it.
fn fail_awaited_tick(
    chart: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request: IndicatorTicksRequest,
    message: &str,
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
            message: message.to_owned(),
        },
    );
}
