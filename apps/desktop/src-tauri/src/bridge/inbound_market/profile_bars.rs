//! Bar-history frames that belong to the tick profile (see
//! [`super::super::profile_bars`]): the load estimate and the approximate
//! profile's pages. They are routed by their own request id, so the chart's
//! window and page expectations never see them; the id names the open chart
//! whose profile they answer, and the rest of the handling works on that chart.

use super::super::state::bridge_emit_for_chart;
use super::super::{
    choose_source, completion_line, emit_bar_profile, emit_profile_error, log_decision, log_info,
    log_partial_history, resume_tick_load, retry_line, start_bar_collect, BarPageOutcome, BarPhase,
    BridgeState, Inbound, InboundOutcome, ProfileSource, SourceDecision, SourceReason,
    TickProfileProgress,
};
use trading_core::protocol::{ErrorCode, HistoryRequest, HistorySnapshot};

/// Handles `snapshot` when it answers the awaited profile bar request of an open
/// chart; `None` when no chart awaits it, so the caller keeps routing it. The
/// caller holds the session gate.
pub(super) fn profile_bar_snapshot(
    inbound: &Inbound<'_>,
    snapshot: &HistorySnapshot,
) -> Option<InboundOutcome> {
    let (chart, generation) = take_expected(inbound.state, |id| id == snapshot.request_id)?;
    let inbound = inbound.on_chart(&chart);
    let outcome = inbound
        .state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .ingest_bar_page(generation, snapshot.clone());
    apply(&inbound, generation, outcome);
    Some(InboundOutcome::Continue)
}

/// A correlated error for a profile bar request: an estimate failure falls
/// back to ticks, a collection failure ends the profile with the message.
pub(super) fn profile_bar_error(
    inbound: &Inbound<'_>,
    request_id: &str,
    code: ErrorCode,
    message: String,
) -> Option<InboundOutcome> {
    let (chart, generation) = take_expected(inbound.state, |id| id == request_id)?;
    let inbound = inbound.on_chart(&chart);
    let failed = {
        let mut controller = inbound
            .state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned");
        if !controller.bar_request_is_current(generation) {
            return Some(InboundOutcome::Continue);
        }
        let job = controller.bar_job.take()?;
        BarPageOutcome::Failed {
            request: job.request,
            phase: job.phase,
            message,
            error_code: Some(code),
        }
    };
    apply(&inbound, generation, failed);
    Some(InboundOutcome::Continue)
}

/// Takes the expected bar page `matches` accepts from the open chart that awaits
/// it, with the generation of that chart's controller the request belongs to; an
/// id no chart awaits answers nothing.
fn take_expected(
    state: &BridgeState,
    matches: impl Fn(&str) -> bool,
) -> Option<(BridgeState, u64)> {
    for chart in state.open_charts() {
        let mut slot = chart
            .expected_profile_bars
            .lock()
            .expect("profile bars mutex poisoned");
        if !slot.as_ref().is_some_and(|(_, id, _)| matches(id)) {
            continue;
        }
        return slot
            .take()
            .map(|(generation, _, _)| (chart.clone(), generation));
    }
    None
}

/// Emits the progress of the page asked for next and queues it for the wire.
fn queue_bar_page(
    inbound: &Inbound<'_>,
    generation: u64,
    request: HistoryRequest,
    progress: TickProfileProgress,
) {
    bridge_emit_for_chart(
        inbound.events,
        inbound.state,
        "tick-profile-progress",
        progress,
    );
    *inbound
        .state
        .pending_profile_bars
        .lock()
        .expect("profile bars mutex poisoned") = Some((generation, request));
}

fn apply(inbound: &Inbound<'_>, generation: u64, outcome: BarPageOutcome) {
    let state = inbound.state;
    match outcome {
        BarPageOutcome::Stale => {}
        BarPageOutcome::Next(generation, request, progress) => {
            queue_bar_page(inbound, generation, request, progress);
        }
        BarPageOutcome::Retry {
            profile,
            request,
            progress,
            exhausted_timeframe,
            oldest_ms,
        } => {
            log_info(&retry_line(
                &profile,
                &exhausted_timeframe,
                oldest_ms,
                &request.timeframe,
            ));
            queue_bar_page(inbound, generation, request, progress);
        }
        BarPageOutcome::Estimated {
            request,
            timeframe,
            bars,
            covered,
        } => {
            let decision = choose_source(state, &request, &timeframe, &bars, covered);
            log_decision(state, &request, &decision);
            match decision.source {
                ProfileSource::Ticks => resume_tick_load(state, generation),
                ProfileSource::Bars => start_bar_collect(inbound.events, state, request),
            }
        }
        BarPageOutcome::Collected {
            request,
            timeframe,
            bars,
            pages,
        } => {
            let elapsed_ms = state
                .tick_controller
                .lock()
                .expect("tick controller mutex poisoned")
                .profile_stats()
                .0;
            emit_bar_profile(inbound.events, state, &request, &timeframe, &bars);
            log_info(&completion_line(
                &request,
                ProfileSource::Bars,
                elapsed_ms,
                pages,
                Some(bars.len()),
            ));
            log_partial_history(&request, &timeframe, &bars);
        }
        // The estimate is only advice: without it the exact load runs.
        BarPageOutcome::Failed {
            request,
            phase: BarPhase::Estimate,
            error_code,
            ..
        } => {
            let reason = error_code.map_or(
                SourceReason::EstimatePageInvalid,
                SourceReason::EstimateError,
            );
            log_decision(state, &request, &SourceDecision::ticks(reason));
            resume_tick_load(state, generation);
        }
        BarPageOutcome::Failed {
            request,
            phase: BarPhase::Collect,
            message,
            ..
        } => emit_profile_error(inbound.events, inbound.state, &request, message),
    }
}
