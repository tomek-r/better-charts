//! Which window the tick-profile command keeps live, when it stops, and how the quotes of the chart
//! symbol keep its ticks up to date.
use super::common::RecordedEvents;
use super::tick_profile::{live_state, start_profile, FIRST_END_MS, LIVE_FROM_MS, LIVE_SYMBOL};
use super::*;
use crate::bridge::commands::{cancel_active_tick_profile, start_tick_profile, ProfileStart};
use crate::bridge::inbound_market::{tick_history, tick_history_error, tick_price_history};
use crate::bridge::indicator_ticks::clear_indicator_ticks;
use crate::execution_adapter::ExecutionAdapterState;
use crate::execution_journal::ExecutionSafetyState;
use std::sync::Arc;
use std::time::Instant;
use trading_core::footprint::TICK_FLAG_BUY;
use trading_core::protocol::{
    Envelope, ErrorCode, ErrorPayload, MarketTick, MessageType, TickHistorySnapshot, TickStream,
    PROTOCOL_VERSION,
};
use trading_core::volume_profile::{
    RowLayout, DEFAULT_VALUE_AREA_PERCENT, TICK_FLAG_ASK, TICK_FLAG_BID,
};

const HOUR_MS: i64 = 3_600_000;

/// The range's own end, an hour after its start: past every request end here.
const LIVE_UNTIL_MS: i64 = LIVE_FROM_MS + HOUR_MS;

/// A symbol the chart is not on.
const OTHER_SYMBOL: &str = "GER40";

/// The tick limit of the request the live window is asked about; no window
/// decision reads it.
const REQUEST_MAX_TICKS: u32 = 500;

/// The request the frontend starts and then asks to keep live.
fn window_request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: LIVE_SYMBOL.into(),
            from_ms: LIVE_FROM_MS,
            to_ms: FIRST_END_MS,
            max_ticks: REQUEST_MAX_TICKS,
        },
        settings: ProfileSettings::default(),
    }
}

/// Starts the first load of the open range, kept live until `live_until_ms`.
fn start_live_window(state: &BridgeState, live_until_ms: Option<i64>) {
    start_tick_profile(
        state,
        LIVE_SYMBOL.into(),
        LIVE_FROM_MS,
        FIRST_END_MS,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
        live_until_ms,
    )
    .expect("the window request is valid");
}

#[test]
fn a_range_that_outlives_its_request_end_is_kept_live() {
    let state = live_state(false);
    start_live_window(&state, Some(LIVE_UNTIL_MS));
    assert!(wants_live_profile(&state, &window_request()));
}

