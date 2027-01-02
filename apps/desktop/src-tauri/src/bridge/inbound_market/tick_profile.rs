use super::super::live_windows::LiveSeed;
use super::super::profile_live::{start_live_profile, wants_live_profile};
use super::super::{
    bridge_emit, cached_tick_size, collect_timeframe, completion_line, emit_profile_error,
    log_info, log_warn, safety_net_line, session_claim, start_bar_collect, tick_save_scope,
    BridgeState, FinishedTicks, HistoryUnavailableView, ProfileSource, TickCacheController,
    TickPageResult, TickProfileLimit, TickProfileProgress, TickProfileRequest, TickProfileResult,
    TickSaveScope, INDICATOR_SERIES_ID_PREFIX, INDICATOR_TICKS_ID_PREFIX,
};
use super::{awaiting_page, awaiting_window, Inbound, InboundOutcome};
use rust_decimal::Decimal;
use trading_core::protocol::{
    Envelope, ErrorCode, ErrorPayload, RawEnvelope, TickHistorySnapshot, TickPriceHistorySnapshot,
};

/// `tick_history_snapshot`: ingest one page of the tick-profile request the frame
/// answers and drive the progress/finalization state machine of the chart that
/// awaits it.
pub(crate) async fn tick_history(inbound: &Inbound<'_>, message: RawEnvelope) -> InboundOutcome {
    let Ok(snapshot) = message.deserialize_payload::<TickHistorySnapshot>() else {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid tick history snapshot",
        );
    };
    answer_tick_page(inbound, AwaitedTickPage::Ticks(snapshot)).await
}

pub(crate) async fn tick_price_history(
    inbound: &Inbound<'_>,
    message: RawEnvelope,
) -> InboundOutcome {
    if !*inbound
        .state
        .tick_price_counts
        .lock()
        .expect("tick capability mutex poisoned")
    {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "price counts not negotiated",
        );
    }
    let Ok(snapshot) = message.deserialize_payload::<TickPriceHistorySnapshot>() else {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid tick price history snapshot",
        );
    };
    answer_tick_page(inbound, AwaitedTickPage::PriceCounts(snapshot)).await
}

/// A page of a tick-profile request as the wire delivered it: the raw
/// ticks of the profile's own stream, or the counts of the price-counts route.
enum AwaitedTickPage {
    Ticks(TickHistorySnapshot),
    PriceCounts(TickPriceHistorySnapshot),
}

impl AwaitedTickPage {
    fn request_id(&self) -> &str {
        match self {
            Self::Ticks(snapshot) => &snapshot.request_id,
            Self::PriceCounts(snapshot) => &snapshot.request_id,
        }
    }

    /// Folds the page into `controller`, exactly as the frame's own route does.
    fn ingest(self, controller: &mut TickCacheController, generation: u64) -> TickPageResult {
        match self {
            Self::Ticks(snapshot) => controller.ingest(generation, snapshot),
            Self::PriceCounts(snapshot) => controller.ingest_price_counts(generation, snapshot),
        }
    }
}

/// Ingests one page of the tick-profile stream on the chart that awaits it, under
/// the session gate, and finishes the work the page leaves once that gate is
/// released. A page no chart awaits is ignored, exactly as an id that was never
/// sent.
async fn answer_tick_page(inbound: &Inbound<'_>, page: AwaitedTickPage) -> InboundOutcome {
    let Some(session_work) = session_claim(inbound.state, inbound.session_id) else {
        return InboundOutcome::Continue;
    };
    // The desktop's indicator ticks answer under ids of their own, so they never
    // reach the profile's page stream, its cache or its events.
    let indicator_outcome = match &page {
        AwaitedTickPage::Ticks(snapshot) => {
            super::ticks::ticks_snapshot(inbound.state, inbound.events, snapshot)
        }
        AwaitedTickPage::PriceCounts(_) => None,
    };
    if let Some(outcome) = indicator_outcome {
        if !matches!(&outcome, InboundOutcome::Continue) {
            return outcome;
        }
        let save = answered_page_to_save(inbound.state, page);
        drop(session_work);
        if let Some((scope, snapshot)) = save {
            inbound
                .state
                .tick_store
                .save(scope.account_key, snapshot, scope.settled_before_ms)
                .await;
        }
        return outcome;
    }
    let Some((chart, generation, _)) = take_expected_page(inbound.state, page.request_id()) else {
        return InboundOutcome::Continue;
    };
    let inbound = inbound.on_chart(&chart);
    let prepared = ingest_tick_page(&inbound, generation, page);
    drop(session_work);
    match prepared {
        PreparedTickPage::Done(outcome) => outcome,
        prepared => complete_prepared_tick_page(&inbound, prepared).await,
    }
}

