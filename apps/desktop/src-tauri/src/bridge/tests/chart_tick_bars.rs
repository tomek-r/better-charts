//! The chart's tick bars: the host reads the ticks of a tick-built interval itself, under its own
//! reserved key, and publishes only the bars they build, so the frontend never takes the raw ticks.
use super::common::{broker_symbol, RecordedEvents};
use super::*;
use std::time::Instant;
use trading_core::protocol::MarketTick;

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
    show_chart_tick_bars_inner(
        state,
        events,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        NOW_MS,
    )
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
    assert_eq!(bars.len(), 500, "500 bars of ten ticks");
    assert_eq!(bars[0]["open"], "100", "a price stays a decimal string");
    assert_eq!(bars[0]["tickVolume"], TICKS_PER_BAR);
    assert!(
        bars[499]["timeMs"].as_i64().expect("a bar names its time")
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