#[test]
fn a_request_without_a_live_end_keeps_nothing_live() {
    let state = live_state(false);
    start_profile(&state, FIRST_END_MS);
    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_live_end_at_the_request_end_keeps_nothing_live() {
    let state = live_state(false);
    start_live_window(&state, Some(LIVE_UNTIL_MS));
    start_live_window(&state, Some(FIRST_END_MS));
    assert!(
        !wants_live_profile(&state, &window_request()),
        "the live end supersedes the previous window"
    );
}

#[test]
fn cancelling_the_profile_drops_the_live_window() {
    let state = live_state(false);
    start_live_window(&state, Some(LIVE_UNTIL_MS));
    // The view is the caller's to publish; the window is what this test reads.
    let _cancelled = cancel_active_tick_profile(&state);
    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_new_session_or_chart_symbol_drops_the_live_window() {
    let state = live_state(false);
    start_live_window(&state, Some(LIVE_UNTIL_MS));
    clear_indicator_ticks(&state);
    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_request_refused_for_another_symbol_keeps_the_previous_window() {
    let state = live_state(false);
    start_live_window(&state, Some(LIVE_UNTIL_MS));

    let refused = start_tick_profile(
        &state,
        OTHER_SYMBOL.into(),
        LIVE_FROM_MS,
        FIRST_END_MS,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
        Some(LIVE_UNTIL_MS),
    );
    assert!(
        refused.is_err(),
        "only the chart symbol has a profile to keep live"
    );
    assert!(wants_live_profile(&state, &window_request()));
}

// ---- The ticks a quote brings the open profile ----

/// The session the bridge is connected under.
const SESSION: &str = "session-1";
/// A session the bridge is not connected under.
const OTHER_SESSION: &str = "session-2";
/// The symbol the chart shows, whose quotes keep the profile live.
const CHART_SYMBOL: &str = "NAS100";
const TIMEFRAME: &str = "M1";
/// The range of the profile the frontend placed, still open until [`RANGE_END_MS`].
const SEED_FROM_MS: i64 = 1_000;
const SEED_TO_MS: i64 = 2_000;
const RANGE_END_MS: i64 = 60_000;
/// A quote of the chart symbol after the seed profile's edge, inside the open range.
const QUOTE_MS: i64 = 3_000;
/// The tick size the answered pages report.
const TICK_SIZE: &str = "0.1";
/// The grid step the recorded bids of the tape fall back to: 100.0, 101.0, 102.0, 102.5.
const TAPE_TICK_SIZE: &str = "0.5";
/// The id the frontend's first load of the open range is answered under.
const LOAD_ID: &str = "rust-ticks-load";
/// The id the load answered with price counts is asked under.
const COUNTED_ID: &str = "rust-ticks-counted";
/// The id the load a newer request supersedes is asked under.
const SUPERSEDED_ID: &str = "rust-ticks-superseded";
/// The id a fresh bridge answers the reloaded window under.
const RELOAD_ID: &str = "rust-ticks-reload";

/// One tick of the chart's tape, with a bid and an ask move.
fn tick(time_ms: i64, bid: &str, ask: &str) -> MarketTick {
    MarketTick {
        time_ms,
        bid: bid.to_owned(),
        ask: ask.to_owned(),
        last: bid.to_owned(),
        volume: 1,
        volume_real: "1".to_owned(),
        flags: TICK_FLAG_BID | TICK_FLAG_ASK,
    }
}

/// The ticks the seed profile counted.
fn seed_ticks() -> Vec<MarketTick> {
    vec![
        tick(SEED_FROM_MS + 100, "100.0", "100.5"),
        tick(SEED_FROM_MS + 500, "101.0", "101.5"),
    ]
}

/// The ticks the chart traded between the seed profile's edge and [`QUOTE_MS`].
fn later_ticks() -> Vec<MarketTick> {
    vec![
        tick(SEED_TO_MS + 100, "102.0", "102.5"),
        tick(SEED_TO_MS + 400, "102.5", "103.0"),
    ]
}

/// Every tick of the open range up to [`QUOTE_MS`].
fn tape_up_to_quote() -> Vec<MarketTick> {
    seed_ticks().into_iter().chain(later_ticks()).collect()
}

/// One complete page of `ticks` over `from_ms..to_ms`, awaited under `request_id`.
fn page(request_id: &str, from_ms: i64, to_ms: i64, ticks: &[MarketTick]) -> TickHistorySnapshot {
    sized_page(request_id, from_ms, to_ms, TICK_SIZE, ticks)
}

/// The same page on `tick_size`, the grid step a computed profile may fall back to.
fn sized_page(
    request_id: &str,
    from_ms: i64,
    to_ms: i64,
    tick_size: &str,
    ticks: &[MarketTick],
) -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: request_id.to_owned(),
        symbol: CHART_SYMBOL.to_owned(),
        from_ms,
        to_ms,
        tick_size: tick_size.to_owned(),
        complete: true,
        ticks: ticks.to_vec(),
    }
}

/// The live target the frontend asked for: the open range, kept until its own end.
fn live_target() -> LiveTarget {
    LiveTarget {
        symbol: CHART_SYMBOL.to_owned(),
        from_ms: SEED_FROM_MS,
        to_ms: SEED_TO_MS,
        live_until_ms: RANGE_END_MS,
    }
}

/// The request the seed profile was loaded with.
fn seed_request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: CHART_SYMBOL.to_owned(),
            from_ms: SEED_FROM_MS,
            to_ms: SEED_TO_MS,
            max_ticks: REQUEST_MAX_TICKS,
        },
        settings: ProfileSettings::default(),
    }
}

