//! Which window the tick-profile command keeps live, when it stops, and how the quotes of the chart
//! symbol keep its ticks up to date.
use super::common::{raw_envelope, RecordedEvents};
use super::tick_profile::{live_state, start_profile, FIRST_END_MS, LIVE_FROM_MS, LIVE_SYMBOL};
use super::*;
use crate::bridge::chart_registry::ChartId;
use crate::bridge::commands::{
    cancel_active_tick_profile, request_history_inner, start_tick_profile, LiveWindowRequest,
    ProfileStart,
};
use crate::bridge::inbound_market::{tick_history, tick_history_error, tick_price_history};
use crate::bridge::profile_live::{drop_live_profile, release_live_window, replace_live_window};
use crate::execution_adapter::ExecutionAdapterState;
use crate::execution_journal::ExecutionSafetyState;
use std::sync::Arc;
use std::time::Instant;
use trading_core::footprint::TICK_FLAG_BUY;
use trading_core::protocol::{
    initial_history_bars, Envelope, ErrorCode, ErrorPayload, MarketTick, MessageType, RawEnvelope,
    TickHistorySnapshot, TickStream, PROTOCOL_VERSION,
};
use trading_core::volume_profile::{
    RowLayout, DEFAULT_VALUE_AREA_PERCENT, TICK_FLAG_ASK, TICK_FLAG_BID,
};

const HOUR_MS: i64 = 3_600_000;

/// The range's own end, an hour after its start: past every request end here.
const LIVE_UNTIL_MS: i64 = LIVE_FROM_MS + HOUR_MS;

/// A symbol the chart is not on.
const OTHER_SYMBOL: &str = "GER40";

/// The key the frontend keeps the open range's live window under.
const WINDOW_KEY: &str = "open-range";

/// The key of a second live window, over a range the open one only follows later.
const LATER_WINDOW_KEY: &str = "later-range";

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

/// The request of a second live window: the range the open window only follows after its own end.
fn later_window_request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            from_ms: FIRST_END_MS,
            to_ms: LIVE_UNTIL_MS,
            ..window_request().wire
        },
        settings: ProfileSettings::default(),
    }
}

/// The target of the second live window, over [`later_window_request`].
fn later_window_target() -> LiveTarget {
    LiveTarget {
        key: LATER_WINDOW_KEY.to_owned(),
        request: later_window_request(),
        live_until_ms: LIVE_UNTIL_MS,
    }
}

/// Starts the open range's profile of `symbol`, kept live for `window_key` until `live_until_ms`.
fn start_live_window_of(
    state: &BridgeState,
    symbol: &str,
    window_key: &str,
    live_until_ms: i64,
) -> Result<ProfileStart, String> {
    let live = LiveWindowRequest::parse(Some(window_key.to_owned()), Some(live_until_ms))
        .expect("a named window with a live end is a valid request");
    start_tick_profile(
        state,
        symbol.into(),
        LIVE_FROM_MS,
        FIRST_END_MS,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
        live,
    )
}

/// Starts the open range's profile, kept live for `window_key` until `live_until_ms`.
fn start_live_window(state: &BridgeState, window_key: &str, live_until_ms: i64) {
    start_live_window_of(state, LIVE_SYMBOL, window_key, live_until_ms)
        .expect("the window request is valid");
}

/// The id of the second chart the two-chart tests open.
const SECOND_CHART: &str = "second-chart";

/// A bridge with a second chart open beside the active default one, both on
/// [`LIVE_SYMBOL`]: the active chart's handle and the second chart's.
fn two_live_charts() -> (BridgeState, BridgeState) {
    let state = live_state(false);
    state
        .charts
        .lock()
        .unwrap()
        .show(
            vec![
                ChartId::default(),
                ChartId::parse(SECOND_CHART).expect("chart id should be valid"),
            ],
            ChartId::default(),
        )
        .expect("showing two charts should succeed");
    let second = state
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart is open");
    second.market.lock().unwrap().symbol = Some(LIVE_SYMBOL.into());
    (state, second)
}

#[test]
fn a_range_that_outlives_its_request_end_is_kept_live() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    assert!(wants_live_profile(&state, &window_request()));
}

