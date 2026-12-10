//! The chart's tick bars: the host reads the ticks of a tick-built interval itself, under its own
//! reserved key, and publishes only the bars they build, so the frontend never takes the raw ticks.
use super::common::{broker_symbol, RecordedEvents};
use super::*;
use crate::chart_footprint::events::{CHART_FOOTPRINT_EVENT, CHART_FOOTPRINT_FORMING_EVENT};
use crate::chart_footprint::{self, ChartFootprintRequest, ChartFootprintRowSize};
use crate::chart_tick_read::MILLISECONDS_PER_SECOND;
use crate::footprint_feed::to_trade_tick;
use rust_decimal::Decimal;
use std::time::Instant;
use trading_core::protocol::MarketTick;
use trading_core::tick_bars::{priced_ticks, whole_tick_bars, TickBar, TickGrouping};

const SESSION: &str = "session-1";
const SYMBOL: &str = "NAS100";
const INTERVAL: &str = "10T";
/// The newest instant the bridge is known to have reached: the read walks back from it.
const NOW_MS: i64 = 1_715_680_800_000;
/// The minute a read asks for first: its newest window, half-open over the newest instant.
const MINUTE_MS: i64 = 60_000;
/// The page bound these tests negotiate: wider than any window a page of theirs holds.
const PAGE_BOUND: u32 = 262_144;
/// The ticks one bar of the `10T` interval groups, and the ticks a pane of its bars needs.
const TICKS_PER_BAR: u32 = 10;
const PANE_TICKS: i64 = 5_000;
/// The milliseconds between the feed's ticks.
const TICK_SPACING_MS: i64 = 1_000;
/// The milliseconds between the live tail's ticks: the quotes that ask for them come faster.
const LIVE_TICK_SPACING_MS: i64 = 200;
/// The ticks one answered live page carries: two whole bars of the `10T` interval.
const LIVE_TICKS: i64 = 20;
/// How far past the newest instant the opening reached the tests' quotes land.
const QUOTE_MOVE_MS: i64 = 5_000;
/// The bars one drawn pane of the `10T` interval holds — `PANE_TICKS` of ten — all of them full.
const PANE_BARS: usize = 500;
/// The closed bars a drawn pane publishes: the pane without its newest, still-forming bar.
const CLOSED_PANE_BARS: usize = PANE_BARS - 1;
/// The closed bars after the live page's two new bars close the pane's forming bar and one of its own.
const LIVE_CLOSED_BARS: usize = PANE_BARS + 1;
/// The row width the footprint tests ask for: one symbol tick per row.
const FOOTPRINT_TICKS_PER_ROW: u32 = 1;
/// The value area and imbalance percentages the footprint tests ask for.
const VA_PERCENT: i64 = 70;
const IMBALANCE_PERCENT: i64 = 300;

/// The interval the chart switches to while the bars of the one it drew stay on screen, and the ticks
/// each of its bars groups.
const NEXT_INTERVAL: &str = "20T";
const NEXT_TICKS_PER_BAR: u32 = 20;

/// The symbol the chart switches to, which has no interval before it whose bars stay on screen.
const SWITCHED_SYMBOL: &str = "GER40";

/// A bridge with a live session on the chart's symbol.
fn tick_chart_state() -> (BridgeState, Arc<RecordedEvents>) {
    let recorded = Arc::new(RecordedEvents::default());
    let state = BridgeState::with_symbol_cache_path(None);
    *state.current_session.lock().unwrap() = Some(SESSION.into());
    *state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(SYMBOL.into()),
        ..MarketSnapshot::default()
    };
    state.transfer_limits.lock().unwrap().max_ticks_per_page = PAGE_BOUND;
    (state, recorded)
}

/// One tick of the chart symbol at `time_ms`, quoting a hundred on both sides.
fn tick(time_ms: i64) -> MarketTick {
    MarketTick {
        time_ms,
        bid: "100".into(),
        ask: "100".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    }
}

/// `count` ticks of the chart symbol one `spacing_ms` apart, the newest at `newest_ms`.
fn ticks_back(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    (0..count)
        .map(|index| tick(newest_ms - index * spacing_ms))
        .collect()
}

/// The ticks of `feed` in `[from_ms, to_ms)`, oldest first.
fn ticks_in(feed: &[MarketTick], from_ms: i64, to_ms: i64) -> Vec<MarketTick> {
    let mut ticks: Vec<MarketTick> = feed
        .iter()
        .filter(|tick| (from_ms..to_ms).contains(&tick.time_ms))
        .cloned()
        .collect();
    ticks.reverse();
    ticks
}