/// A connected bridge on [`CHART_SYMBOL`] that holds no tick of the range yet.
fn connected_state() -> (BridgeState, Arc<RecordedEvents>) {
    let recorded = Arc::new(RecordedEvents::default());
    let state = BridgeState::with_symbol_cache_path(None);
    *state.current_session.lock().unwrap() = Some(SESSION.into());
    *state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(CHART_SYMBOL.into()),
        timeframe: Some(TIMEFRAME.into()),
        ..MarketSnapshot::default()
    };
    (state, recorded)
}

/// The same bridge with price counts negotiated by the EA.
fn counted_state() -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = connected_state();
    *state.tick_price_counts.lock().unwrap() = true;
    (state, recorded)
}

/// The same bridge, with the open range's profile seeded by its own load.
fn live_profile_state() -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = connected_state();
    target_live_profile(&state, Some(live_target()));
    let seed = page(PROFILE_LIVE_KEY, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    let counts = live_counts_from_snapshot(&seed).expect("the seed profile's counts");
    start_live_profile(
        &state,
        &seed_request(),
        Some(LiveSeed::from_counts(counts, false)),
    );
    (state, recorded)
}

/// One accepted quote of the chart symbol at `time_ms`.
fn chart_quote(time_ms: i64) -> QuoteUpdate {
    QuoteUpdate {
        symbol: CHART_SYMBOL.into(),
        time_ms,
        bid: "100".into(),
        ask: "100".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: TICK_FLAG_BUY,
    }
}

/// The inbound frame context of the connected bridge.
fn inbound<'a>(
    events: &'a Arc<dyn BridgeEvents>,
    state: &'a BridgeState,
    adapter: &'a ExecutionAdapterState,
) -> Inbound<'a> {
    Inbound {
        events,
        state,
        adapter,
        session_id: SESSION,
    }
}

/// How far past the profile's edge a stream that does not cover the live window from its start
/// begins its coverage.
const LATE_STREAM_START_MS: i64 = 300;

/// Hands the stream the frame the EA pushes for the chart symbol over `[from_ms, to_ms)`.
fn stream_ticks(state: &BridgeState, from_ms: i64, to_ms: i64, ticks: &[MarketTick]) {
    let frame = TickStream {
        symbol: CHART_SYMBOL.into(),
        from_ms,
        to_ms,
        tick_size: TICK_SIZE.into(),
        ticks: ticks.to_vec(),
    };
    state.live_ticks.lock().unwrap().extend(&frame);
}

/// Claims the live read the quote queued, as the EA receives it, and answers its wire id.
fn claim_live_page(state: &BridgeState) -> String {
    let claimed = claim_next_tick_request(state, &state.next_request_id, Instant::now())
        .expect("the quote asks for the ticks after the profile's edge");
    assert_eq!(claimed.request.key, PROFILE_LIVE_KEY);
    assert_eq!(
        (claimed.request.page.from_ms, claimed.request.page.to_ms),
        (SEED_TO_MS, QUOTE_MS),
        "the read covers the ticks between the profile's edge and the quote"
    );
    claimed.request_id
}

/// The `tick_history_snapshot` frame the EA writes for `snapshot`.
fn page_envelope(snapshot: &TickHistorySnapshot) -> Envelope {
    Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::TickHistorySnapshot,
        id: snapshot.request_id.clone(),
        session_id: Some(SESSION.into()),
        sent_at_ms: 1,
        payload: serde_json::to_value(snapshot).expect("a tick page payload"),
    }
}

/// The `error` frame the EA writes when it cannot read the page awaited under `request_id`.
fn failed_read_envelope(request_id: &str) -> Envelope {
    let error = ErrorPayload {
        code: ErrorCode::InternalError,
        message: "tick history synchronization timed out".into(),
        retryable: false,
    };
    Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::Error,
        id: request_id.to_owned(),
        session_id: Some(SESSION.into()),
        sent_at_ms: 1,
        payload: serde_json::to_value(error).expect("a tick error payload"),
    }
}