/// The raw page `ticks_snapshot` answered to keep, with the scope of an ended
/// broker day; a counted page or a read without a bound account is not kept.
fn answered_page_to_save(
    state: &BridgeState,
    page: AwaitedTickPage,
) -> Option<(TickSaveScope, TickHistorySnapshot)> {
    let AwaitedTickPage::Ticks(snapshot) = page else {
        return None;
    };
    let scope = tick_save_scope(state)?;
    Some((scope, snapshot))
}

/// Ingests `page` into the controller of the chart the handle works on and
/// returns the work that finishes once the session gate the caller holds is
/// released.
fn ingest_tick_page(
    inbound: &Inbound<'_>,
    generation: u64,
    page: AwaitedTickPage,
) -> PreparedTickPage {
    let (page_result, progress) = {
        let mut controller = inbound
            .state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned");
        let page_result = page.ingest(&mut controller, generation);
        (page_result, controller.progress())
    };
    prepare_tick_page(inbound, generation, page_result, progress)
}

/// Takes the awaited tick-profile page `request_id` names from the open chart
/// that awaits it, with the generation of that chart's controller the request
/// belongs to and the request it answers; an id no chart awaits answers nothing.
fn take_expected_page(
    state: &BridgeState,
    request_id: &str,
) -> Option<(BridgeState, u64, TickProfileRequest)> {
    for chart in state.open_charts() {
        let mut slot = chart
            .expected_tick_profile
            .lock()
            .expect("tick profile mutex poisoned");
        if !slot.as_ref().is_some_and(|(_, id, _)| id == request_id) {
            continue;
        }
        return slot
            .take()
            .map(|(generation, _, request)| (chart.clone(), generation, request));
    }
    None
}

/// Work prepared under `session_work` that can finish without holding any mutex
/// across `.await`.
enum PreparedTickPage {
    Done(InboundOutcome),
    BuildStreamed {
        generation: u64,
        cached: Option<Decimal>,
        ticks: FinishedTicks,
        request: TickProfileRequest,
        elapsed_ms: u64,
        pages: usize,
    },
    BuildFinal {
        generation: u64,
        cached: Option<Decimal>,
        ticks: FinishedTicks,
        request: TickProfileRequest,
    },
}