/// One answered page of the chart's tick read.
fn page(from_ms: i64, to_ms: i64, complete: bool, ticks: &[MarketTick]) -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: "rust-indicator-ticks-1".into(),
        symbol: SYMBOL.into(),
        from_ms,
        to_ms,
        tick_size: "0.1".into(),
        complete,
        ticks: ticks.to_vec(),
    }
}

/// The ten-tick grouping the chart's `10T` interval asks for.
fn grouping_ticks(count: u32) -> ChartTickGroupingInput {
    ChartTickGroupingInput::Ticks { count }
}

/// Shows the chart's `10T` interval, reading back from the newest instant the bridge knows.
fn show(state: &BridgeState, events: &Arc<dyn BridgeEvents>) -> Result<(), String> {
    show_interval(state, events, INTERVAL, TICKS_PER_BAR)
}

/// Shows `interval` of the chart symbol, its bars grouping `ticks_per_bar` ticks.
fn show_interval(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    interval: &str,
    ticks_per_bar: u32,
) -> Result<(), String> {
    show_chart_tick_bars_inner(
        state,
        events,
        SYMBOL.into(),
        interval.into(),
        grouping_ticks(ticks_per_bar),
        NOW_MS,
    )
}

/// Shows the tick read of `symbol`, as picking that symbol in the header does: the chart's market
/// follows it first.
fn show_switched_symbol(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    symbol: &str,
) -> Result<(), String> {
    *state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(symbol.into()),
        ..MarketSnapshot::default()
    };
    show_chart_tick_bars_inner(
        state,
        events,
        symbol.into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        NOW_MS,
    )
}

/// Takes the page the chart's own walk queued next without answering it, so its read waits on a page
/// that never comes.
fn take_walk_page(state: &BridgeState) {
    let claimed = claim_next_tick_request(state, &state.next_request_id, Instant::now())
        .expect("the read queued its next page");
    assert_eq!(claimed.request.key, CHART_TICK_BARS_KEY);
    assert!(
        ticks_slots(state)
            .take_awaited(&claimed.request_id)
            .is_some(),
        "the claimed page is awaited"
    );
}

/// Whether the chart's tick read slot holds the read of the interval it showed before.
fn holds_outgoing_read(state: &BridgeState) -> bool {
    state
        .chart_tick_read
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|reads| reads.outgoing.is_some())
}

/// Claims the page the chart's read queued first and answers it out of `feed`.
fn answer_first_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    feed: &[MarketTick],
) -> CoveredWindow {
    let queued = claim_next_tick_request(state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(queued.request.key, CHART_TICK_BARS_KEY);
    answer_awaited_page(state, events, &queued.request_id, feed)
}

/// Answers the page the ticks route awaits under `request_id` out of `feed`, and answers the range it
/// covered.
fn answer_awaited_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request_id: &str,
    feed: &[MarketTick],
) -> CoveredWindow {
    let request = ticks_slots(state)
        .take_awaited(request_id)
        .expect("the claimed page is awaited");
    assert_eq!(request.key, CHART_TICK_BARS_KEY);
    let answered = page(
        request.page.from_ms,
        request.page.to_ms,
        true,
        &ticks_in(feed, request.page.from_ms, request.page.to_ms),
    );
    assert!(accept_chart_tick_page(
        state,
        events,
        CHART_TICK_BARS_KEY,
        &answered
    ));
    CoveredWindow {
        from_ms: answered.from_ms,
        to_ms: answered.to_ms,
    }
}

/// The range one page of a read covered.
struct CoveredWindow {
    from_ms: i64,
    to_ms: i64,
}

/// Answers every page the chart's tick read queues after the one in flight.
fn answer_remaining_pages(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    feed: &[MarketTick],
) {
    while let Some(claimed) = claim_next_tick_request(state, &state.next_request_id, Instant::now())
    {
        answer_awaited_page(state, events, &claimed.request_id, feed);
    }
}