/// The live profile a full load of `ticks` up to `end_ms` publishes.
fn expected_live_profile(ticks: &[MarketTick], end_ms: i64) -> serde_json::Value {
    let loaded = page(PROFILE_LIVE_KEY, SEED_FROM_MS, end_ms, ticks);
    let counts = live_counts_from_snapshot(&loaded).expect("the loaded ticks' counts");
    let config = seed_request().config(counts.inferred_tick_size());
    serde_json::to_value(profile_result(
        CHART_SYMBOL.to_owned(),
        SEED_FROM_MS,
        end_ms,
        false,
        counts.calculate(&config),
    ))
    .expect("the expected profile serializes")
}

#[test]
fn a_quote_after_the_seed_edge_reads_the_ticks_the_live_profile_waits_for() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());

    let request_id = claim_live_page(&state);
    assert!(
        request_id.starts_with(INDICATOR_TICKS_ID_PREFIX),
        "the read travels the indicator ticks route"
    );
    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "one live read at a time"
    );
}

#[tokio::test]
async fn an_answered_live_page_publishes_the_seed_ticks_and_the_page_s() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);

    let answered = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&answered)).await,
        InboundOutcome::Continue
    ));

    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "the folded page publishes one profile");
    assert_eq!(published[0]["endMs"], QUOTE_MS);
    let all = tape_up_to_quote();
    assert_eq!(
        published[0],
        expected_live_profile(&all, QUOTE_MS),
        "the profile counts the seed's ticks and the page's"
    );
}

#[tokio::test]
async fn a_failed_live_read_is_asked_again_by_a_later_quote() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);

    assert!(matches!(
        tick_history_error(&inbound, failed_read_envelope(&request_id)).await,
        InboundOutcome::Continue
    ));
    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "the released read waits for the interval"
    );

    // The quote past the interval asks for the ticks after the edge again, since the failed page
    // folded none of them.
    std::thread::sleep(LIVE_READ_INTERVAL);
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let asked_again = claim_live_page(&state);
    assert_ne!(asked_again, request_id, "the read is asked under a new id");
}

#[tokio::test]
async fn a_page_the_read_cannot_answer_drops_the_live_profile() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);

    // A page of another symbol does not answer the read it was claimed under.
    let mut invalid = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    invalid.symbol = OTHER_SYMBOL.to_owned();
    assert!(matches!(
        tick_history(&inbound, page_envelope(&invalid)).await,
        InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, _)
    ));

    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "a dropped profile asks for no more ticks"
    );
    assert!(recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[test]
fn a_quote_of_another_session_reads_no_live_ticks() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    assert!(accept_quote(&events, &state, OTHER_SESSION, chart_quote(QUOTE_MS)).is_none());

    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "another session's quote asks for no tick"
    );
    assert!(recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[test]
fn the_streamed_ticks_answer_the_live_profile_without_a_wire_request() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());

    stream_ticks(&state, SEED_TO_MS, QUOTE_MS, &later_ticks());
    answer_streamed_reads(&state, &events, SESSION);

    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "the stream answered the live read, so no page reaches the EA"
    );
    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(
        published.len(),
        1,
        "the streamed page publishes the profile"
    );
    assert_eq!(
        published[0],
        expected_live_profile(&tape_up_to_quote(), QUOTE_MS),
        "the profile counts the seed's ticks and the streamed ones"
    );
}

#[test]
fn a_live_window_the_stream_covers_only_past_its_start_goes_to_the_ea() {
    let (state, recorded) = live_profile_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());

    // The stream covers the window only from past its start: the tick the tape traded before that
    // instant is outside its span.
    let streamed = later_ticks().split_off(1);
    stream_ticks(
        &state,
        SEED_TO_MS + LATE_STREAM_START_MS,
        QUOTE_MS,
        &streamed,
    );
    answer_streamed_reads(&state, &events, SESSION);

    assert!(
        recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty(),
        "the stream answers no window it does not cover from its start"
    );
    let request_id = claim_live_page(&state);
    assert!(
        request_id.starts_with(INDICATOR_TICKS_ID_PREFIX),
        "the uncovered live window is the EA's to answer"
    );
}