#[test]
fn a_request_without_a_live_end_keeps_nothing_live() {
    let state = live_state(false);
    start_profile(&state, FIRST_END_MS);
    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_live_end_at_the_request_end_drops_the_window_of_its_key() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    start_live_window(&state, WINDOW_KEY, FIRST_END_MS);
    assert!(
        !wants_live_profile(&state, &window_request()),
        "the live end at the request's own end supersedes the previous window of that key"
    );
}

#[test]
fn cancelling_the_profile_keeps_the_live_window() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    // The view is the caller's to publish; the window is what this test reads.
    let _cancelled = cancel_active_tick_profile(&state);
    assert!(
        wants_live_profile(&state, &window_request()),
        "a cancel stops the load, not a window the frontend has not released"
    );
}

#[test]
fn a_new_session_or_chart_symbol_drops_the_live_window() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    // The chart moved to another symbol, so the window of the symbol it left is gone.
    state.market.lock().unwrap().symbol = Some(OTHER_SYMBOL.into());
    drop_live_profile(&state);
    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_charts_symbol_change_drops_only_its_own_live_window() {
    let (state, second) = two_live_charts();
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    start_live_window(&second, WINDOW_KEY, LIVE_UNTIL_MS);
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    let session = state
        .current_session
        .lock()
        .unwrap()
        .clone()
        .expect("the bridge is connected under a session");

    // The second chart switched ticker, the way the frontend publishes its window.
    publish_market(
        &events,
        &second,
        &session,
        MarketSnapshot {
            symbol: Some(OTHER_SYMBOL.into()),
            timeframe: Some(TIMEFRAME.into()),
            complete: true,
            candles: vec![],
        },
    );

    assert!(
        !wants_live_profile(&second, &window_request()),
        "the chart that moved to another symbol drops its own live window"
    );
    assert!(
        wants_live_profile(&state, &window_request()),
        "the chart that kept the symbol keeps its live window"
    );
}

#[test]
fn a_request_refused_for_another_symbol_keeps_the_previous_window() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);

    let refused = start_live_window_of(&state, OTHER_SYMBOL, LATER_WINDOW_KEY, LIVE_UNTIL_MS);
    assert!(
        refused.is_err(),
        "only the chart symbol has a profile to keep live"
    );
    assert!(wants_live_profile(&state, &window_request()));
}

// Not on Windows, for the reason `order_commands` gives.
#[cfg(not(windows))]
#[test]
fn the_release_command_drops_the_window_of_its_key() {
    use tauri::Manager;
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    let app = tauri::test::mock_app();
    app.manage(state.clone());

    release_live_tick_profile(app.state(), None, WINDOW_KEY.into()).unwrap();

    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn releasing_a_key_drops_only_its_window() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    replace_live_window(&state, LATER_WINDOW_KEY, Some(later_window_target()));

    release_live_window(&state, WINDOW_KEY);

    assert!(!wants_live_profile(&state, &window_request()));
    assert!(
        wants_live_profile(&state, &later_window_request()),
        "another key's window stays live"
    );
}

#[test]
fn a_request_for_one_key_keeps_the_window_of_another() {
    let state = live_state(false);
    replace_live_window(&state, LATER_WINDOW_KEY, Some(later_window_target()));

    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);

    assert!(wants_live_profile(&state, &window_request()));
    assert!(
        wants_live_profile(&state, &later_window_request()),
        "the request names its own window, so the other one stays live"
    );
}

#[test]
fn a_request_without_a_live_key_keeps_every_window() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);
    replace_live_window(&state, LATER_WINDOW_KEY, Some(later_window_target()));

    start_profile(&state, FIRST_END_MS);

    assert!(wants_live_profile(&state, &window_request()));
    assert!(
        wants_live_profile(&state, &later_window_request()),
        "a request naming no window leaves every window alone"
    );
}

/// Asks for the history of `symbol` through the command a symbol switch runs.
fn request_history_of(state: &BridgeState, symbol: &str) {
    // The cancelled view is the caller's to publish; the window is what this test reads.
    let _cancelled = request_history_inner(
        state,
        symbol.into(),
        TIMEFRAME.into(),
        initial_history_bars(),
    )
    .expect("the history request is queued");
}