/// Turns the chart footprint on for a tick chart: the symbol mirror holds its tick size, so the
/// footprints of the tick-built bars have a row to measure in.
fn footprint_on(state: &BridgeState, events: &Arc<dyn BridgeEvents>) {
    state.remember_symbols([broker_symbol(SYMBOL)]);
    chart_footprint::apply(
        state,
        events,
        Some(ChartFootprintRequest {
            row_size: ChartFootprintRowSize::Manual {
                ticks_per_row: FOOTPRINT_TICKS_PER_ROW,
            },
            va_percent: Decimal::from(VA_PERCENT),
            imbalance_percent: Decimal::from(IMBALANCE_PERCENT),
        }),
    )
    .expect("a valid footprint request");
}

/// A bridge whose chart tick read has drawn its pane out of `feed`, and the events it published.
fn drawn_tick_chart(feed: &[MarketTick]) -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    show(&state, &events).expect("a live chart symbol");
    answer_first_page(&state, &events, feed);
    answer_remaining_pages(&state, &events, feed);
    (state, recorded)
}

/// A quote of `symbol` at `time_ms`, quoting a hundred on both sides: only its instant moves a read.
fn quote_at(symbol: &str, time_ms: i64) -> QuoteUpdate {
    QuoteUpdate {
        symbol: symbol.into(),
        time_ms,
        bid: "100".into(),
        ask: "100".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    }
}

/// The ticks the live tail answers with, newest first like a feed: `LIVE_TICKS` of them,
/// `LIVE_TICK_SPACING_MS` apart, the newest at `newest_ms`.
fn live_feed(newest_ms: i64) -> Vec<MarketTick> {
    ticks_back(newest_ms, LIVE_TICK_SPACING_MS, LIVE_TICKS)
}

/// The one live page the chart's tick tail queued next, as its request id and the window it asks for.
fn claim_live_tail_page(state: &BridgeState) -> (String, i64, i64) {
    let claimed = claim_next_tick_request(state, &state.next_request_id, Instant::now())
        .expect("the live tail queued its page");
    assert_eq!(claimed.request.key, CHART_TICK_BARS_LIVE_KEY);
    (
        claimed.request_id,
        claimed.request.page.from_ms,
        claimed.request.page.to_ms,
    )
}

/// Asserts that no read of the chart asked the peer for a page.
fn assert_no_tick_request(state: &BridgeState) {
    assert!(
        claim_next_tick_request(state, &state.next_request_id, Instant::now()).is_none(),
        "no read asked for a page"
    );
}

/// Answers the live page the ticks route awaits under `request_id` out of `feed`.
fn answer_live_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    request_id: &str,
    feed: &[MarketTick],
) {
    let request = ticks_slots(state)
        .take_awaited(request_id)
        .expect("the claimed live page is awaited");
    assert_eq!(request.key, CHART_TICK_BARS_LIVE_KEY);
    let answered = page(
        request.page.from_ms,
        request.page.to_ms,
        true,
        &ticks_in(feed, request.page.from_ms, request.page.to_ms),
    );
    assert!(accept_chart_tick_page(
        state,
        events,
        CHART_TICK_BARS_LIVE_KEY,
        &answered
    ));
}

/// The whole `TICKS_PER_BAR`-tick bars `ticks` build, oldest first.
fn tick_bars_of(ticks: &[MarketTick]) -> Vec<TickBar> {
    whole_tick_bars(
        &priced_ticks(ticks, to_trade_tick),
        TickGrouping::Ticks(TICKS_PER_BAR),
    )
}

#[test]
fn the_chart_s_tick_read_refuses_a_disconnected_bridge_another_symbol_and_no_bars() {
    let disconnected = BridgeState::with_symbol_cache_path(None);
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    assert_eq!(
        show(&disconnected, &events).err().as_deref(),
        Some("bridge is not connected")
    );

    let (state, _recorded) = tick_chart_state();
    let other_symbol = show_chart_tick_bars_inner(
        &state,
        &events,
        "OTHER".into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        NOW_MS,
    );
    assert_eq!(
        other_symbol.err().as_deref(),
        Some("symbol is not the chart's symbol")
    );

    let no_ticks_per_bar = show_chart_tick_bars_inner(
        &state,
        &events,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_ticks(0),
        NOW_MS,
    );
    assert_eq!(
        no_ticks_per_bar.err().as_deref(),
        Some("invalid tick chart interval")
    );

    let no_instant = show_chart_tick_bars_inner(
        &state,
        &events,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        0,
    );
    assert_eq!(
        no_instant.err().as_deref(),
        Some("invalid tick chart instant")
    );
}

/// The range a range chart asks for, and the one past the widest a chart offers.
const RANGE_TICKS: u32 = 10;
const TOO_WIDE_RANGE_TICKS: u32 = 10_001;