// ---- The finished load that seeds the live profile ----

/// Asks for the chart symbol's window ending at `end_ms`, kept live until
/// `live_until_ms`.
fn request_window(state: &BridgeState, end_ms: i64, live_until_ms: Option<i64>) -> ProfileStart {
    start_tick_profile(
        state,
        CHART_SYMBOL.into(),
        SEED_FROM_MS,
        end_ms,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
        live_until_ms,
    )
    .expect("the chart symbol's window is a valid request")
}

/// Takes the queued load as the outbound flush does, and expects its page
/// under `request_id`.
fn next_profile_page(state: &BridgeState, request_id: &str) -> (u64, TickProfileRequest) {
    assert!(
        state.pending_tick_profile.lock().unwrap().take().is_some(),
        "the load is queued for the wire"
    );
    let (generation, page) = state
        .tick_controller
        .lock()
        .unwrap()
        .next_page()
        .expect("a queued load maps to its first page");
    *state.expected_tick_profile.lock().unwrap() =
        Some((generation, request_id.to_owned(), page.clone()));
    (generation, page)
}

/// The profile a fresh bridge publishes for `ticks` over
/// `SEED_FROM_MS..end_ms`: what a full reload of that window computes.
async fn reloaded_profile(ticks: &[MarketTick], end_ms: i64) -> serde_json::Value {
    let (reloaded, recorded) = connected_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &reloaded, &adapter);

    assert!(matches!(
        request_window(&reloaded, end_ms, None),
        ProfileStart::Loading(_)
    ));
    next_profile_page(&reloaded, RELOAD_ID);
    let reload = sized_page(RELOAD_ID, SEED_FROM_MS, end_ms, TAPE_TICK_SIZE, ticks);
    assert!(matches!(
        tick_history(&inbound, page_envelope(&reload)).await,
        InboundOutcome::Continue
    ));
    let mut profiles = recorded.named("tick-profile");
    assert_eq!(profiles.len(), 1, "the reload publishes one profile");
    profiles.remove(0)
}

/// The `tick_price_history` frame the EA answers the open range's load with:
/// the weight [`seed_ticks`] fold, counted by price.
fn counted_page_envelope(request_id: &str) -> Envelope {
    Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::TickPriceHistorySnapshot,
        id: request_id.to_owned(),
        session_id: Some(SESSION.into()),
        sent_at_ms: 1,
        payload: serde_json::json!({
            "request_id": request_id,
            "symbol": CHART_SYMBOL,
            "from_ms": SEED_FROM_MS,
            "to_ms": SEED_TO_MS,
            "through_ms": SEED_TO_MS,
            "tick_size": TICK_SIZE,
            "complete": true,
            "loaded_ticks": seed_ticks().len(),
            "rejected_ticks": 0,
            "min_quote": "100.0",
            "max_quote": "101.5",
            "prices": [
                { "price": "100.0", "total": 1, "bid": 1, "ask": 0, "bid_seen": true },
                { "price": "100.5", "total": 0, "bid": 0, "ask": 1, "bid_seen": false },
                { "price": "101.0", "total": 1, "bid": 1, "ask": 0, "bid_seen": true },
                { "price": "101.5", "total": 0, "bid": 0, "ask": 1, "bid_seen": false },
            ],
        }),
    }
}

#[tokio::test]
async fn the_load_that_started_the_live_profile_seeds_its_counts() {
    let (state, recorded) = connected_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);

    assert!(matches!(
        request_window(&state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Loading(_)
    ));
    let (_, load_page) = next_profile_page(&state, LOAD_ID);
    assert_eq!(
        (load_page.wire.from_ms, load_page.wire.to_ms),
        (SEED_FROM_MS, SEED_TO_MS),
        "the load asks for the whole open range"
    );
    let load = page(LOAD_ID, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&load)).await,
        InboundOutcome::Continue
    ));
    assert_eq!(
        recorded.named("tick-profile").len(),
        1,
        "the load publishes its profile"
    );

    // The quote past the load's edge asks for the ticks the load did not count.
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);
    let answered = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&answered)).await,
        InboundOutcome::Continue
    ));

    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "the quote's page publishes the profile");
    assert_eq!(
        published[0],
        reloaded_profile(&tape_up_to_quote(), QUOTE_MS).await,
        "the live profile counts the load's ticks and the page's, exactly as a full reload of the same window does"
    );
}