/// A history request of the chart symbol — a timeframe switch — keeps its live windows live.
#[test]
fn a_history_request_of_the_chart_symbol_keeps_the_live_windows() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);

    request_history_of(&state, LIVE_SYMBOL);

    assert!(wants_live_profile(&state, &window_request()));
}

/// A history request of another symbol leaves the live windows of the chart symbol behind.
#[test]
fn a_history_request_of_another_symbol_drops_the_live_windows() {
    let state = live_state(false);
    start_live_window(&state, WINDOW_KEY, LIVE_UNTIL_MS);

    request_history_of(&state, OTHER_SYMBOL);

    assert!(!wants_live_profile(&state, &window_request()));
}

#[test]
fn a_live_end_without_a_key_is_refused() {
    assert!(
        LiveWindowRequest::parse(None, Some(LIVE_UNTIL_MS)).is_err(),
        "no window can follow without a key to name it"
    );
}

#[test]
fn an_empty_live_key_is_refused() {
    assert!(
        LiveWindowRequest::parse(Some(String::new()), Some(LIVE_UNTIL_MS)).is_err(),
        "a window must be named by a key the frontend can release"
    );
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
        synchronized: true,
        ticks: ticks.to_vec(),
    }
}

/// The live target the frontend asked for under `window_key`: the open range, kept until its own
/// end.
fn live_target(window_key: &str) -> LiveTarget {
    LiveTarget {
        key: window_key.to_owned(),
        request: seed_request(),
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

/// A bridge a test drives on [`CHART_SYMBOL`]: its state, the events it publishes, and the adapter
/// the EA's frames are read through.
struct ProfileBridge {
    state: BridgeState,
    recorded: Arc<RecordedEvents>,
    events: Arc<dyn BridgeEvents>,
    adapter: ExecutionAdapterState,
}

impl ProfileBridge {
    /// A connected bridge that holds no tick of the range yet.
    fn connected() -> Self {
        let recorded = Arc::new(RecordedEvents::default());
        let state = BridgeState::with_symbol_cache_path(None);
        *state.current_session.lock().unwrap() = Some(SESSION.into());
        *state.market.lock().unwrap() = MarketSnapshot {
            symbol: Some(CHART_SYMBOL.into()),
            timeframe: Some(TIMEFRAME.into()),
            ..MarketSnapshot::default()
        };
        let events: Arc<dyn BridgeEvents> = recorded.clone();
        Self {
            state,
            recorded,
            events,
            adapter: ExecutionAdapterState::new(ExecutionSafetyState::unavailable()),
        }
    }

    /// The same bridge with price counts negotiated by the EA.
    fn counted() -> Self {
        let bridge = Self::connected();
        *bridge.state.tick_price_counts.lock().unwrap() = true;
        bridge
    }

    /// The same bridge, with the open range's profile seeded for every window keyed in
    /// `window_keys`.
    fn live_windows(window_keys: &[&str]) -> Self {
        let bridge = Self::connected();
        for &window_key in window_keys {
            replace_live_window(&bridge.state, window_key, Some(live_target(window_key)));
        }
        let seed = page(PROFILE_LIVE_KEY, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
        let counts = live_counts_from_snapshot(&seed).expect("the seed profile's counts");
        start_live_profile(
            &bridge.state,
            &seed_request(),
            Some(LiveSeed::from_counts(counts, false)),
        );
        bridge
    }

    /// The same bridge, with the open range's profile seeded for [`WINDOW_KEY`].
    fn live_profile() -> Self {
        Self::live_windows(&[WINDOW_KEY])
    }

    /// The inbound frame context the EA's frames arrive in.
    fn inbound(&self) -> Inbound<'_> {
        inbound(&self.events, &self.state, &self.adapter)
    }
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
fn page_envelope(snapshot: &TickHistorySnapshot) -> RawEnvelope {
    raw_envelope(Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::TickHistorySnapshot,
        id: snapshot.request_id.clone(),
        session_id: Some(SESSION.into()),
        sent_at_ms: 1,
        payload: serde_json::to_value(snapshot).expect("a tick page payload"),
    })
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

/// `profile` as the frontend receives the live view of the window keyed
/// `window_key`: the profile of that window, kept live by the default chart.
fn live_view_payload(mut profile: serde_json::Value, window_key: &str) -> serde_json::Value {
    let fields = profile
        .as_object_mut()
        .expect("a profile result is a JSON object");
    fields.insert("liveKey".to_owned(), window_key.into());
    fields.insert("chartId".to_owned(), ChartId::default().as_str().into());
    profile
}

/// The profile a live view carries, without the key of the window it belongs to.
fn profile_without_live_key(view: &serde_json::Value) -> serde_json::Value {
    let mut profile = view
        .as_object()
        .expect("a live view is a JSON object")
        .clone();
    profile.remove("liveKey");
    serde_json::Value::Object(profile)
}

/// The live profile a full load of `ticks` up to `end_ms` publishes for the window keyed
/// `window_key`.
fn expected_live_profile(ticks: &[MarketTick], end_ms: i64, window_key: &str) -> serde_json::Value {
    let loaded = page(PROFILE_LIVE_KEY, SEED_FROM_MS, end_ms, ticks);
    let counts = live_counts_from_snapshot(&loaded).expect("the loaded ticks' counts");
    let config = seed_request().config(counts.inferred_tick_size());
    let profile = serde_json::to_value(profile_result(
        CHART_SYMBOL.to_owned(),
        SEED_FROM_MS,
        end_ms,
        false,
        counts.calculate(&config),
    ))
    .expect("the expected profile serializes");
    live_view_payload(profile, window_key)
}

/// Hands `bridge` the chart symbol's quote at [`QUOTE_MS`], expecting the live profile to read it.
fn accept_chart_quote(bridge: &ProfileBridge) {
    let quote = chart_quote(QUOTE_MS);
    assert!(accept_quote(&bridge.events, &bridge.state, SESSION, quote).is_some());
}

/// Asserts `state` queued no tick read for the EA, `reason` saying why none is expected.
fn assert_no_queued_read(state: &BridgeState, reason: &str) {
    assert!(
        claim_next_tick_request(state, &state.next_request_id, Instant::now()).is_none(),
        "{reason}"
    );
}

/// Answers the live read the quote queues with the tape's ticks after the profile's edge,
/// expecting the bridge to fold the page.
async fn answer_live_read(bridge: &ProfileBridge) {
    accept_chart_quote(bridge);
    let request_id = claim_live_page(&bridge.state);
    let answered = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    let inbound = bridge.inbound();
    assert!(matches!(
        tick_history(&inbound, page_envelope(&answered)).await,
        InboundOutcome::Continue
    ));
}

#[test]
fn a_quote_after_the_seed_edge_reads_the_ticks_the_live_profile_waits_for() {
    let bridge = ProfileBridge::live_profile();

    accept_chart_quote(&bridge);

    let request_id = claim_live_page(&bridge.state);
    assert!(
        request_id.starts_with(INDICATOR_TICKS_ID_PREFIX),
        "the read travels the indicator ticks route"
    );
    assert_no_queued_read(&bridge.state, "one live read at a time");
}

#[tokio::test]
async fn an_answered_live_page_publishes_the_seed_ticks_and_the_page_s() {
    let bridge = ProfileBridge::live_profile();
    answer_live_read(&bridge).await;

    let published = bridge.recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "the folded page publishes one profile");
    assert_eq!(published[0]["endMs"], QUOTE_MS);
    let all = tape_up_to_quote();
    assert_eq!(
        published[0],
        expected_live_profile(&all, QUOTE_MS, WINDOW_KEY),
        "the profile counts the seed's ticks and the page's"
    );
}

#[tokio::test]
async fn one_answered_page_publishes_one_profile_per_open_window() {
    let bridge = ProfileBridge::live_windows(&[WINDOW_KEY, LATER_WINDOW_KEY]);

    answer_live_read(&bridge).await;

    let published = bridge.recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(
        published.len(),
        2,
        "one answered page advances every open window"
    );
    let tape = tape_up_to_quote();
    for window_key in [WINDOW_KEY, LATER_WINDOW_KEY] {
        assert!(
            published.contains(&expected_live_profile(&tape, QUOTE_MS, window_key)),
            "the page publishes the profile of the window keyed {window_key}"
        );
    }
}

#[tokio::test]
async fn a_failed_live_read_is_asked_again_by_a_later_quote() {
    let bridge = ProfileBridge::live_profile();
    let inbound = bridge.inbound();
    accept_chart_quote(&bridge);
    let request_id = claim_live_page(&bridge.state);

    assert!(matches!(
        tick_history_error(&inbound, failed_read_envelope(&request_id)).await,
        InboundOutcome::Continue
    ));
    assert_no_queued_read(&bridge.state, "the released read waits for the interval");

    // The quote past the interval asks for the ticks after the edge again, since the failed page
    // folded none of them.
    std::thread::sleep(LIVE_READ_INTERVAL);
    accept_chart_quote(&bridge);
    let asked_again = claim_live_page(&bridge.state);
    assert_ne!(asked_again, request_id, "the read is asked under a new id");
}

#[tokio::test]
async fn a_page_the_read_cannot_answer_drops_the_live_profile() {
    let bridge = ProfileBridge::live_profile();
    let inbound = bridge.inbound();
    accept_chart_quote(&bridge);
    let request_id = claim_live_page(&bridge.state);

    // A page of another symbol does not answer the read it was claimed under.
    let mut invalid = page(&request_id, SEED_TO_MS, QUOTE_MS, &later_ticks());
    invalid.symbol = OTHER_SYMBOL.to_owned();
    assert!(matches!(
        tick_history(&inbound, page_envelope(&invalid)).await,
        InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, _)
    ));

    assert_eq!(
        bridge.state.profile_live.lock().unwrap().live_edge_ms(),
        None,
        "the window no longer follows the feed"
    );
    accept_chart_quote(&bridge);
    assert_no_queued_read(&bridge.state, "a dropped profile asks for no more ticks");
    assert!(bridge.recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[test]
fn a_quote_of_another_session_reads_no_live_ticks() {
    let bridge = ProfileBridge::live_profile();
    let quote = chart_quote(QUOTE_MS);

    assert!(accept_quote(&bridge.events, &bridge.state, OTHER_SESSION, quote).is_none());

    assert_no_queued_read(&bridge.state, "another session's quote asks for no tick");
    assert!(bridge.recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[test]
fn the_streamed_ticks_answer_the_live_profile_without_a_wire_request() {
    let bridge = ProfileBridge::live_profile();
    *bridge.state.tick_stream.lock().unwrap() = true;
    accept_chart_quote(&bridge);

    stream_ticks(&bridge.state, SEED_TO_MS, QUOTE_MS, &later_ticks());
    answer_streamed_reads(&bridge.state, &bridge.events, SESSION);

    assert_no_queued_read(
        &bridge.state,
        "the stream answered the live read, so no page reaches the EA",
    );
    let published = bridge.recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(
        published.len(),
        1,
        "the streamed page publishes the profile"
    );
    assert_eq!(
        published[0],
        expected_live_profile(&tape_up_to_quote(), QUOTE_MS, WINDOW_KEY),
        "the profile counts the seed's ticks and the streamed ones"
    );
}

#[test]
fn a_live_window_the_stream_covers_only_past_its_start_goes_to_the_ea() {
    let bridge = ProfileBridge::live_profile();
    *bridge.state.tick_stream.lock().unwrap() = true;
    accept_chart_quote(&bridge);

    // The stream covers the window only from past its start: the tick the tape traded before that
    // instant is outside its span.
    let streamed = later_ticks().split_off(1);
    stream_ticks(
        &bridge.state,
        SEED_TO_MS + LATE_STREAM_START_MS,
        QUOTE_MS,
        &streamed,
    );
    answer_streamed_reads(&bridge.state, &bridge.events, SESSION);

    assert!(
        bridge.recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty(),
        "the stream answers no window it does not cover from its start"
    );
    let request_id = claim_live_page(&bridge.state);
    assert!(
        request_id.starts_with(INDICATOR_TICKS_ID_PREFIX),
        "the uncovered live window is the EA's to answer"
    );
}

// ---- The finished load that seeds the live profile ----

/// Asks for the chart symbol's window ending at `end_ms`, kept live under [`WINDOW_KEY`] until
/// `live_until_ms`.
fn request_window(state: &BridgeState, end_ms: i64, live_until_ms: Option<i64>) -> ProfileStart {
    let live = LiveWindowRequest::parse(Some(WINDOW_KEY.to_owned()), live_until_ms)
        .expect("a named live window is a valid request");
    start_tick_profile(
        state,
        CHART_SYMBOL.into(),
        SEED_FROM_MS,
        end_ms,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
        live,
    )
    .expect("the chart symbol's window is a valid request")
}

/// Asks for the same window as [`request_window`], expecting the EA to load it.
fn request_loading_window(bridge: &ProfileBridge, end_ms: i64, live_until_ms: Option<i64>) {
    assert!(matches!(
        request_window(&bridge.state, end_ms, live_until_ms),
        ProfileStart::Loading(_)
    ));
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

/// Answers the open range's load queued under `request_id` with [`seed_ticks`], expecting the
/// bridge to fold the page.
async fn answer_seed_load(bridge: &ProfileBridge, request_id: &str) {
    next_profile_page(&bridge.state, request_id);
    let load = page(request_id, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    let inbound = bridge.inbound();
    assert!(matches!(
        tick_history(&inbound, page_envelope(&load)).await,
        InboundOutcome::Continue
    ));
}

/// The profile a fresh bridge publishes for `ticks` over
/// `SEED_FROM_MS..end_ms`: what a full reload of that window computes.
async fn reloaded_profile(ticks: &[MarketTick], end_ms: i64) -> serde_json::Value {
    let reloaded = ProfileBridge::connected();
    let inbound = reloaded.inbound();

    request_loading_window(&reloaded, end_ms, None);
    next_profile_page(&reloaded.state, RELOAD_ID);
    let reload = sized_page(RELOAD_ID, SEED_FROM_MS, end_ms, TAPE_TICK_SIZE, ticks);
    assert!(matches!(
        tick_history(&inbound, page_envelope(&reload)).await,
        InboundOutcome::Continue
    ));
    let mut profiles = reloaded.recorded.named("tick-profile");
    assert_eq!(profiles.len(), 1, "the reload publishes one profile");
    profiles.remove(0)
}

/// Asserts the live profile `recorded` published is the one a full reload of the same window
/// computes, `live_profile_message` saying why one profile is expected and `reload_message` what
/// the live window counts.
async fn assert_live_profile_matches_reload(
    recorded: &RecordedEvents,
    live_profile_message: &str,
    reload_message: &str,
) {
    let published = recorded.named(TICK_PROFILE_LIVE_EVENT);
    assert_eq!(published.len(), 1, "{live_profile_message}");
    assert_eq!(
        profile_without_live_key(&published[0]),
        reloaded_profile(&tape_up_to_quote(), QUOTE_MS).await,
        "{reload_message}"
    );
}

/// The `tick_price_history` frame the EA answers the open range's load with:
/// the weight [`seed_ticks`] fold, counted by price.
fn counted_page_envelope(request_id: &str) -> RawEnvelope {
    raw_envelope(Envelope {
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
    })
}

#[tokio::test]
async fn the_load_that_started_the_live_profile_seeds_its_counts() {
    let bridge = ProfileBridge::connected();
    let inbound = bridge.inbound();

    request_loading_window(&bridge, SEED_TO_MS, Some(RANGE_END_MS));
    let (_, load_page) = next_profile_page(&bridge.state, LOAD_ID);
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
        bridge.recorded.named("tick-profile").len(),
        1,
        "the load publishes its profile"
    );

    // The quote past the load's edge asks for the ticks the load did not count.
    answer_live_read(&bridge).await;
    assert_live_profile_matches_reload(
        &bridge.recorded,
        "the quote's page publishes the profile",
        "the live profile counts the load's ticks and the page's, exactly as a full reload of the same window does",
    )
    .await;
}

#[tokio::test]
async fn a_counted_load_seeds_the_live_profile_too() {
    let bridge = ProfileBridge::counted();
    let inbound = bridge.inbound();

    request_loading_window(&bridge, SEED_TO_MS, Some(RANGE_END_MS));
    next_profile_page(&bridge.state, COUNTED_ID);
    assert!(matches!(
        tick_price_history(&inbound, counted_page_envelope(COUNTED_ID)).await,
        InboundOutcome::Continue
    ));
    assert_eq!(
        bridge.recorded.named("tick-profile").len(),
        1,
        "the counted load publishes its profile"
    );
    answer_live_read(&bridge).await;
    assert_live_profile_matches_reload(
        &bridge.recorded,
        "the counted load keeps its counts live",
        "the counted load's price counts seed the same histogram the tape's ticks do",
    )
    .await;
}

#[tokio::test]
async fn a_cached_load_with_a_live_target_seeds_the_live_profile() {
    let bridge = ProfileBridge::connected();

    // A first load caches the range's ticks.
    request_loading_window(&bridge, SEED_TO_MS, None);
    answer_seed_load(&bridge, LOAD_ID).await;
    assert_eq!(bridge.recorded.named("tick-profile").len(), 1);

    // The same window with a live end comes straight from the cache...
    assert!(matches!(
        request_window(&bridge.state, SEED_TO_MS, Some(RANGE_END_MS)),
        ProfileStart::Ready(_)
    ));

    // ...and its counts still seed the live profile.
    answer_live_read(&bridge).await;
    assert_live_profile_matches_reload(
        &bridge.recorded,
        "the cached load goes live too",
        "the live profile counts the cached ticks and the quote's page",
    )
    .await;
}

#[tokio::test]
async fn a_load_superseded_by_a_newer_request_seeds_nothing() {
    let bridge = ProfileBridge::connected();
    let inbound = bridge.inbound();

    request_loading_window(&bridge, SEED_TO_MS, Some(RANGE_END_MS));
    let (superseded, page_of_load) = next_profile_page(&bridge.state, SUPERSEDED_ID);

    // The frontend asks for the same window again before the EA answered the
    // page the previous load is awaiting.
    request_loading_window(&bridge, SEED_TO_MS, Some(RANGE_END_MS));
    assert_ne!(
        bridge.state.tick_controller.lock().unwrap().generation,
        superseded,
        "the newer request supersedes the load"
    );

    // The EA still answers the superseded page under the id it was asked with.
    *bridge.state.expected_tick_profile.lock().unwrap() =
        Some((superseded, SUPERSEDED_ID.to_owned(), page_of_load));
    let seed = page(SUPERSEDED_ID, SEED_FROM_MS, SEED_TO_MS, &seed_ticks());
    assert!(matches!(
        tick_history(&inbound, page_envelope(&seed)).await,
        InboundOutcome::Continue
    ));

    assert!(
        bridge.recorded.named("tick-profile").is_empty(),
        "a superseded load paints nothing"
    );
    accept_chart_quote(&bridge);
    assert_no_queued_read(&bridge.state, "a superseded load seeds no live profile");
    assert!(bridge.recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[tokio::test]
async fn a_load_without_a_live_end_seeds_nothing() {
    let bridge = ProfileBridge::connected();

    request_loading_window(&bridge, SEED_TO_MS, None);
    answer_seed_load(&bridge, LOAD_ID).await;
    assert_eq!(
        bridge.recorded.named("tick-profile").len(),
        1,
        "the one-off load publishes its profile"
    );

    accept_chart_quote(&bridge);
    assert_no_queued_read(&bridge.state, "a one-off profile is not kept live");
    assert!(bridge.recorded.named(TICK_PROFILE_LIVE_EVENT).is_empty());
}

#[tokio::test]
async fn a_tick_error_of_an_unexpected_code_is_refused() {
    let bridge = ProfileBridge::live_profile();
    accept_chart_quote(&bridge);
    let request_id = claim_live_page(&bridge.state);
    let mut error = failed_read_envelope(&request_id);
    error.payload["code"] = "INVALID_MESSAGE".into();
    assert!(matches!(
        tick_history_error(&bridge.inbound(), error).await,
        InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, _)
    ));
}