/// The tick size the chart symbol's cache remembers, which a range bar is measured in.
const SYMBOL_TICK_SIZE: &str = "0.1";

/// The range grouping a range chart asks for: one bar per this many of the symbol's tick sizes.
fn grouping_range(count: u32) -> ChartTickGroupingInput {
    ChartTickGroupingInput::Range { count }
}

/// Remembers the tick size of the chart symbol, so the host can measure a range bar on it.
fn remember_tick_size(state: &BridgeState) {
    let mut symbol = broker_symbol(SYMBOL);
    symbol.tick_size = SYMBOL_TICK_SIZE.into();
    state.remember_symbols([symbol]);
}

#[test]
fn a_range_chart_is_refused_while_its_symbol_has_no_tick_size() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded;

    let refused = show_chart_tick_bars_inner(
        &state,
        &events,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_range(RANGE_TICKS),
        NOW_MS,
    );

    assert_eq!(refused.err().as_deref(), Some("range tick size unknown"));
}

#[test]
fn a_range_chart_of_a_symbol_with_a_tick_size_queues_its_newest_minute() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded;
    remember_tick_size(&state);

    show_chart_tick_bars_inner(
        &state,
        &events,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_range(RANGE_TICKS),
        NOW_MS,
    )
    .expect("the host measures the range in the symbol's tick size");

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(queued.request.key, CHART_TICK_BARS_KEY);
    assert_eq!(
        (queued.request.page.from_ms, queued.request.page.to_ms),
        (NOW_MS + 1 - MINUTE_MS, NOW_MS + 1),
        "the newest minute, half-open, so the tick at the newest instant is held"
    );
}

#[test]
fn a_range_chart_of_no_range_or_one_past_the_widest_is_refused() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded;
    remember_tick_size(&state);

    for count in [0, TOO_WIDE_RANGE_TICKS] {
        let refused = show_chart_tick_bars_inner(
            &state,
            &events,
            SYMBOL.into(),
            INTERVAL.into(),
            grouping_range(count),
            NOW_MS,
        );

        assert_eq!(
            refused.err().as_deref(),
            Some("invalid tick chart interval"),
            "a range of {count} ticks"
        );
    }
}

#[test]
fn showing_a_tick_chart_queues_the_newest_minute_and_publishes_bars_only() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show(&state, &events).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(queued.request.key, CHART_TICK_BARS_KEY);
    assert_eq!(
        (queued.request.page.from_ms, queued.request.page.to_ms),
        (NOW_MS + 1 - MINUTE_MS, NOW_MS + 1),
        "the newest minute, half-open, so the tick at the newest instant is held"
    );
    answer_awaited_page(&state, &events, &queued.request_id, &feed);
    answer_remaining_pages(&state, &events, &feed);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        1,
        "the opening read publishes its pane once"
    );
    let event = &published[0];
    assert_eq!(event["symbol"], SYMBOL);
    assert_eq!(event["interval"], INTERVAL);
    assert_eq!(event["phase"], "opening");
    assert_eq!(event["more"], true);
    let bars = event["bars"].as_array().expect("the bars are a list");
    assert_eq!(bars.len(), PANE_BARS, "500 bars of ten ticks");
    assert_eq!(bars[0]["open"], "100", "a price stays a decimal string");
    assert_eq!(bars[0]["tickVolume"], TICKS_PER_BAR);
    assert!(
        bars[PANE_BARS - 1]["timeMs"]
            .as_i64()
            .expect("a bar names its time")
            > bars[0]["timeMs"].as_i64().expect("a bar names its time"),
        "the bars come oldest first"
    );
    assert!(
        recorded.named("indicator-ticks").is_empty(),
        "a reserved key never reaches the frontend"
    );
}

#[test]
fn a_page_of_another_symbol_publishes_nothing() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state, &events).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    let request = ticks_slots(&state)
        .take_awaited(&queued.request_id)
        .expect("the claimed page is awaited");
    let mut answered = page(
        request.page.from_ms,
        request.page.to_ms,
        true,
        &ticks_in(&feed, request.page.from_ms, request.page.to_ms),
    );
    answered.symbol = "OTHER".into();

    assert!(
        accept_chart_tick_page(&state, &events, CHART_TICK_BARS_KEY, &answered),
        "the key stays reserved to the chart's own read"
    );

    assert!(recorded.named(CHART_TICK_BARS_EVENT).is_empty());
}