#[tokio::test]
async fn a_counted_load_seeds_the_live_profile_too() {
    let (state, recorded) = counted_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);

    assert!(matches!(
        request_window(&state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Loading(_)
    ));
    next_profile_page(&state, COUNTED_ID);
    assert!(matches!(
        tick_price_history(&inbound, counted_page_envelope(COUNTED_ID)).await,
        InboundOutcome::Continue
    ));
    assert_eq!(
        recorded.named("tick-profile").len(),
        1,
        "the counted load publishes its profile"
    );
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);
    let answered = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&answered)).await,
        InboundOutcome::Continue
    ));

    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "the counted load keeps its counts live");
    assert_eq!(
        published[0],
        reloaded_profile(&tape_up_to_quote(), QUOTE_MS).await,
        "the counted load's price counts seed the same histogram the tape's ticks do"
    );
}

#[tokio::test]
async fn a_cached_load_with_a_live_target_seeds_the_live_profile() {
    let (state, recorded) = connected_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);

    // A first load caches the range's ticks.
    assert!(matches!(
        request_window(&state, SEED_TO_MS, None),
        ProfileStart::Loading(_)
    ));
    next_profile_page(&state, LOAD_ID);
    let load = page(LOAD_ID, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&load)).await,
        InboundOutcome::Continue
    ));
    assert_eq!(recorded.named("tick-profile").len(), 1);

    // The same window with a live end comes straight from the cache...
    assert!(matches!(
        request_window(&state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Ready(_)
    ));

    // ...and its counts still seed the live profile.
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    let request_id = claim_live_page(&state);
    let answered = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&answered)).await,
        InboundOutcome::Continue
    ));

    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "the cached load goes live too");
    assert_eq!(
        published[0],
        reloaded_profile(&tape_up_to_quote(), QUOTE_MS).await,
        "the live profile counts the cached ticks and the quote's page"
    );
}

#[tokio::test]
async fn a_load_superseded_by_a_newer_request_seeds_nothing() {
    let (state, recorded) = connected_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);

    assert!(matches!(
        request_window(&state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Loading(_)
    ));
    let (superseded, page_of_load) = next_profile_page(&state, SUPERSEDED_ID);

    // The frontend asks for the same window again before the EA answered the
    // page the previous load is awaiting.
    assert!(matches!(
        request_window(&state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Loading(_)
    ));
    assert_ne!(
        state.tick_controller.lock().unwrap().generation,
        superseded,
        "the newer request supersedes the load"
    );

    // The EA still answers the superseded page under the id it was asked with.
    *state.expected_tick_profile.lock().unwrap() =
        Some((superseded, SUPERSEDED_ID.to_owned(), page_of_load));
    let seed = page(SUPERSEDED_ID, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&seed)).await,
        InboundOutcome::Continue
    ));

    assert!(
        recorded.named("tick-profile").is_empty(),
        "a superseded load paints nothing"
    );
    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "a superseded load seeds no live profile"
    );
    assert!(recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[tokio::test]
async fn a_load_without_a_live_end_seeds_nothing() {
    let (state, recorded) = connected_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = inbound(&events, &state, &adapter);

    assert!(matches!(
        request_window(&state, SEED_TO_MS, None),
        ProfileStart::Loading(_)
    ));
    next_profile_page(&state, LOAD_ID);
    let load = page(LOAD_ID, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&load)).await,
        InboundOutcome::Continue
    ));
    assert_eq!(
        recorded.named("tick-profile").len(),
        1,
        "the one-off load publishes its profile"
    );

    assert!(accept_quote(&events, &state, SESSION, chart_quote(QUOTE_MS)).is_some());
    assert!(
        claim_next_tick_request(&state, &state.next_request_id, Instant::now()).is_none(),
        "a one-off profile is not kept live"
    );
    assert!(recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}