/// Runs page bookkeeping under `session_work` and returns any heavy profile
/// calculation to execute after releasing the gate.
fn prepare_tick_page(
    inbound: &Inbound<'_>,
    generation: u64,
    page_result: TickPageResult,
    progress: Option<TickProfileProgress>,
) -> PreparedTickPage {
    match page_result {
        TickPageResult::Stale => PreparedTickPage::Done(InboundOutcome::Continue),
        TickPageResult::Next(next) => {
            if let Some(progress) = progress {
                emit_profile_event(inbound, "tick-profile-progress", progress);
            }
            *inbound
                .state
                .pending_tick_profile
                .lock()
                .expect("tick profile mutex poisoned") = Some(next);
            PreparedTickPage::Done(InboundOutcome::Continue)
        }
        TickPageResult::Limit(
            request,
            limit @ (TickProfileLimit::Pages | TickProfileLimit::DistinctPrices),
        ) => {
            log_info(&safety_net_line(
                &request,
                limit,
                collect_timeframe(inbound.state, &request).as_deref(),
            ));
            // Safety net: the estimate under-called this range's cost. Drop every
            // tick collected (a profile never mixes sources) and approximate the
            // whole range from bars instead of reporting the limit.
            inbound
                .state
                .tick_controller
                .lock()
                .expect("tick controller mutex poisoned")
                .finish();
            start_bar_collect(inbound.events, inbound.state, request);
            PreparedTickPage::Done(InboundOutcome::Continue)
        }
        TickPageResult::Limit(request, limit) => {
            if let Some(progress) = progress {
                emit_profile_event(inbound, "tick-profile-progress", progress);
            }
            inbound
                .state
                .tick_controller
                .lock()
                .expect("tick controller mutex poisoned")
                .finish();
            // Never paint the oldest prefix as the profile of a multi-day range.
            emit_profile_error(inbound.events, inbound.state, &request, limit.message());
            PreparedTickPage::Done(InboundOutcome::Continue)
        }
        TickPageResult::Error(error) => PreparedTickPage::Done(InboundOutcome::Teardown(error)),
        TickPageResult::Streamed(compact, request) => {
            if let Some(progress) = progress {
                emit_profile_event(inbound, "tick-profile-progress", progress);
            }
            let cached = cached_tick_size(inbound.state, &request.wire.symbol);
            let (elapsed_ms, pages) = {
                let mut controller = inbound
                    .state
                    .tick_controller
                    .lock()
                    .expect("tick controller mutex poisoned");
                let stats = controller.profile_stats();
                controller.finish();
                stats
            };
            PreparedTickPage::BuildStreamed {
                generation,
                cached,
                ticks: FinishedTicks::Streamed(compact),
                request,
                elapsed_ms,
                pages,
            }
        }
        TickPageResult::Final(snapshot, request) => {
            if let Some(progress) = progress {
                emit_profile_event(inbound, "tick-profile-progress", progress);
            }
            let cached = cached_tick_size(inbound.state, &snapshot.symbol);
            PreparedTickPage::BuildFinal {
                generation,
                cached,
                ticks: FinishedTicks::Raw(snapshot),
                request,
            }
        }
    }
}

/// Synchronous finisher kept for unit tests; serves the tests' limit pages,
/// which settle without a build.
#[cfg(test)]
pub(crate) fn finish_tick_page(
    inbound: &Inbound<'_>,
    page_result: TickPageResult,
    progress: Option<TickProfileProgress>,
) -> InboundOutcome {
    let generation = inbound
        .state
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .generation;
    match prepare_tick_page(inbound, generation, page_result, progress) {
        PreparedTickPage::Done(outcome) => outcome,
        PreparedTickPage::BuildStreamed { .. } | PreparedTickPage::BuildFinal { .. } => {
            unreachable!("the tests finish only pages that settle without a build")
        }
    }
}

/// Runs heavy profile math on a blocking thread with `session_work` released so
/// a multi-day tick range never stalls the TCP loop or Tauri commands.
async fn complete_prepared_tick_page(
    inbound: &Inbound<'_>,
    prepared: PreparedTickPage,
) -> InboundOutcome {
    match prepared {
        PreparedTickPage::Done(outcome) => outcome,
        PreparedTickPage::BuildStreamed {
            generation,
            cached,
            ticks,
            request,
            elapsed_ms,
            pages,
        } => {
            let Some((profile, request, seed)) =
                build_off_gate(inbound, cached, ticks, request).await
            else {
                return InboundOutcome::Continue;
            };
            // Re-take the gate before publishing: the session may have ended, or a
            // newer request / cancel may have advanced `generation` while the counts
            // were folded on the blocking pool.
            let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
                return InboundOutcome::Continue;
            };
            if inbound
                .state
                .tick_controller
                .lock()
                .expect("tick controller mutex poisoned")
                .generation
                != generation
            {
                return InboundOutcome::Continue;
            }
            match profile {
                Ok(profile) => {
                    publish_tick_profile(inbound, profile, &request, elapsed_ms, pages, seed);
                }
                Err(error) => {
                    emit_profile_error(inbound.events, inbound.state, &request, error.to_owned())
                }
            }
            InboundOutcome::Continue
        }
        PreparedTickPage::BuildFinal {
            generation,
            cached,
            ticks,
            request,
        } => {
            let Some((profile, request, seed)) =
                build_off_gate(inbound, cached, ticks, request).await
            else {
                return InboundOutcome::Continue;
            };
            // Re-take the gate before touching controller state or emitting: the
            // session may have ended, or a cancel / newer request may have superseded
            // this generation while the profile was built.
            let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
                return InboundOutcome::Continue;
            };
            let (elapsed_ms, pages) = {
                let mut controller = inbound
                    .state
                    .tick_controller
                    .lock()
                    .expect("tick controller mutex poisoned");
                if controller.generation != generation
                    || !controller
                        .active
                        .as_ref()
                        .is_some_and(|active| active.generation == generation)
                {
                    return InboundOutcome::Continue;
                }
                let stats = controller.profile_stats();
                if profile.is_ok() {
                    controller.finish();
                }
                stats
            };
            let profile = match profile {
                Ok(profile) => profile,
                Err(error) => {
                    return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, error);
                }
            };
            publish_tick_profile(inbound, profile, &request, elapsed_ms, pages, seed);
            InboundOutcome::Continue
        }
    }
}