#[test]
fn a_failed_page_publishes_the_bars_the_read_holds() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state, &events).expect("a live chart symbol");
    let covered = answer_first_page(&state, &events, &feed);
    assert_eq!(
        (covered.from_ms, covered.to_ms),
        (NOW_MS + 1 - MINUTE_MS, NOW_MS + 1)
    );

    assert!(abandon_chart_tick_read(
        &state,
        &events,
        CHART_TICK_BARS_KEY
    ));

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(published.len(), 1, "the read draws what its page built");
    let event = &published[0];
    assert_eq!(event["phase"], "opening");
    assert_eq!(event["more"], false, "nothing older is coming");
    let bars = event["bars"].as_array().expect("the bars are a list");
    assert_eq!(
        bars.len(),
        6,
        "the newest minute's sixty ticks make six bars"
    );
}

#[test]
fn an_answer_after_the_read_was_cleared_publishes_nothing() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state, &events).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    let request = ticks_slots(&state)
        .take_awaited(&queued.request_id)
        .expect("the claimed page is awaited");

    // Another chart symbol or session makes the read stale.
    clear_indicator_ticks(&state);

    let answered = page(
        request.page.from_ms,
        request.page.to_ms,
        true,
        &ticks_in(&feed, request.page.from_ms, request.page.to_ms),
    );
    assert!(
        accept_chart_tick_page(&state, &events, CHART_TICK_BARS_KEY, &answered),
        "the key stays reserved to the chart's own read"
    );
    assert!(recorded.named(CHART_TICK_BARS_EVENT).is_empty());
}

#[test]
fn the_chart_s_tick_read_asks_no_more_ticks_than_one_frame_carries() {
    let (state, recorded) = tick_chart_state();
    state.transfer_limits.lock().unwrap().max_frame_bytes = 1024 * 1024;
    let events: Arc<dyn BridgeEvents> = recorded;

    show(&state, &events).expect("the read starts");

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(
        queued.request.page.max_ticks, 6_547,
        "a mebibyte frame carries this many raw ticks at the wire's widest tick"
    );
}

#[test]
fn a_quote_of_the_chart_symbol_reads_the_ticks_after_the_opening() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let opening_events = recorded.named(CHART_TICK_BARS_EVENT);
    let opening_bars = opening_events[0]["bars"]
        .as_array()
        .expect("the bars are a list");
    let opening_newest = opening_bars.last().expect("the opening drew bars");
    assert_eq!(
        opening_newest["tickVolume"], TICKS_PER_BAR,
        "a full newest bar is what the live ticks group past"
    );

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
        "the chart's own quote is accepted"
    );

    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (from_ms, to_ms),
        (NOW_MS + 1, quote_time_ms + 1),
        "the ticks after the ones the opening took, as far as the quote's own millisecond"
    );
    assert_no_tick_request(&state);

    let live = live_feed(quote_time_ms);
    answer_live_page(&state, &events, &request_id, &live);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        2,
        "the opening keeps its one draw and the quote adds one"
    );
    let event = &published[1];
    assert_eq!(event["symbol"], SYMBOL);
    assert_eq!(event["interval"], INTERVAL);
    assert_eq!(event["phase"], "live");
    assert_eq!(event["more"], true);
    let bars = event["bars"].as_array().expect("the bars are a list");
    let expected = tick_bars_of(&ticks_in(&live, from_ms, to_ms));
    let changed = &bars[bars.len().saturating_sub(expected.len())..];
    assert_eq!(
        changed.len(),
        expected.len(),
        "the live draw carries the bars the quote's ticks build"
    );
    assert!(
        changed[0]["timeMs"].as_i64() > opening_newest["timeMs"].as_i64(),
        "the live bars follow the newest bar the opening drew"
    );
    for (bar, expected_bar) in changed.iter().zip(expected) {
        assert_eq!(
            bar["timeMs"].as_i64(),
            Some(expected_bar.time_s * MILLISECONDS_PER_SECOND)
        );
        assert_eq!(bar["tickVolume"].as_u64(), Some(expected_bar.volume));
        assert_eq!(bar["open"], expected_bar.open.to_string());
        assert_eq!(bar["high"], expected_bar.high.to_string());
        assert_eq!(bar["low"], expected_bar.low.to_string());
        assert_eq!(bar["close"], expected_bar.close.to_string());
    }
}

#[test]
fn a_quote_while_a_live_page_is_in_flight_asks_nothing_and_its_answer_reads_up_to_the_later_quote()
{
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let first_quote_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, first_quote_ms)).is_some());
    let (request_id, _, first_to_ms) = claim_live_tail_page(&state);

    let second_quote_ms = first_quote_ms + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, second_quote_ms)).is_some());
    assert_no_tick_request(&state);

    answer_live_page(&state, &events, &request_id, &live_feed(first_quote_ms));

    let (_, asked_from_ms, asked_to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (asked_from_ms, asked_to_ms),
        (first_to_ms, second_quote_ms + 1),
        "the tail reads on from the page it took, as far as the later quote"
    );
}

#[test]
fn a_failed_live_page_publishes_nothing_and_the_next_quote_asks_the_same_window() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    let _failed = ticks_slots(&state).take_awaited(&request_id);

    assert!(abandon_chart_tick_read(
        &state,
        &events,
        CHART_TICK_BARS_LIVE_KEY
    ));

    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        1,
        "a lost live page draws nothing"
    );
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let (_, asked_from_ms, asked_to_ms) = claim_live_tail_page(&state);
    assert_eq!((asked_from_ms, asked_to_ms), (from_ms, to_ms));
}

#[test]
fn an_invalid_live_page_releases_the_read_so_the_tail_asks_its_window_again() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    // The inbound route takes the awaited page before it validates it, so a page that fails
    // validation leaves its read waiting for an answer that never comes.
    let invalid = ticks_slots(&state)
        .take_awaited(&request_id)
        .expect("the live page is awaited");
    assert_eq!(invalid.key, CHART_TICK_BARS_LIVE_KEY);
    assert!(abandon_chart_tick_read(
        &state,
        &events,
        CHART_TICK_BARS_LIVE_KEY
    ));

    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let (asked_again, asked_from_ms, asked_to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (asked_from_ms, asked_to_ms),
        (from_ms, to_ms),
        "the tail asks the lost window again"
    );

    answer_live_page(&state, &events, &asked_again, &live_feed(quote_time_ms));

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        2,
        "the window asks again, so the live bars still arrive"
    );
    assert_eq!(published[1]["phase"], "live");
}

#[test]
fn a_quote_before_the_opening_drew_asks_no_live_read() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    show(&state, &events).expect("a live chart symbol");
    let newest_window = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(newest_window.request.key, CHART_TICK_BARS_KEY);
    let _page = ticks_slots(&state).take_awaited(&newest_window.request_id);

    assert!(accept_quote(
        &events,
        &state,
        SESSION,
        quote_at(SYMBOL, NOW_MS + QUOTE_MOVE_MS)
    )
    .is_some());

    assert_no_tick_request(&state);
    assert!(
        recorded.named(CHART_TICK_BARS_EVENT).is_empty(),
        "a chart with no bars follows nothing"
    );
}

#[test]
fn a_quote_of_another_symbol_asks_no_live_read() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    assert!(
        accept_quote(
            &events,
            &state,
            SESSION,
            quote_at("OTHER", NOW_MS + QUOTE_MOVE_MS)
        )
        .is_none(),
        "the chart only follows its own symbol's quotes"
    );

    assert_no_tick_request(&state);
    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        1,
        "the opening keeps its draw"
    );
}

#[test]
fn a_quote_while_another_interval_loads_reads_the_ticks_of_the_interval_the_chart_draws() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    // The picked interval's opening is still on its way: the chart draws the bars of the one before.
    show_interval(&state, &events, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    take_walk_page(&state);
    assert!(
        holds_outgoing_read(&state),
        "the interval the chart draws is still the one it showed"
    );

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());

    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (from_ms, to_ms),
        (NOW_MS + 1, quote_time_ms + 1),
        "the read whose bars are on screen reads on from the ticks its opening took"
    );
    answer_live_page(&state, &events, &request_id, &live_feed(quote_time_ms));

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        2,
        "the interval the chart draws keeps its opening and adds the quote's live draw"
    );
    let live = &published[1];
    assert_eq!(live["symbol"], SYMBOL);
    assert_eq!(live["interval"], INTERVAL);
    assert_eq!(live["phase"], "live");
}