/// Builds one finished tick profile on a blocking thread with `session_work`
/// released, so a multi-day tick range never stalls the TCP loop or Tauri
/// commands. `None` when the build was interrupted.
async fn build_off_gate(
    inbound: &Inbound<'_>,
    cached: Option<Decimal>,
    ticks: FinishedTicks,
    request: TickProfileRequest,
) -> Option<(
    Result<TickProfileResult, &'static str>,
    TickProfileRequest,
    Option<LiveSeed>,
)> {
    // Only while the frontend still wants this window kept live.
    let wanted = wants_live_profile(inbound.state, &request);
    let (profile, request, seed) = tokio::task::spawn_blocking(move || {
        let (profile, seed) = ticks.build(cached, &request, wanted);
        (profile, request, seed)
    })
    .await
    .ok()?;
    Some((profile, request, seed))
}

/// Emits one tick-profile event of the chart `inbound` works on, tagged with the
/// id of that chart.
fn emit_profile_event<T: serde::Serialize + Clone>(inbound: &Inbound<'_>, event: &str, payload: T) {
    super::super::state::bridge_emit_for_chart(inbound.events, inbound.state, event, payload);
}

/// Publishes one built profile: its event, its completion log line and the live
/// tail it seeds.
fn publish_tick_profile(
    inbound: &Inbound<'_>,
    profile: TickProfileResult,
    request: &TickProfileRequest,
    elapsed_ms: u64,
    pages: usize,
    seed: Option<LiveSeed>,
) {
    emit_profile_event(inbound, "tick-profile", profile);
    log_tick_completion(request, elapsed_ms, pages);
    start_live_profile(inbound.state, request, seed);
}

fn log_tick_completion(request: &TickProfileRequest, elapsed_ms: u64, pages: usize) {
    log_info(&completion_line(
        request,
        ProfileSource::Ticks,
        elapsed_ms,
        pages,
        None,
    ));
}

/// A correlated profile bar-page failure is handled like a stale tick page
/// failure: only the awaited request is acted on, under the session gate.
fn profile_bars_error(
    inbound: &Inbound<'_>,
    request_id: String,
    code: ErrorCode,
    message: String,
) -> InboundOutcome {
    let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
        return InboundOutcome::Continue;
    };
    super::profile_bars::profile_bar_error(inbound, &request_id, code, message)
        .unwrap_or(InboundOutcome::Continue)
}

/// A correlated failure of the older-history page of every chart that awaits it
/// (the EA could not synchronize it in time). It ends only those page requests:
/// each slot is cleared so the next page can be asked for, the session and every
/// other stream stay up, and the frontend's own page timeout releases its
/// pending request without surfacing a chart error. A stale id (the page was
/// already answered or replaced) is ignored.
fn history_page_error(inbound: &Inbound<'_>, request_id: &str, code: ErrorCode) -> InboundOutcome {
    let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
        return InboundOutcome::Continue;
    };
    for (chart, request) in awaiting_page(inbound.state, request_id) {
        *chart
            .expected_history_page
            .lock()
            .expect("history page mutex poisoned") = None;
        log_warn(&format!(
            "history page {} {} before_ms={:?} failed: {code:?}",
            request.symbol, request.timeframe, request.before_ms
        ));
    }
    InboundOutcome::Continue
}