#[test]
fn once_the_loaded_interval_draws_a_late_answer_of_the_interval_before_it_publishes_nothing() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    // The first quote asks the read on screen for the ticks after its opening, and its answer is still
    // on its way when the header picks another interval.
    let stale_quote_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, stale_quote_ms)).is_some());
    let (stale_request, stale_from_ms, stale_to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (stale_from_ms, stale_to_ms),
        (NOW_MS + 1, stale_quote_ms + 1)
    );

    show_interval(&state, &events, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    // The ticks route holds one page awaited at a time, so the loaded read's opening waits behind the
    // live page still on the wire: that page has to leave the wire before the opening can be claimed.
    // Its answer is delivered below, once the interval before it has been replaced.
    let stale_page = ticks_slots(&state)
        .take_awaited(&stale_request)
        .expect("the stale live page is awaited");
    assert_eq!(stale_page.key, CHART_TICK_BARS_LIVE_KEY);
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);

    let loaded = recorded.named(CHART_TICK_BARS_EVENT);
    let loaded_opening = loaded.last().expect("the loaded read drew its opening");
    assert_eq!(loaded_opening["interval"], NEXT_INTERVAL);
    assert_eq!(loaded_opening["phase"], "opening");
    assert!(
        !holds_outgoing_read(&state),
        "the interval before it is dropped once its own opening lands"
    );

    // The next quote reads on from the interval the chart draws now, not from the one it replaced.
    let quote_ms = stale_quote_ms + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_ms)).is_some());
    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (from_ms, to_ms),
        (NOW_MS + 1, quote_ms + 1),
        "the read the chart draws asks for the ticks after its own opening"
    );
    answer_live_page(&state, &events, &request_id, &live_feed(quote_ms));

    let drawn = recorded.named(CHART_TICK_BARS_EVENT);
    let live = drawn.last().expect("the quote drew its bars");
    assert_eq!(live["interval"], NEXT_INTERVAL);
    assert_eq!(live["phase"], "live");

    let before_late_answer = drawn.len();
    let late = page(
        stale_page.page.from_ms,
        stale_page.page.to_ms,
        true,
        &ticks_in(
            &live_feed(stale_quote_ms),
            stale_page.page.from_ms,
            stale_page.page.to_ms,
        ),
    );
    assert!(
        accept_chart_tick_page(&state, &events, CHART_TICK_BARS_LIVE_KEY, &late),
        "the live key stays reserved to the chart's own read"
    );
    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        before_late_answer,
        "the window the replaced read asked for matches nothing in the read the chart draws"
    );
}

#[test]
fn showing_another_symbol_keeps_no_outgoing_read() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    show_switched_symbol(&state, &events, SWITCHED_SYMBOL).expect("a live chart symbol");
    assert!(
        !holds_outgoing_read(&state),
        "the bars of the symbol before it were dropped with it"
    );
    take_walk_page(&state);

    assert!(
        accept_quote(
            &events,
            &state,
            SESSION,
            quote_at(SWITCHED_SYMBOL, NOW_MS + QUOTE_MOVE_MS)
        )
        .is_some(),
        "the chart follows the symbols it switched to"
    );
    assert_no_tick_request(&state);
}

/// The `timeMs` of every bar of the chart-tick-bars opening this state published.
fn opening_bar_times(recorded: &RecordedEvents) -> Vec<i64> {
    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let bars = published[0]["bars"]
        .as_array()
        .expect("the bars are a list");
    bars.iter()
        .map(|bar| bar["timeMs"].as_i64().expect("a bar names its time"))
        .collect()
}

#[test]
fn a_drawn_tick_chart_publishes_its_bars_footprints_when_the_footprint_is_on() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show(&state, &events).expect("a live chart symbol");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);

    let times = opening_bar_times(&recorded);
    assert_eq!(times.len(), PANE_BARS);
    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(windows.len(), 1, "the opening window publishes once");
    let window = &windows[0];
    assert_eq!(window["symbol"], SYMBOL);
    assert_eq!(window["timeframe"], INTERVAL);
    assert_eq!(window["ticksPerRow"], FOOTPRINT_TICKS_PER_ROW);
    assert_eq!(window["incompleteBefore"], serde_json::Value::Null);
    assert!(window["incomplete"]
        .as_array()
        .expect("the incomplete bars are a list")
        .is_empty());
    let bars = window["bars"].as_array().expect("the bars are a list");
    assert_eq!(
        bars.len(),
        CLOSED_PANE_BARS,
        "every bar but the forming one"
    );
    for (bar, open_ms) in bars.iter().zip(times.iter()) {
        assert_eq!(bar["openMs"].as_i64(), Some(*open_ms));
        assert_eq!(
            bar["buyTrades"].as_u64().expect("buy trades")
                + bar["sellTrades"].as_u64().expect("sell trades"),
            u64::from(TICKS_PER_BAR),
            "every tick of the bar is one of its trades"
        );
    }
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(forming.len(), 1, "the forming bar publishes once");
    assert_eq!(forming[0]["symbol"], SYMBOL);
    assert_eq!(forming[0]["timeframe"], INTERVAL);
    assert_eq!(
        forming[0]["bar"]["openMs"].as_i64(),
        times.last().copied(),
        "the newest bar of the pane still forms"
    );
}