/// A correlated failure of the window history of every chart that awaits it (the
/// EA could not synchronize the series before its deadline). Only the awaited
/// requests are cleared and reported: the session, the execution gates and
/// reconciliation are untouched, and no stale candles are shown. A stale id (the
/// window was answered or replaced meanwhile) is ignored.
///
/// The selection a reconnect reopened stays remembered: nothing is requested in
/// its place, so a slow terminal start never drops the chart the user was
/// watching.
fn history_window_error(inbound: &Inbound<'_>, request_id: &str) -> InboundOutcome {
    let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
        return InboundOutcome::Continue;
    };
    for (chart, request) in awaiting_window(inbound.state, request_id) {
        *chart
            .expected_history
            .lock()
            .expect("history mutex poisoned") = None;
        log_warn(&format!(
            "history {} {} was not synchronized in time",
            request.symbol, request.timeframe
        ));
        bridge_emit(
            inbound.events,
            "history-unavailable",
            HistoryUnavailableView {
                chart_id: chart.chart_id.as_str().to_owned(),
                symbol: request.symbol,
                timeframe: request.timeframe,
            },
        );
    }
    InboundOutcome::Continue
}

/// A correlated tick-read failure must not discard quotes, portfolio or execution state.
pub(crate) async fn tick_history_error(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let error: ErrorPayload = match serde_json::from_value::<ErrorPayload>(message.payload) {
        Ok(error)
            if matches!(
                error.code,
                ErrorCode::InternalError | ErrorCode::FrameTooLarge
            ) =>
        {
            error
        }
        _ => {
            return InboundOutcome::ErrorFrame(
                ErrorCode::InvalidMessage,
                "invalid tick history error",
            )
        }
    };
    // Recognize only IDs issued for tick pages, profile bar pages and the
    // desktop's indicator series and ticks. Unrelated protocol errors retain the
    // existing fail-closed handling; stale page and indicator failures are
    // ignored.
    if super::is_watch_daily_request(&message.id) {
        return super::answer_watch_daily_error(inbound, &message.id);
    }
    if message.id.starts_with("rust-profile-bars-") {
        return profile_bars_error(inbound, message.id, error.code, error.message);
    }
    if message.id.starts_with("rust-history-page-") {
        return history_page_error(inbound, &message.id, error.code);
    }
    if message.id.starts_with(INDICATOR_SERIES_ID_PREFIX) {
        return super::series::series_error(inbound, &message.id, error.message);
    }
    if message.id.starts_with(INDICATOR_TICKS_ID_PREFIX) {
        return super::ticks::ticks_error(inbound, &message.id, error.message);
    }
    // After the page prefix, which this one contains.
    if message.id.starts_with("rust-history-") {
        return history_window_error(inbound, &message.id);
    }
    if !message.id.starts_with("rust-ticks-") {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "unsupported control message",
        );
    }
    let Some(_session_work) = session_claim(inbound.state, inbound.session_id) else {
        return InboundOutcome::Continue;
    };
    let Some((chart, generation, request)) = take_expected_page(inbound.state, &message.id) else {
        return InboundOutcome::Continue;
    };
    let inbound = inbound.on_chart(&chart);
    {
        let mut controller = inbound
            .state
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned");
        if controller.generation != generation {
            return InboundOutcome::Continue;
        }
        controller.cancel();
        *inbound
            .state
            .pending_tick_profile
            .lock()
            .expect("tick profile mutex poisoned") = None;
    }
    emit_profile_error(inbound.events, inbound.state, &request, error.message);
    InboundOutcome::Continue
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::commands::{request_tick_profile_inner, ProfileStart};
    use crate::bridge::{
        BridgeEvents, BridgeState, CompactTickProfile, ProfileSettings, TickProfileRequest,
    };
    use crate::execution_adapter::ExecutionAdapterState;
    use crate::execution_journal::ExecutionSafetyState;
    use std::sync::{Arc, Mutex};
    use trading_core::protocol::{MarketTick, MessageType, TickHistoryRequest, PROTOCOL_VERSION};
    use trading_core::volume_profile::{
        FixedRangeProfileAccumulator, RowLayout, DEFAULT_VALUE_AREA_PERCENT,
    };

    #[derive(Default)]
    struct CapturingEvents(Mutex<Vec<(String, serde_json::Value)>>);

    impl BridgeEvents for CapturingEvents {
        fn emit_json(&self, event: &str, json: String) {
            let payload = serde_json::from_str(&json).expect("event payload is valid JSON");
            self.0.lock().unwrap().push((event.to_owned(), payload));
        }
    }

    fn sample_request(from_ms: i64, to_ms: i64) -> TickProfileRequest {
        TickProfileRequest {
            wire: TickHistoryRequest {
                symbol: "EURUSD".into(),
                from_ms,
                to_ms,
                max_ticks: 1000,
            },
            settings: ProfileSettings::default(),
        }
    }

    #[tokio::test]
    async fn superseded_build_final_preserves_new_request_and_drops_stale_emit() {
        let state = BridgeState::default();
        let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
        *state.current_session.lock().unwrap() = Some("s1".into());
        let captured = Arc::new(CapturingEvents::default());
        let events: Arc<dyn BridgeEvents> = captured.clone();
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: "s1",
        };

        let req_a = sample_request(1_000, 2_000);
        let req_b = sample_request(3_000, 4_000);
        let gen_a = {
            let mut controller = state.tick_controller.lock().unwrap();
            controller.begin(req_a.clone());
            controller.generation
        };
        let prepared = PreparedTickPage::BuildFinal {
            generation: gen_a,
            cached: Some(Decimal::new(1, 5)),
            ticks: FinishedTicks::Raw(TickHistorySnapshot {
                request_id: "rust-ticks-1".into(),
                symbol: "EURUSD".into(),
                from_ms: 1_000,
                to_ms: 2_000,
                tick_size: "0.00001".into(),
                complete: true,
                synchronized: true,
                ticks: vec![MarketTick {
                    time_ms: 1_500,
                    bid: "1.10000".into(),
                    ask: "1.10010".into(),
                    last: "1.10005".into(),
                    volume: 1,
                    volume_real: "1".into(),
                    flags: 0,
                }],
            }),
            request: req_a,
        };

        // While BuildFinal is off-lock, a newer request supersedes generation A.
        let gen_b = {
            let mut controller = state.tick_controller.lock().unwrap();
            controller.begin(req_b);
            controller.generation
        };

        let outcome = complete_prepared_tick_page(&inbound, prepared).await;
        assert!(matches!(outcome, InboundOutcome::Continue));
        assert!(captured.0.lock().unwrap().is_empty());
        let controller = state.tick_controller.lock().unwrap();
        assert_eq!(controller.generation, gen_b);
        assert_eq!(
            controller.active.as_ref().map(|active| active.generation),
            Some(gen_b),
            "stale BuildFinal must not finish the newer active request"
        );
    }

    #[tokio::test]
    async fn cancelled_build_streamed_drops_stale_emit() {
        let state = BridgeState::default();
        let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
        *state.current_session.lock().unwrap() = Some("s1".into());
        let captured = Arc::new(CapturingEvents::default());
        let events: Arc<dyn BridgeEvents> = captured.clone();
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: "s1",
        };

        let req_a = sample_request(1_000, 2_000);
        let gen_a = {
            let mut controller = state.tick_controller.lock().unwrap();
            controller.begin(req_a.clone());
            controller.generation
        };
        let prepared = PreparedTickPage::BuildStreamed {
            generation: gen_a,
            cached: Some(Decimal::new(1, 5)),
            ticks: FinishedTicks::Streamed(CompactTickProfile {
                tick_size: "0.00001".into(),
                complete: true,
                counts: FixedRangeProfileAccumulator::new(16),
            }),
            request: req_a,
            elapsed_ms: 5,
            pages: 1,
        };

        // Cancel advances generation before spawn_blocking completes.
        state.tick_controller.lock().unwrap().cancel();

        let outcome = complete_prepared_tick_page(&inbound, prepared).await;
        assert!(matches!(outcome, InboundOutcome::Continue));
        assert!(captured.0.lock().unwrap().is_empty());
    }

    // ---- A refresh that supersedes a build already on the blocking pool ----
    //
    // `complete_prepared_tick_page` runs the profile math on `spawn_blocking`
    // with `session_work` released, so the frontend's next refresh can arrive
    // while the previous profile is still being built. The superseded build may
    // be dropped — the frontend already replaced that request — but the newer
    // request must still end with its own terminal event
    // (`tick-profile` / `tick-profile-error` / `tick-profile-cancelled`).

    const SUPERSEDED_SYMBOL: &str = "EURUSD";
    const SUPERSEDED_SESSION: &str = "s1";

    /// A connected bridge with the chart on [`SUPERSEDED_SYMBOL`].
    fn connected_state() -> BridgeState {
        let state = BridgeState::default();
        *state.current_session.lock().unwrap() = Some(SUPERSEDED_SESSION.into());
        state.market.lock().unwrap().symbol = Some(SUPERSEDED_SYMBOL.into());
        state
    }

    /// Every payload published under `name`, in emission order.
    fn events_named(captured: &CapturingEvents, name: &str) -> Vec<serde_json::Value> {
        captured
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(event, _)| event == name)
            .map(|(_, payload)| payload.clone())
            .collect()
    }

    /// The terminal events emitted so far, whatever their kind.
    fn terminal_events(captured: &CapturingEvents) -> Vec<String> {
        captured
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(event, _)| {
                matches!(
                    event.as_str(),
                    "tick-profile" | "tick-profile-error" | "tick-profile-cancelled"
                )
            })
            .map(|(event, _)| event.clone())
            .collect()
    }

    /// One tick of the live feed: a bid change, so one unit of profile weight.
    fn live_tick(time_ms: i64) -> MarketTick {
        MarketTick {
            time_ms,
            bid: "1.10000".into(),
            ask: "1.10010".into(),
            last: "0".into(),
            volume: 0,
            volume_real: "0".into(),
            flags: 2,
        }
    }

    /// A complete page of the EA's answer for `request_id`.
    fn complete_page(
        request_id: &str,
        from_ms: i64,
        to_ms: i64,
        ticks: Vec<MarketTick>,
    ) -> TickHistorySnapshot {
        TickHistorySnapshot {
            request_id: request_id.into(),
            symbol: SUPERSEDED_SYMBOL.into(),
            from_ms,
            to_ms,
            tick_size: "0.00001".into(),
            complete: true,
            synchronized: true,
            ticks,
        }
    }

    /// The `tick_history_snapshot` frame the EA sends back for `snapshot`, in
    /// the raw form the market-frame handlers read.
    fn snapshot_envelope(snapshot: TickHistorySnapshot) -> RawEnvelope {
        let text = serde_json::to_string(&snapshot).unwrap();
        let payload = serde_json::value::RawValue::from_string(text).unwrap();
        RawEnvelope {
            v: PROTOCOL_VERSION,
            message_type: MessageType::TickHistorySnapshot,
            id: snapshot.request_id,
            session_id: Some(SUPERSEDED_SESSION.into()),
            sent_at_ms: 0,
            payload,
        }
    }

    /// What `flush_outbound` does with a queued profile request: take it, ask
    /// the controller for the page it maps to, and expect that page under a
    /// fresh id.
    fn next_tick_page(state: &BridgeState, request_id: &str) -> TickHistoryRequest {
        assert!(
            state.pending_tick_profile.lock().unwrap().take().is_some(),
            "the request must be queued for the wire"
        );
        let (generation, page) = state
            .tick_controller
            .lock()
            .unwrap()
            .next_page()
            .expect("a queued request maps to the next page");
        *state.expected_tick_profile.lock().unwrap() =
            Some((generation, request_id.to_owned(), page.clone()));
        page.wire
    }

    #[tokio::test]
    async fn a_refresh_arriving_during_the_previous_build_answers_the_newer_request() {
        let state = connected_state();
        let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
        let captured = Arc::new(CapturingEvents::default());
        let events: Arc<dyn BridgeEvents> = captured.clone();
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: SUPERSEDED_SESSION,
        };

        // Request A: the open range up to the newest quote.
        let request_a = sample_request(1_000, 2_000);
        let generation_a = {
            let mut controller = state.tick_controller.lock().unwrap();
            controller.begin(request_a.clone());
            controller.generation
        };
        // The EA's answer to A's only page (the whole range) is ingested and its
        // profile prepared — exactly what `tick_history` does before handing the
        // math to the blocking pool — but it is not completed yet.
        let prepared_a = {
            let mut controller = state.tick_controller.lock().unwrap();
            let result = controller.ingest(
                generation_a,
                complete_page(
                    "rust-ticks-a",
                    1_000,
                    2_000,
                    vec![live_tick(1_100), live_tick(1_500)],
                ),
            );
            let progress = controller.progress();
            prepare_tick_page(&inbound, generation_a, result, progress)
        };
        assert!(matches!(prepared_a, PreparedTickPage::BuildFinal { .. }));

        // The refresh (later end) arrives while A's profile is still on the pool:
        // it invalidates A and re-plans the range from the page A cached.
        let refresh = request_tick_profile_inner(
            &state,
            SUPERSEDED_SYMBOL.into(),
            1_000,
            3_000,
            RowLayout::default(),
            DEFAULT_VALUE_AREA_PERCENT,
        )
        .expect("the refresh is a valid request");
        assert!(matches!(refresh, ProfileStart::Loading(_)));

        // A's build lands now. It must not paint over the newer request, and its
        // own request gets no terminal event: the frontend already replaced it.
        let outcome = complete_prepared_tick_page(&inbound, prepared_a).await;
        assert!(matches!(outcome, InboundOutcome::Continue));
        assert!(
            terminal_events(&captured).is_empty(),
            "a superseded build must not answer anything: {:?}",
            terminal_events(&captured)
        );

        // The newer request is still answered: only the ticks the cache does not
        // hold are asked for, and its profile names its own end.
        let page = next_tick_page(&state, "rust-ticks-refresh");
        assert_eq!(
            (page.from_ms, page.to_ms),
            (2_000, 3_000),
            "only the ticks the cache does not hold are asked for"
        );
        tick_history(
            &inbound,
            snapshot_envelope(complete_page(
                "rust-ticks-refresh",
                2_000,
                3_000,
                vec![live_tick(2_100), live_tick(2_400)],
            )),
        )
        .await;

        let profiles = events_named(&captured, "tick-profile");
        assert_eq!(
            profiles.len(),
            1,
            "the newest request must end with its own profile"
        );
        assert_eq!(profiles[0]["fromMs"], 1_000);
        assert_eq!(profiles[0]["endMs"], 3_000);
        assert_eq!(profiles[0]["totalWeight"], 4);
        assert!(events_named(&captured, "tick-profile-error").is_empty());

        // A repeat of the answered range comes straight from the cache, so the
        // following live refresh cannot hang either.
        match request_tick_profile_inner(
            &state,
            SUPERSEDED_SYMBOL.into(),
            1_000,
            3_000,
            RowLayout::default(),
            DEFAULT_VALUE_AREA_PERCENT,
        )
        .expect("the repeat is a valid request")
        {
            ProfileStart::Ready(profile) => {
                assert_eq!(profile.end_ms, 3_000);
                assert_eq!(profile.total_weight, 4);
            }
            ProfileStart::Loading(_) => panic!("the answered range is fully cached"),
        }
    }

    #[tokio::test]
    async fn a_build_superseded_by_a_cancel_leaves_the_cancellation_as_the_terminal_event() {
        let state = connected_state();
        let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
        let captured = Arc::new(CapturingEvents::default());
        let events: Arc<dyn BridgeEvents> = captured.clone();
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: SUPERSEDED_SESSION,
        };

        let request = sample_request(1_000, 2_000);
        let generation = {
            let mut controller = state.tick_controller.lock().unwrap();
            controller.begin(request);
            controller.generation
        };
        let prepared = {
            let mut controller = state.tick_controller.lock().unwrap();
            let result = controller.ingest(
                generation,
                complete_page("rust-ticks-1", 1_000, 2_000, vec![live_tick(1_100)]),
            );
            let progress = controller.progress();
            prepare_tick_page(&inbound, generation, result, progress)
        };

        // The drawing is deleted while the profile is being built: the cancel is
        // the event the frontend stops waiting for.
        let cancelled = crate::bridge::commands::cancel_active_tick_profile(&state)
            .expect("the active profile names itself in the cancellation");

        let outcome = complete_prepared_tick_page(&inbound, prepared).await;
        assert!(matches!(outcome, InboundOutcome::Continue));
        assert!(events_named(&captured, "tick-profile").is_empty());
        assert!(events_named(&captured, "tick-profile-error").is_empty());
        assert_eq!(cancelled.from_ms, 1_000);
        assert_eq!(cancelled.end_ms, 2_000);
    }
}