#[test]
fn a_drawn_tick_chart_publishes_no_footprints_while_the_footprint_is_off() {
    let (state, recorded) = drawn_tick_chart(&ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS));

    assert!(
        recorded.named(CHART_FOOTPRINT_EVENT).is_empty(),
        "nothing is published while the footprint is off"
    );
    assert!(
        recorded.named(CHART_FOOTPRINT_FORMING_EVENT).is_empty(),
        "no forming bar is published while the footprint is off"
    );
    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        1,
        "the bars themselves still draw"
    );
    assert!(state.chart_tick_read.lock().unwrap().is_some());
}

#[test]
fn turning_the_footprint_on_publishes_the_footprints_of_the_drawn_tick_chart() {
    let (state, recorded) = drawn_tick_chart(&ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS));
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let times = opening_bar_times(&recorded);

    footprint_on(&state, &events);

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(
        windows.len(),
        1,
        "turning it on publishes the drawn bars at once"
    );
    assert_eq!(windows[0]["symbol"], SYMBOL);
    assert_eq!(windows[0]["timeframe"], INTERVAL);
    assert_eq!(windows[0]["ticksPerRow"], FOOTPRINT_TICKS_PER_ROW);
    let bars = windows[0]["bars"].as_array().expect("the bars are a list");
    assert_eq!(bars.len(), CLOSED_PANE_BARS);
    for (bar, open_ms) in bars.iter().zip(times.iter()) {
        assert_eq!(bar["openMs"].as_i64(), Some(*open_ms));
    }
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(forming.len(), 1);
    assert_eq!(
        forming[0]["bar"]["openMs"].as_i64(),
        times.last().copied(),
        "the newest drawn bar still forms"
    );
}

#[test]
fn a_live_draw_after_the_opening_publishes_the_window_with_its_new_bars() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state, &events).expect("a live chart symbol");
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
        "the chart's own quote is accepted"
    );
    let (request_id, _, _) = claim_live_tail_page(&state);
    let live = live_feed(quote_time_ms);
    answer_live_page(&state, &events, &request_id, &live);

    let tick_bars = recorded.named(CHART_TICK_BARS_EVENT);
    let live_draw = tick_bars.last().expect("the quote drew its bars");
    assert_eq!(live_draw["phase"], "live");
    let live_bars = live_draw["bars"].as_array().expect("the bars are a list");
    let live_newest_ms = live_bars.last().expect("the live draw holds bars")["timeMs"]
        .as_i64()
        .expect("a bar names its time");

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(
        windows.len(),
        2,
        "the opening and the live draw each publish"
    );
    let second = &windows[1];
    assert_eq!(second["symbol"], SYMBOL);
    assert_eq!(second["timeframe"], INTERVAL);
    let bars = second["bars"].as_array().expect("the bars are a list");
    assert_eq!(
        bars.len(),
        LIVE_CLOSED_BARS,
        "the pane's forming bar and all but the live page's newest close"
    );
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(forming.len(), 2);
    assert_eq!(
        forming[1]["bar"]["openMs"].as_i64(),
        Some(live_newest_ms),
        "the live draw's last bar still forms"
    );
}

#[test]
fn stopping_the_chart_drops_the_read_it_draws_and_the_one_it_kept() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    show_interval(&state, &events, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    take_walk_page(&state);
    assert!(holds_outgoing_read(&state));

    stop_chart_tick_bars_inner(&state).expect("the session holds the chart's reads");

    assert!(
        state.chart_tick_read.lock().unwrap().is_none(),
        "the read the chart draws and the one it kept are both gone"
    );
    assert!(accept_quote(
        &events,
        &state,
        SESSION,
        quote_at(SYMBOL, NOW_MS + QUOTE_MOVE_MS)
    )
    .is_some());
    assert_no_tick_request(&state);
}
