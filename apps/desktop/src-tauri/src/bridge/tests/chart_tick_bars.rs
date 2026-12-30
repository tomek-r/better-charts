//! The chart's tick bars: the host reads the ticks of a tick-built interval itself, under its own
//! reserved key, and publishes only the bars they build, so the frontend never takes the raw ticks.
use super::common::{broker_symbol, RecordedEvents};
use super::*;
use crate::chart_footprint::events::{
    CHART_FOOTPRINT_CLOSED_EVENT, CHART_FOOTPRINT_EVENT, CHART_FOOTPRINT_FORMING_EVENT,
};
use crate::chart_footprint::{self, ChartFootprintRequest, ChartFootprintRowSize};
use crate::chart_tick_read::{CHART_READ_PAGE_TICKS, MAX_PANE_BARS, MILLISECONDS_PER_SECOND};
use rust_decimal::Decimal;
use std::collections::BTreeMap;
use std::time::Instant;
use trading_core::footprint::{
    footprint_trade, FootprintTick, TradeRule, TradeWeighting, TICK_FLAG_LAST,
};
use trading_core::protocol::{MarketTick, PriceBasis, TickStream};
use trading_core::quote_sessions::QuoteSchedule;
use trading_core::tick_bars::{priced_ticks, whole_tick_bars, TickBar, TickGrouping};
use trading_core::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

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

/// The timeframe of the MT5 window a chart can load beside a tick-built series.
const MT5_TIMEFRAME: &str = "M1";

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
        synchronized: true,
        ticks: ticks.to_vec(),
    }
}

/// The ten-tick grouping the chart's `10T` interval asks for.
fn grouping_ticks(count: u32) -> ChartTickGroupingInput {
    ChartTickGroupingInput::Ticks { count }
}

/// Shows the chart's `10T` interval, reading back from the newest instant the bridge knows.
fn show(state: &BridgeState) -> Result<(), String> {
    show_interval(state, INTERVAL, TICKS_PER_BAR)
}

/// Shows `interval` of the chart symbol, its bars grouping `ticks_per_bar` ticks, built from the
/// price the symbol's mirror names.
fn show_interval(state: &BridgeState, interval: &str, ticks_per_bar: u32) -> Result<(), String> {
    show_interval_with_basis(state, interval, ticks_per_bar, None)
}

/// Shows `interval` of the chart symbol, its bars grouping `ticks_per_bar` ticks, built from
/// `price_basis` when the chart chose one and else from the price the symbol's mirror names. The
/// chart asks for no pane of its own, so the read opens a pane's worth of bars.
fn show_interval_with_basis(
    state: &BridgeState,
    interval: &str,
    ticks_per_bar: u32,
    price_basis: Option<PriceBasis>,
) -> Result<(), String> {
    show_chart_tick_bars_inner(
        state,
        SYMBOL.into(),
        interval.into(),
        grouping_ticks(ticks_per_bar),
        price_basis,
        None,
        NOW_MS,
    )
}

/// Shows the tick read of `symbol`, as picking that symbol in the header does: the chart's market
/// follows it first.
fn show_switched_symbol(state: &BridgeState, symbol: &str) -> Result<(), String> {
    *state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(symbol.into()),
        ..MarketSnapshot::default()
    };
    show_chart_tick_bars_inner(
        state,
        symbol.into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        None,
        None,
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
            .take_only_awaited(&claimed.request_id)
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
        .take_only_awaited(request_id)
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

/// Maximum pages a test answers while draining a read's queued requests, so a mutated loop fails
/// instead of spinning forever.
const MAX_REMAINING_PAGES: usize = 64;

/// Answers every page the chart's tick read queues after the one in flight.
fn answer_remaining_pages(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    feed: &[MarketTick],
) {
    let mut answered = 0usize;
    while let Some(claimed) = claim_next_tick_request(state, &state.next_request_id, Instant::now())
    {
        assert!(
            answered < MAX_REMAINING_PAGES,
            "remaining tick pages drained within {MAX_REMAINING_PAGES} requests"
        );
        answer_awaited_page(state, events, &claimed.request_id, feed);
        answered += 1;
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

/// Turns the chart footprint on with the automatic row over `atr_length` bars, publishing the
/// footprints of the chart tick read's drawn bars with the row it resolves.
fn automatic_footprint_on(state: &BridgeState, events: &Arc<dyn BridgeEvents>, atr_length: u32) {
    chart_footprint::apply(
        state,
        events,
        Some(ChartFootprintRequest {
            row_size: ChartFootprintRowSize::Auto { atr_length },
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
    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, feed);
    answer_remaining_pages(&state, &events, feed);
    (state, recorded)
}

/// One MT5 window's bar of the chart symbol opening at `time_ms`, quoting a hundred on both sides.
fn mt5_candle(time_ms: i64) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: "100".into(),
        high: "100".into(),
        low: "100".into(),
        close: "100".into(),
        tick_volume: 1,
        spread: 0,
        real_volume: 0,
    }
}

/// The MT5 window stored for the chart symbol beside a tick-built series: two bars a minute apart,
/// the newest at the instant the tick read opens at, so a quote of it asks for the forming bar.
fn mt5_window() -> MarketSnapshot {
    MarketSnapshot {
        symbol: Some(SYMBOL.into()),
        timeframe: Some(MT5_TIMEFRAME.into()),
        complete: true,
        candles: vec![mt5_candle(NOW_MS - MINUTE_MS), mt5_candle(NOW_MS)],
    }
}

/// Answers every page of the MT5 window's footprint read out of `window`: one tick at the open of
/// each bar a page covers, so the feed holds the window's bars whole.
fn answer_mt5_window_read(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    window: &[MarketCandle],
) {
    while let Some(claimed) = claim_next_tick_request(state, &state.next_request_id, Instant::now())
    {
        assert_eq!(claimed.request.key, CHART_FOOTPRINT_KEY);
        let request = ticks_slots(state)
            .take_only_awaited(&claimed.request_id)
            .expect("the claimed page is awaited");
        let ticks: Vec<MarketTick> = window
            .iter()
            .filter(|bar| (request.page.from_ms..request.page.to_ms).contains(&bar.time_ms))
            .map(|bar| tick(bar.time_ms))
            .collect();
        let answered = page(request.page.from_ms, request.page.to_ms, true, &ticks);
        assert!(accept_footprint_page(
            state,
            events,
            CHART_FOOTPRINT_KEY,
            &answered
        ));
    }
}

/// The bars the MT5 footprint feed of the chart `state` handles holds whole.
fn mt5_complete_bars(state: &BridgeState) -> usize {
    state.footprint_feed.lock().unwrap().complete_bar_count()
}

/// An observer of the active chart's ticks, which needs them.
struct NeedingTicksObserver;

impl FootprintObserver for NeedingTicksObserver {
    fn needs_ticks(&self) -> bool {
        true
    }

    fn ticks_changed(&self, _ticks: &BTreeMap<i64, Vec<FootprintTick>>) {}
}

/// A bridge whose chart has drawn its tick pane beside the MT5 window with the footprint on: the
/// window's feed filled whole before the tick chart drew, and the events the chart published.
fn footprint_tick_chart_beside_mt5_window() -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    let window = mt5_window();
    let window_events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    publish_market(&window_events, &state, SESSION, window.clone());
    answer_mt5_window_read(&state, &window_events, &window.candles);
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);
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

/// How far past a live window's start a stream that does not cover the window whole begins its
/// coverage.
const LATE_STREAM_START_MS: i64 = 500;

/// Hands the stream the frame the EA pushes for the chart symbol over `[from_ms, to_ms)`, carrying the
/// ticks of `feed` inside that span, oldest first.
fn stream_ticks(state: &BridgeState, from_ms: i64, to_ms: i64, feed: &[MarketTick]) {
    let frame = TickStream {
        symbol: SYMBOL.into(),
        from_ms,
        to_ms,
        tick_size: "0.1".into(),
        ticks: ticks_in(feed, from_ms, to_ms),
    };
    state.live_ticks.lock().unwrap().extend(&frame);
}

/// Asserts that the bars a live draw publishes end with the bars `expected` names, every field the
/// chart shows of them compared: the newest ticks rebuild the newest bars.
fn assert_live_bars(event: &serde_json::Value, expected: &[TickBar]) {
    let bars = event["bars"].as_array().expect("the bars are a list");
    let changed = &bars[bars.len().saturating_sub(expected.len())..];
    assert_eq!(
        changed.len(),
        expected.len(),
        "the live draw carries the bars these ticks build"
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
        .take_only_awaited(request_id)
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

/// The whole `TICKS_PER_BAR`-tick bars `ticks` build, oldest first, read as the chart's bid-built
/// symbol reads them: one whole trade per tick, whatever tick volume the tick reports.
fn tick_bars_of(ticks: &[MarketTick]) -> Vec<TickBar> {
    let rule = TradeRule {
        weighting: TradeWeighting::TradeCount,
        basis: PriceBasis::Bid,
    };
    whole_tick_bars(
        &priced_ticks(ticks, rule.basis, |tick| footprint_trade(tick, rule)),
        TickGrouping::Ticks(TICKS_PER_BAR),
        &QuoteSchedule::default(),
    )
}

#[test]
fn the_chart_s_tick_read_refuses_a_disconnected_bridge_another_symbol_and_no_bars() {
    let disconnected = BridgeState::with_symbol_cache_path(None);
    assert_eq!(
        show(&disconnected).err().as_deref(),
        Some("bridge is not connected")
    );

    let (state, _recorded) = tick_chart_state();
    let other_symbol = show_chart_tick_bars_inner(
        &state,
        "OTHER".into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        None,
        None,
        NOW_MS,
    );
    assert_eq!(
        other_symbol.err().as_deref(),
        Some("symbol is not the chart's symbol")
    );

    let no_ticks_per_bar = show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_ticks(0),
        None,
        None,
        NOW_MS,
    );
    assert_eq!(
        no_ticks_per_bar.err().as_deref(),
        Some("invalid tick chart interval")
    );

    let no_instant = show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_ticks(TICKS_PER_BAR),
        None,
        None,
        0,
    );
    assert_eq!(
        no_instant.err().as_deref(),
        Some("invalid tick chart instant")
    );
}

/// The panes of bars a chart cannot show: none at all, and one past the widest a pane holds.
fn unshowable_panes() -> [u32; 2] {
    [
        0,
        u32::try_from(MAX_PANE_BARS).expect("a pane's bars a u32 counts") + 1,
    ]
}

#[test]
fn a_chart_of_no_pane_of_bars_or_one_past_the_widest_is_refused() {
    let (state, _recorded) = tick_chart_state();

    for pane_bars in unshowable_panes() {
        let refused = show_chart_tick_bars_inner(
            &state,
            SYMBOL.into(),
            INTERVAL.into(),
            grouping_ticks(TICKS_PER_BAR),
            None,
            Some(pane_bars),
            NOW_MS,
        );

        assert_eq!(
            refused.err().as_deref(),
            Some("invalid tick chart pane bars"),
            "a pane of {pane_bars} bars"
        );
        assert_no_tick_request(&state);
    }
}

#[test]
fn a_scroll_of_no_older_bars_is_refused() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    let refused = request_older_chart_tick_bars_inner(&state, &events, Some(0));

    assert_eq!(
        refused.err().as_deref(),
        Some("invalid tick chart older bars")
    );
    assert_no_tick_request(&state);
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

/// Mirrors the chart symbol with the tick size its footprint's rows are measured in, and `chart_mode`
/// naming the price MT5 builds its bars from.
fn remember_chart_symbol(state: &BridgeState, chart_mode: Option<u32>) {
    let mut symbol = broker_symbol(SYMBOL);
    symbol.tick_size = SYMBOL_TICK_SIZE.into();
    symbol.chart_mode = chart_mode;
    state.remember_symbols([symbol]);
}

/// Remembers the tick size of the chart symbol, so the host can measure a range bar on it.
fn remember_tick_size(state: &BridgeState) {
    remember_chart_symbol(state, None);
}

#[test]
fn a_range_chart_is_refused_while_its_symbol_has_no_tick_size() {
    let (state, _recorded) = tick_chart_state();

    let refused = show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_range(RANGE_TICKS),
        None,
        None,
        NOW_MS,
    );

    assert_eq!(refused.err().as_deref(), Some("range tick size unknown"));
}

#[test]
fn a_range_chart_of_a_symbol_with_a_tick_size_queues_its_newest_minute() {
    let (state, _recorded) = tick_chart_state();
    remember_tick_size(&state);

    show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_range(RANGE_TICKS),
        None,
        None,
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
    let (state, _recorded) = tick_chart_state();
    remember_tick_size(&state);

    for count in [0, TOO_WIDE_RANGE_TICKS] {
        let refused = show_chart_tick_bars_inner(
            &state,
            SYMBOL.into(),
            INTERVAL.into(),
            grouping_range(count),
            None,
            None,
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

    show(&state).expect("a live chart symbol");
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
    show(&state).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    let request = ticks_slots(&state)
        .take_only_awaited(&queued.request_id)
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
    show(&state).expect("a live chart symbol");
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
    show(&state).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    let request = ticks_slots(&state)
        .take_only_awaited(&queued.request_id)
        .expect("the claimed page is awaited");

    // Another chart symbol or session makes the read stale.
    drop_chart_tick_read(&state);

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
    let (state, _recorded) = tick_chart_state();
    state.transfer_limits.lock().unwrap().max_frame_bytes = 1024 * 1024;

    show(&state).expect("the read starts");

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(
        queued.request.page.max_ticks, 6_547,
        "a mebibyte frame carries this many raw ticks at the wire's widest tick"
    );
}

/// A frame that carries more raw ticks than one page of a chart read asks for.
const WIDE_FRAME_BYTES: u32 = 8 * 1024 * 1024;

#[test]
fn the_chart_s_tick_read_asks_no_more_ticks_than_it_reads_quickly() {
    let (state, _recorded) = tick_chart_state();
    state.transfer_limits.lock().unwrap().max_frame_bytes = WIDE_FRAME_BYTES;

    show(&state).expect("the read starts");

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(
        queued.request.page.max_ticks, CHART_READ_PAGE_TICKS,
        "a page of a chart read asks no more ticks than MT5 reads quickly"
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
        (NOW_MS, quote_time_ms + 1),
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
    assert_live_bars(event, &tick_bars_of(&ticks_in(&live, from_ms, to_ms)));
    let newest_live = event["bars"]
        .as_array()
        .expect("the bars are a list")
        .last()
        .expect("the live draw names its bars");
    assert!(
        newest_live["timeMs"].as_i64() > opening_newest["timeMs"].as_i64(),
        "the live bars follow the newest bar the opening drew"
    );
}

#[test]
fn a_quote_while_a_live_page_is_in_flight_asks_nothing_and_its_answer_reads_up_to_the_later_quote()
{
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let first_quote_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, first_quote_ms)).is_some());
    let (request_id, _, _) = claim_live_tail_page(&state);

    let second_quote_ms = first_quote_ms + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, second_quote_ms)).is_some());
    assert_no_tick_request(&state);

    answer_live_page(&state, &events, &request_id, &live_feed(first_quote_ms));

    let (_, asked_from_ms, asked_to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (asked_from_ms, asked_to_ms),
        (first_quote_ms, second_quote_ms + 1),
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
    let _failed = ticks_slots(&state).take_only_awaited(&request_id);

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
    let mut invalid = page(from_ms, to_ms, true, &[]);
    invalid.request_id = request_id;
    invalid.symbol = SWITCHED_SYMBOL.into();
    assert!(matches!(
        ticks_snapshot(&state, &events, &invalid),
        Some(InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, _))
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
    show(&state).expect("a live chart symbol");
    let newest_window = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(newest_window.request.key, CHART_TICK_BARS_KEY);
    let _page = ticks_slots(&state).take_only_awaited(&newest_window.request_id);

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
    show_interval(&state, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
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
        (NOW_MS, quote_time_ms + 1),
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
    assert_eq!((stale_from_ms, stale_to_ms), (NOW_MS, stale_quote_ms + 1));

    show_interval(&state, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    // The ticks route holds one page awaited at a time, so the loaded read's opening waits behind the
    // live page still on the wire: that page has to leave the wire before the opening can be claimed.
    // Its answer is delivered below, once the interval before it has been replaced.
    let stale_page = ticks_slots(&state)
        .take_only_awaited(&stale_request)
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
        (NOW_MS, quote_ms + 1),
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

    show_switched_symbol(&state, SWITCHED_SYMBOL).expect("a live chart symbol");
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
    bar_times(
        published[0]["bars"]
            .as_array()
            .expect("the bars are a list"),
    )
}

#[test]
fn a_drawn_tick_chart_publishes_its_bars_footprints_when_the_footprint_is_on() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show(&state).expect("a live chart symbol");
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
fn the_tick_opening_draw_drops_the_mt5_feed_and_a_quote_reads_no_mt5_footprint() {
    let (state, recorded) = footprint_tick_chart_beside_mt5_window();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    assert_eq!(
        mt5_complete_bars(&state),
        0,
        "the tick opening draw dropped the MT5 window's feed"
    );

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
        "the chart's own quote is accepted"
    );
    let (request_id, _, _) = claim_live_tail_page(&state);
    answer_live_page(&state, &events, &request_id, &live_feed(quote_time_ms));
    assert_no_tick_request(&state);

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(
        windows.len(),
        1,
        "the tick opening published its window once"
    );
    assert_eq!(windows[0]["symbol"], SYMBOL);
    assert_eq!(windows[0]["timeframe"], INTERVAL);
    assert_eq!(
        recorded.named(CHART_FOOTPRINT_CLOSED_EVENT).len(),
        1,
        "the live draw published the bars it closed"
    );
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(
        forming.len(),
        2,
        "the opening and the live draw each published the forming bar"
    );
    assert_eq!(forming[1]["timeframe"], INTERVAL);
}

#[test]
fn turning_the_footprint_on_while_a_tick_chart_is_drawn_reads_no_mt5_window() {
    let (state, recorded) = drawn_tick_chart(&ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS));
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    publish_market(&events, &state, SESSION, mt5_window());

    footprint_on(&state, &events);

    assert_no_tick_request(&state);
    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    let window = windows
        .last()
        .expect("turning the footprint on publishes the drawn tick bars' window");
    assert_eq!(window["symbol"], SYMBOL);
    assert_eq!(window["timeframe"], INTERVAL);
}

#[test]
fn the_mt5_footprint_read_goes_out_before_the_tick_opening_draws() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    show(&state).expect("a live chart symbol");
    publish_market(&events, &state, SESSION, mt5_window());
    take_walk_page(&state);

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the window's footprint read goes out while the tick chart draws no bars");
    assert_eq!(queued.request.key, CHART_FOOTPRINT_KEY);
}

#[test]
fn stopping_a_drawn_tick_chart_with_the_footprint_on_reads_the_stored_window() {
    let (state, recorded) = drawn_tick_chart(&ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS));
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    publish_market(&events, &state, SESSION, mt5_window());

    stop_chart_tick_bars_inner(&state).expect("the session holds the chart's reads");

    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the stored window's read is queued again");
    assert_eq!(queued.request.key, CHART_FOOTPRINT_KEY);
}

#[test]
fn stopping_a_drawn_tick_chart_with_the_footprint_off_queues_nothing() {
    let (state, recorded) = drawn_tick_chart(&ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS));
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    publish_market(&events, &state, SESSION, mt5_window());

    stop_chart_tick_bars_inner(&state).expect("the session holds the chart's reads");

    assert_no_tick_request(&state);
}

#[test]
fn an_observer_keeps_the_mt5_window_read_going_and_stopping_starts_no_second_read() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let observer: Arc<dyn FootprintObserver> = Arc::new(NeedingTicksObserver);
    assert!(state.footprint_observer.set(observer).is_ok());
    footprint_on(&state, &events);
    let window = mt5_window();
    let window_events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    publish_market(&window_events, &state, SESSION, window.clone());
    answer_mt5_window_read(&state, &window_events, &window.candles);
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);
    assert!(
        mt5_complete_bars(&state) > 0,
        "the drawn tick series keeps the window's feed for the observer that needs its ticks"
    );

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let footprint_live = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the quote still asks for the forming bar's MT5 footprint");
    assert_eq!(footprint_live.request.key, CHART_FOOTPRINT_LIVE_KEY);
    ticks_slots(&state)
        .take_only_awaited(&footprint_live.request_id)
        .expect("the claimed page is awaited");
    let (tick_live, _, _) = claim_live_tail_page(&state);
    ticks_slots(&state)
        .take_only_awaited(&tick_live)
        .expect("the claimed live page is awaited");

    stop_chart_tick_bars_inner(&state).expect("the session holds the chart's reads");

    assert_no_tick_request(&state);
}

/// The `openMs` of every footprint bar in `bars`, oldest first.
fn footprint_open_times(bars: &[serde_json::Value]) -> Vec<i64> {
    bars.iter()
        .map(|bar| {
            bar["openMs"]
                .as_i64()
                .expect("a footprint bar names its open time")
        })
        .collect()
}

/// The `timeMs` of every bar of a chart tick draw in `bars`, oldest first.
fn bar_times(bars: &[serde_json::Value]) -> Vec<i64> {
    bars.iter()
        .map(|bar| bar["timeMs"].as_i64().expect("a bar names its time"))
        .collect()
}

/// A live chart whose footprint is on, its opening's pane drawn and the quote's live page answered:
/// the opening published its window and the live draw published the bars it closed.
fn footprint_chart_after_the_opening_quote() -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
        "the chart's own quote is accepted"
    );
    let (request_id, _, _) = claim_live_tail_page(&state);
    answer_live_page(&state, &events, &request_id, &live_feed(quote_time_ms));
    (state, recorded)
}

#[test]
fn a_live_draw_after_the_opening_publishes_only_the_bars_it_closed() {
    let (_state, recorded) = footprint_chart_after_the_opening_quote();

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(windows.len(), 1, "the opening publishes its window once");
    let window = &windows[0];
    assert_eq!(window["symbol"], SYMBOL);
    assert_eq!(window["timeframe"], INTERVAL);
    let window_bars = window["bars"].as_array().expect("the bars are a list");
    assert_eq!(
        window_bars.len(),
        CLOSED_PANE_BARS,
        "every bar of the pane but the forming one"
    );
    let window_times = footprint_open_times(window_bars);

    let closed_events = recorded.named(CHART_FOOTPRINT_CLOSED_EVENT);
    assert_eq!(
        closed_events.len(),
        1,
        "the live draw publishes only the bars it closed"
    );
    let closed = &closed_events[0];
    assert_eq!(closed["symbol"], SYMBOL);
    assert_eq!(closed["timeframe"], INTERVAL);
    assert_eq!(
        closed["ticksPerRow"], window["ticksPerRow"],
        "the chart merges the closed bars into the window it holds"
    );
    let closed_bars = closed["bars"].as_array().expect("the bars are a list");
    let closed_times = footprint_open_times(closed_bars);

    let tick_bars = recorded.named(CHART_TICK_BARS_EVENT);
    let live_draw = tick_bars.last().expect("the quote drew its bars");
    assert_eq!(live_draw["phase"], "live");
    let live_times = bar_times(live_draw["bars"].as_array().expect("the bars are a list"));
    let (forming_open_ms, finished_live_times) =
        live_times.split_last().expect("the live draw holds bars");
    assert_eq!(
        closed_times.as_slice(),
        finished_live_times,
        "the closed event names exactly the bars the live draw finished"
    );

    let mut held_times = window_times;
    held_times.extend(closed_times);
    assert_eq!(
        held_times.len(),
        LIVE_CLOSED_BARS,
        "the pane's closed bars and the live page's close one window"
    );
    assert!(
        held_times.windows(2).all(|pair| pair[0] < pair[1]),
        "the window's open times followed by the closed event's are distinct and ascending"
    );

    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(
        forming.len(),
        2,
        "the opening and the live draw each publish one"
    );
    assert_eq!(
        forming[1]["bar"]["openMs"].as_i64(),
        Some(*forming_open_ms),
        "the live draw's last bar still forms"
    );
}

#[test]
fn the_window_and_the_closed_events_together_equal_the_window_a_later_enable_publishes() {
    let (state, recorded) = footprint_chart_after_the_opening_quote();
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    let published_windows = recorded.named(CHART_FOOTPRINT_EVENT);
    let opening_window = published_windows
        .first()
        .expect("the opening published its window");
    let opening_bars = opening_window["bars"]
        .as_array()
        .expect("the bars are a list");
    let closed_events = recorded.named(CHART_FOOTPRINT_CLOSED_EVENT);
    let closed_event = closed_events
        .first()
        .expect("the live draw published the bars it closed");
    let closed_bars = closed_event["bars"]
        .as_array()
        .expect("the bars are a list");

    footprint_on(&state, &events);

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    let whole_window = windows
        .last()
        .expect("turning the footprint on publishes the whole window");
    let whole_bars = whole_window["bars"]
        .as_array()
        .expect("the bars are a list");
    let merged: Vec<serde_json::Value> = opening_bars
        .iter()
        .chain(closed_bars.iter())
        .cloned()
        .collect();
    assert_eq!(
        whole_bars, &merged,
        "nothing the chart merged differs from the whole set the host publishes"
    );
}

#[test]
fn stopping_the_chart_drops_the_read_it_draws_and_the_one_it_kept() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    show_interval(&state, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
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

/// One tick of the chart symbol at `time_ms`, quoting `price` on both sides: bid, ask and last all
/// agree on it, so the bars a feed of these builds move with nothing but that price.
fn priced_tick(time_ms: i64, price: &str) -> MarketTick {
    MarketTick {
        bid: price.into(),
        ask: price.into(),
        last: price.into(),
        ..tick(time_ms)
    }
}

/// The price the zigzag feed's rungs start from.
const ZIGZAG_BASE: i64 = 100;
/// The price one rung of the zigzag moves: the symbol's tick size, so each rung is a new tick.
const ZIGZAG_STEP: &str = "0.1";
/// The rungs one climb and the fall after it take.
const ZIGZAG_PERIOD: i64 = 40;
/// The rungs of one climb: the feed rises this many steps, then falls the same many back.
const ZIGZAG_CLIMB_RUNGS: i64 = ZIGZAG_PERIOD / 2;

/// The live rounds a drawn chart takes, and the ticks the feed of each of them carries.
const LIVE_ROUNDS: i64 = 2;
const LIVE_ROUND_TICKS: i64 = 25;

/// The seconds one bar of the seconds chart groups.
const SECONDS_PER_BAR: u32 = 5;

/// A feed of chart ticks: `count` ticks one `spacing_ms` apart, the newest at `newest_ms`.
type TickFeedFn = fn(i64, i64, i64) -> Vec<MarketTick>;

/// `count` ticks of the chart symbol one `spacing_ms` apart, the newest at `newest_ms`, their price
/// walking a triangle wave of `ZIGZAG_CLIMB_RUNGS` rungs up and as many down, one tick size per
/// rung: two whole units up and down, so a range bar of ten ticks closes often.
fn zigzag_feed(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    let step = ZIGZAG_STEP
        .parse::<Decimal>()
        .expect("the zigzag step is a decimal");
    let base = Decimal::from(ZIGZAG_BASE);
    (0..count)
        .map(|index| {
            let rung = index.rem_euclid(ZIGZAG_PERIOD);
            let climbed = if rung <= ZIGZAG_CLIMB_RUNGS {
                rung
            } else {
                ZIGZAG_PERIOD - rung
            };
            let price = base + step * Decimal::from(climbed);
            priced_tick(newest_ms - index * spacing_ms, &format!("{:.1}", price))
        })
        .collect()
}

/// The zigzag feed ending [`ZIGZAG_CLIMB_RUNGS`] rungs up its climb instead of at the start of its
/// wave: the same series, at the same tick times, ending at another point of the wave.
fn zigzag_feed_up_the_climb(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    let skipped = usize::try_from(ZIGZAG_CLIMB_RUNGS).expect("the skipped rungs fit a usize");
    zigzag_feed(
        newest_ms + ZIGZAG_CLIMB_RUNGS * spacing_ms,
        spacing_ms,
        count + ZIGZAG_CLIMB_RUNGS,
    )
    .into_iter()
    .skip(skipped)
    .collect()
}

/// Asserts that the forming bar the chart's newest draw reports is that draw's newest bar, and that
/// its footprint counts exactly the ticks that bar holds.
fn assert_forming_matches_newest_bar(recorded: &RecordedEvents, context: &str) {
    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let drawn = published.last().unwrap_or_else(|| {
        panic!("{context}: the chart published no draw to compare the forming bar with")
    });
    let bars = drawn["bars"].as_array().expect("the bars are a list");
    let newest = bars
        .last()
        .unwrap_or_else(|| panic!("{context}: the newest draw holds no bars"));

    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    let published_forming = forming
        .last()
        .unwrap_or_else(|| panic!("{context}: the chart published no forming bar"));
    let bar = &published_forming["bar"];
    assert!(
        !bar.is_null(),
        "{context}: the newest bar of the draw still forms"
    );
    assert_eq!(
        bar["openMs"].as_i64(),
        newest["timeMs"].as_i64(),
        "{context}: the forming bar is the newest bar of the newest draw"
    );
    let trades = bar["buyTrades"].as_u64().expect("buy trades")
        + bar["sellTrades"].as_u64().expect("sell trades");
    assert_eq!(
        Some(trades),
        newest["tickVolume"].as_u64(),
        "{context}: the forming footprint counts only the ticks of its own bar"
    );
}

/// A bridge drawing `interval` of the chart symbol out of a zigzag feed, its footprint on, its
/// opening and `LIVE_ROUNDS` live reads all answered, each of them checked against the forming bar.
fn drawn_live_chart(
    interval: &str,
    grouping: ChartTickGroupingInput,
) -> (BridgeState, Arc<RecordedEvents>) {
    drawn_live_chart_of(interval, grouping, zigzag_feed)
}

/// A bridge drawing `interval` of the chart symbol out of the ticks `feed` reports, its footprint on,
/// its opening and `LIVE_ROUNDS` live reads all answered, each of them checked against the forming
/// bar.
fn drawn_live_chart_of(
    interval: &str,
    grouping: ChartTickGroupingInput,
    feed: TickFeedFn,
) -> (BridgeState, Arc<RecordedEvents>) {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    remember_tick_size(&state);
    show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        interval.into(),
        grouping,
        None,
        None,
        NOW_MS,
    )
    .expect("the host draws the chart's interval");

    let opening = feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    answer_first_page(&state, &events, &opening);
    answer_remaining_pages(&state, &events, &opening);
    assert_forming_matches_newest_bar(&recorded, "opening");

    for round in 1..=LIVE_ROUNDS {
        let quote_time_ms = NOW_MS + round * QUOTE_MOVE_MS;
        assert!(
            accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
            "the chart's own quote is accepted in round {round}"
        );
        let (request_id, _, _) = claim_live_tail_page(&state);
        let live = feed(quote_time_ms, LIVE_TICK_SPACING_MS, LIVE_ROUND_TICKS);
        answer_live_page(&state, &events, &request_id, &live);
        assert_forming_matches_newest_bar(&recorded, &format!("live round {round}"));
    }

    (state, recorded)
}

#[test]
fn a_range_chart_s_forming_footprint_counts_only_its_own_ticks() {
    let (_state, recorded) = drawn_live_chart("10R", grouping_range(RANGE_TICKS));

    assert_eq!(
        recorded
            .named(CHART_TICK_BARS_EVENT)
            .last()
            .expect("the range chart drew its bars")["phase"],
        "live",
        "the range chart kept drawing through its live rounds"
    );
}

#[test]
fn a_range_chart_keeps_no_footprints_until_its_footprint_turns_on() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    remember_tick_size(&state);
    let feed = zigzag_feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    show_chart_tick_bars_inner(
        &state,
        SYMBOL.into(),
        INTERVAL.into(),
        grouping_range(RANGE_TICKS),
        None,
        None,
        NOW_MS,
    )
    .expect("the host draws the chart's interval");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);

    assert!(
        recorded.named(CHART_FOOTPRINT_EVENT).is_empty()
            && recorded.named(CHART_FOOTPRINT_FORMING_EVENT).is_empty(),
        "no footprint is published while the footprint is off"
    );
    assert!(
        state
            .chart_tick_read
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|reads| reads.current.footprints.is_empty()),
        "a range chart keeps no trade per tick while its footprint is off"
    );

    footprint_on(&state, &events);

    let drawn = recorded.named(CHART_TICK_BARS_EVENT);
    let bars = drawn.last().expect("the range chart drew its bars")["bars"]
        .as_array()
        .expect("the bars are a list")
        .clone();
    assert!(bars.len() > 1, "the range feed closed bars inside the pane");
    let (newest, closed) = bars.split_last().expect("the draw holds bars");

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert_eq!(
        windows.len(),
        1,
        "turning the footprint on publishes the closed window"
    );
    let window_bars = windows[0]["bars"].as_array().expect("the bars are a list");
    assert_eq!(
        window_bars.len(),
        closed.len(),
        "every closed bar of the draw publishes a footprint"
    );
    for (footprint, bar) in window_bars.iter().zip(closed) {
        assert_eq!(footprint["openMs"].as_i64(), bar["timeMs"].as_i64());
        assert_eq!(
            footprint_bar_trades(footprint),
            bar["tickVolume"]
                .as_u64()
                .expect("a bar names its tick volume"),
            "the rebuilt footprint counts every tick of its bar"
        );
    }
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert_eq!(
        forming.len(),
        1,
        "the forming bar publishes with the window"
    );
    assert_eq!(
        forming[0]["bar"]["openMs"].as_i64(),
        newest["timeMs"].as_i64(),
        "the newest drawn bar still forms"
    );
    assert_eq!(
        footprint_bar_trades(&forming[0]["bar"]),
        newest["tickVolume"]
            .as_u64()
            .expect("a bar names its tick volume"),
        "the forming footprint counts every tick of its bar"
    );
}

/// The range a range chart whose automatic row is checked spans, wide enough that a fifth of it is
/// more than the one-tick minimum, and the ATR length its automatic row asks for, which the range
/// span makes irrelevant.
const AUTOMATIC_RANGE_TICKS: u32 = 40;
const AUTOMATIC_ROW_ATR_LENGTH: u32 = 14;

#[test]
fn a_range_chart_publishes_the_same_automatic_row_whatever_point_its_feed_ends_at() {
    let feeds: [TickFeedFn; 2] = [zigzag_feed, zigzag_feed_up_the_climb];
    let mut rows = Vec::new();
    for feed in feeds {
        let (state, recorded) =
            drawn_live_chart_of("40R", grouping_range(AUTOMATIC_RANGE_TICKS), feed);
        let events: Arc<dyn BridgeEvents> = recorded.clone();
        automatic_footprint_on(&state, &events, AUTOMATIC_ROW_ATR_LENGTH);

        let windows = recorded.named(CHART_FOOTPRINT_EVENT);
        let window = windows
            .last()
            .expect("the automatic row published a window");
        rows.push(
            window["ticksPerRow"]
                .as_u64()
                .expect("a window names its ticks per row"),
        );
    }

    assert_eq!(
        rows,
        [8, 8],
        "a fifth of the 40-tick range, whatever point of the series the feed ends at"
    );
}

#[test]
fn a_seconds_chart_s_forming_footprint_counts_only_its_own_ticks() {
    let (_state, recorded) = drawn_live_chart(
        "5S",
        ChartTickGroupingInput::Seconds {
            count: SECONDS_PER_BAR,
        },
    );

    assert_eq!(
        recorded
            .named(CHART_TICK_BARS_EVENT)
            .last()
            .expect("the seconds chart drew its bars")["phase"],
        "live",
        "the seconds chart kept drawing through its live rounds"
    );
}

#[test]
fn a_tick_chart_s_forming_footprint_counts_only_its_own_ticks() {
    let (_state, recorded) = drawn_live_chart("10T", grouping_ticks(TICKS_PER_BAR));

    assert_eq!(
        recorded
            .named(CHART_TICK_BARS_EVENT)
            .last()
            .expect("the tick chart drew its bars")["phase"],
        "live",
        "the tick chart kept drawing through its live rounds"
    );
}

/// The tick volume a broker's ticks report when they carry a count of quotes and no real volume.
const TICK_VOLUME: u64 = 54;

/// The zigzag feed as a broker that reports a tick volume but no real one sends it: every tick counts
/// [`TICK_VOLUME`] ticks of volume, moved the bid, and carries no real volume.
fn tick_volume_feed(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    zigzag_feed(newest_ms, spacing_ms, count)
        .into_iter()
        .map(|tick| MarketTick {
            volume: TICK_VOLUME,
            volume_real: "0".into(),
            flags: TICK_FLAG_BID,
            ..tick
        })
        .collect()
}

/// The quote of a feed whose last is its own bid/ask mid rounded up to the price's digits: its mid of
/// 100.15 sits half a point under its last of 100.2, so the quote names no side of its own.
const ROUNDED_MID_QUOTE: (&str, &str, &str) = ("100.0", "100.3", "100.2");
/// The quote the price steps down to, whose mid of 100.05 sits half a point under its last of 100.1.
const STEPPED_ROUNDED_MID_QUOTE: (&str, &str, &str) = ("99.9", "100.2", "100.1");

/// One tick of the chart symbol at `time_ms` quoting `bid`, `ask` and `last` as such a feed sends them,
/// flagged as a move of the bid.
fn rounded_mid_tick(time_ms: i64, (bid, ask, last): (&str, &str, &str)) -> MarketTick {
    MarketTick {
        bid: bid.into(),
        ask: ask.into(),
        last: last.into(),
        flags: TICK_FLAG_BID,
        ..tick(time_ms)
    }
}

/// `count` ticks one `spacing_ms` apart, the newest at `newest_ms`, every one of them at the unchanged
/// [`ROUNDED_MID_QUOTE`]: a price that never moves.
fn rounded_mid_feed(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    (0..count)
        .map(|index| rounded_mid_tick(newest_ms - index * spacing_ms, ROUNDED_MID_QUOTE))
        .collect()
}

/// The same feed alternating the two quotes, so the price steps down every other tick and the tick
/// rule reads a sell wherever it does.
fn stepped_rounded_mid_feed(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    (0..count)
        .map(|index| {
            let quote = if index.rem_euclid(2) == 0 {
                ROUNDED_MID_QUOTE
            } else {
                STEPPED_ROUNDED_MID_QUOTE
            };
            rounded_mid_tick(newest_ms - index * spacing_ms, quote)
        })
        .collect()
}

/// The decimal string the footprint bar reports under `field`.
fn decimal_field(bar: &serde_json::Value, field: &str) -> Decimal {
    bar[field]
        .as_str()
        .unwrap_or_else(|| panic!("the bar reports its {field} as a decimal string"))
        .parse()
        .unwrap_or_else(|_| panic!("the bar's {field} is a decimal"))
}

#[test]
fn a_tick_chart_counts_one_trade_per_tick_when_its_ticks_carry_a_tick_volume() {
    // The market window holds no candle, and the ticks report a tick volume of their own: the chart
    // counts whole trades, so a bar of ten ticks counts ten trades of no volume each and not ten times
    // their 54 — its row volumes are those trade counts, and it reads as tick volume.
    let (_state, recorded) =
        drawn_live_chart_of("10T", grouping_ticks(TICKS_PER_BAR), tick_volume_feed);

    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    let bar = &forming.last().expect("the chart published a forming bar")["bar"];
    let trades = bar["buyTrades"].as_u64().expect("buy trades")
        + bar["sellTrades"].as_u64().expect("sell trades");
    let volume = decimal_field(bar, "buyVolume") + decimal_field(bar, "sellVolume");
    let drawn = recorded.named(CHART_TICK_BARS_EVENT);
    let newest_tick_volume = drawn.last().expect("the chart drew its bars")["bars"]
        .as_array()
        .expect("the bars are a list")
        .last()
        .expect("the draw holds bars")["tickVolume"]
        .as_u64()
        .expect("a bar names its tick volume");

    assert_eq!(
        volume,
        Decimal::from(trades),
        "a counted bar's row volumes are the trades it counted, not the {TICK_VOLUME} ticks report"
    );
    assert_eq!(
        volume,
        Decimal::from(newest_tick_volume),
        "the forming footprint weighs exactly the ticks of its own bar"
    );
    assert_eq!(
        bar["volume"], "ticks",
        "a bar of counted trades reads as tick volume, not as the real volume its ticks report"
    );
}

#[test]
fn a_rounded_mid_last_takes_no_buy_side() {
    // Every last here sits half a point above its own bid/ask mid, which names no side: the tick rule
    // decides instead, so a bar at one unchanged price keeps the buy side its first trade took.
    let (_state, one_price) =
        drawn_live_chart_of("10T", grouping_ticks(TICKS_PER_BAR), rounded_mid_feed);
    let forming = one_price.named(CHART_FOOTPRINT_FORMING_EVENT);
    let bar = &forming.last().expect("the chart published a forming bar")["bar"];
    assert_eq!(
        bar["sellTrades"].as_u64().expect("sell trades"),
        0,
        "a price that never moves keeps the buy side its first trade took"
    );
    assert!(
        bar["buyTrades"].as_u64().expect("buy trades") > 0,
        "every trade of the forming bar took that side"
    );

    let (_state, stepped) = drawn_live_chart_of(
        "10T",
        grouping_ticks(TICKS_PER_BAR),
        stepped_rounded_mid_feed,
    );
    let forming = stepped.named(CHART_FOOTPRINT_FORMING_EVENT);
    let bar = &forming.last().expect("the chart published a forming bar")["bar"];
    assert!(
        bar["sellTrades"].as_u64().expect("sell trades") > 0,
        "a mid that steps down inside a bar counts sells once the quote rule names no side"
    );
}

/// The `chart_mode` MT5 reports for a symbol whose bars it builds from the last price.
const CHART_MODE_LAST: u32 = 1;
/// The flags of the quote record a last-built feed opens each price update with: its bid and its ask
/// moved, while its last price still carries the update before it.
const PRICE_UPDATE_QUOTE_FLAGS: u32 = TICK_FLAG_BID | TICK_FLAG_ASK;

/// Mirrors the chart symbol as a broker whose MT5 bars are built from the last price.
fn remember_last_built_symbol(state: &BridgeState) {
    remember_chart_symbol(state, Some(CHART_MODE_LAST));
}

/// The two records a last-built feed sends at one millisecond for the price update that traded at
/// `last`: the quote record, whose last is still `previous_last`, then the record that reports the new
/// last price. Neither carries a volume.
fn price_update_records(time_ms: i64, previous_last: &str, last: &str) -> [MarketTick; 2] {
    [
        MarketTick {
            last: previous_last.into(),
            volume: 0,
            volume_real: "0".into(),
            flags: PRICE_UPDATE_QUOTE_FLAGS,
            ..tick(time_ms)
        },
        MarketTick {
            last: last.into(),
            volume: 0,
            volume_real: "0".into(),
            flags: TICK_FLAG_LAST,
            ..tick(time_ms)
        },
    ]
}

/// `count` price updates of the chart symbol, newest first, `spacing_ms` apart and the newest at
/// `newest_ms`: the last price climbs one tick size per update, so the newest bar closes on the newest
/// last record.
fn last_price_feed(newest_ms: i64, spacing_ms: i64, count: i64) -> Vec<MarketTick> {
    let step = ZIGZAG_STEP.parse::<Decimal>().expect("a decimal step");
    let base = Decimal::from(ZIGZAG_BASE);
    (0..count)
        .flat_map(|age| {
            let last = base + step * Decimal::from(count - 1 - age);
            price_update_records(
                newest_ms - age * spacing_ms,
                &(last - step).to_string(),
                &last.to_string(),
            )
        })
        .collect()
}

/// Asserts that every bar of the chart's opening draw groups `TICKS_PER_BAR` of the records the read's
/// basis counts and that the newest of them closes on `newest_price`: the price of the newest record the
/// read's basis counts. `context` names the symbol and basis the bars were read on.
fn assert_ten_record_bars(recorded: &RecordedEvents, newest_price: &str, context: &str) {
    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let bars = published[0]["bars"]
        .as_array()
        .expect("the bars are a list");
    for bar in bars {
        assert_eq!(
            bar["tickVolume"].as_u64(),
            Some(u64::from(TICKS_PER_BAR)),
            "{context}: a bar groups the ten records of its ten updates that the read counts"
        );
    }
    let newest = bars.last().expect("the opening drew its bars");
    assert_eq!(
        newest["close"].as_str(),
        Some(newest_price),
        "{context}: the newest bar closes on the price of the newest record the read counts"
    );
}

#[test]
fn a_last_built_symbol_draws_its_tick_bars_from_its_last_records() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    remember_last_built_symbol(&state);
    let feed = last_price_feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);

    assert_ten_record_bars(&recorded, &feed[1].last, "a last-built symbol");
    assert_forming_matches_newest_bar(&recorded, "a last-built symbol");
}

#[test]
fn a_chart_s_last_price_choice_builds_bars_from_last_records_of_a_bid_built_symbol() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    // The mirror names no chart mode, so it builds the symbol's bars from the bid: only the chart's
    // own choice of the last price counts the feed's last records.
    remember_tick_size(&state);
    let feed = last_price_feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show_interval_with_basis(&state, INTERVAL, TICKS_PER_BAR, Some(PriceBasis::Last))
        .expect("a live chart symbol");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);

    assert_ten_record_bars(
        &recorded,
        &feed[1].last,
        "a bid-built symbol whose chart chose the last price",
    );
    assert_forming_matches_newest_bar(&recorded, "a chart's last price choice");
}

#[test]
fn a_chart_s_bid_choice_builds_bars_from_the_bid_of_a_last_built_symbol() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    remember_last_built_symbol(&state);
    let feed = last_price_feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);

    show_interval_with_basis(&state, INTERVAL, TICKS_PER_BAR, Some(PriceBasis::Bid))
        .expect("a live chart symbol");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);

    // The bid basis counts the quote record of each price update and skips the last record that carries
    // the unchanged bid, so each bar groups ten whole updates and closes on a quote record's bid.
    assert_ten_record_bars(
        &recorded,
        &feed[0].bid,
        "a last-built symbol whose chart chose the bid",
    );
    assert_forming_matches_newest_bar(&recorded, "a chart's bid choice");
}

#[test]
fn the_basis_a_read_started_with_outlives_a_change_of_the_mirror() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let drawing = recorded.named(CHART_TICK_BARS_EVENT).len();

    // The mirror learns MT5 builds this symbol's bars from the last price while the read is drawn: the
    // read keeps the bid it started with.
    remember_last_built_symbol(&state);

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let (request_id, _, _) = claim_live_tail_page(&state);
    let live = last_price_feed(quote_time_ms, LIVE_TICK_SPACING_MS, LIVE_TICKS);
    answer_live_page(&state, &events, &request_id, &live);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        drawing + 1,
        "the quote adds one draw to the opening's"
    );
    let live_draw = published.last().expect("the quote drew its bars");
    assert_eq!(live_draw["phase"], "live");
    let bars = live_draw["bars"].as_array().expect("the bars are a list");
    assert!(
        !bars.is_empty(),
        "the quote records of the live page's updates draw bars on the held bid basis"
    );
    for bar in bars {
        assert_eq!(
            bar["tickVolume"].as_u64(),
            Some(u64::from(TICKS_PER_BAR)),
            "a live bar groups the ten records the held bid basis counts"
        );
        assert_eq!(
            bar["close"].as_str(),
            Some(live[0].bid.as_str()),
            "the held bid basis prices every live bar, though the mirror now names the last price"
        );
    }
}

#[test]
fn a_scroll_s_walk_page_goes_out_although_the_live_tail_asks_again_after_every_answer() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    request_older_chart_tick_bars_inner(&state, &events, None)
        .expect("the scroll queues its walk page");

    let first_quote_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, first_quote_ms)).is_some(),
        "the chart's own quote is accepted and queues the live tail while the walk page waits"
    );
    // The live tail asks for the ticks after the opening and goes before the walk page queued
    // earlier: the forming bar of the chart is the bar the trader is watching.
    let (request_id, _, _) = claim_live_tail_page(&state);
    answer_live_page(&state, &events, &request_id, &live_feed(first_quote_ms));

    let second_quote_ms = first_quote_ms + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &state, SESSION, quote_at(SYMBOL, second_quote_ms)).is_some(),
        "the next quote is accepted and asks the live tail again while the walk page still waits"
    );
    // The live tail answered last, so the walk page goes before a second live page in a row: a tail
    // that re-queues after every answer starves no history page.
    take_walk_page(&state);
    // The live tail follows the walk page it let go before it.
    claim_live_tail_page(&state);
}

#[test]
fn the_streamed_ticks_answer_the_live_page_a_quote_queued() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());

    let live = live_feed(quote_time_ms);
    stream_ticks(&state, NOW_MS, quote_time_ms + 1, &live);
    answer_streamed_reads(&state, &events, SESSION);

    assert_no_tick_request(&state);
    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        2,
        "the opening keeps its one draw and the stream answers the quote's live page"
    );
    let event = &published[1];
    assert_eq!(event["symbol"], SYMBOL);
    assert_eq!(event["interval"], INTERVAL);
    assert_eq!(event["phase"], "live");
    assert_live_bars(
        event,
        &tick_bars_of(&ticks_in(&live, NOW_MS + 1, quote_time_ms + 1)),
    );
}

#[test]
fn the_streamed_ticks_answer_the_live_page_while_a_walk_page_awaits_its_answer() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    request_older_chart_tick_bars_inner(&state, &events, None)
        .expect("the scroll queues its walk page");
    let walk = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the walk page goes out");
    assert_eq!(walk.request.key, CHART_TICK_BARS_KEY);
    assert!(ticks_slots(&state).is_awaited());

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());
    let live = live_feed(quote_time_ms);
    stream_ticks(&state, NOW_MS, quote_time_ms + 1, &live);
    answer_streamed_reads(&state, &events, SESSION);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        2,
        "the live page is answered although the walk page still awaits the EA"
    );
    assert_eq!(published[1]["phase"], "live");
    assert_live_bars(
        &published[1],
        &tick_bars_of(&ticks_in(&live, NOW_MS + 1, quote_time_ms + 1)),
    );
}

#[test]
fn a_live_window_the_stream_covers_only_past_its_start_goes_to_the_ea() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());

    let live = live_feed(quote_time_ms);
    stream_ticks(
        &state,
        NOW_MS + LATE_STREAM_START_MS,
        quote_time_ms + 1,
        &live,
    );
    answer_streamed_reads(&state, &events, SESSION);

    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        1,
        "the stream answers no window it does not cover from its start"
    );
    let (_, from_ms, to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (from_ms, to_ms),
        (NOW_MS, quote_time_ms + 1),
        "the uncovered live window is the EA's to answer"
    );
}

#[test]
fn without_the_tick_stream_capability_the_live_page_is_the_ea_s_to_answer() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some());

    answer_streamed_reads(&state, &events, SESSION);

    let (request_id, from_ms, to_ms) = claim_live_tail_page(&state);
    assert_eq!(
        (from_ms, to_ms),
        (NOW_MS, quote_time_ms + 1),
        "a peer that streams no tick leaves the live window to the EA"
    );
    answer_live_page(&state, &events, &request_id, &live_feed(quote_time_ms));
    assert_eq!(
        recorded.named(CHART_TICK_BARS_EVENT).len(),
        2,
        "the EA's answer draws the live bars"
    );
}

/// The trades the footprint bar `bar` counts: every tick of the bar is one of them.
fn footprint_bar_trades(bar: &serde_json::Value) -> u64 {
    bar["buyTrades"].as_u64().expect("buy trades")
        + bar["sellTrades"].as_u64().expect("sell trades")
}

/// The forming bar the chart's newest footprint forming event carries.
fn newest_forming_bar(recorded: &RecordedEvents) -> serde_json::Value {
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    let event = forming.last().expect("the chart published a forming bar");
    event["bar"].clone()
}

#[test]
fn a_stream_frame_repeating_a_millisecond_counts_the_ticks_of_that_millisecond_once() {
    let opening = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    // A millisecond two of the live ticks share, and a tick one spacing after it.
    let shared_ms = NOW_MS + 2 * TICK_SPACING_MS;
    let later_ms = shared_ms + TICK_SPACING_MS;
    let shared = tick(shared_ms);
    let later = tick(later_ms);
    let (state, recorded) = drawn_tick_chart(&opening);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    *state.tick_stream.lock().unwrap() = true;

    // The first frame starts at the newest tick the opening folded in and carries it along with one
    // of the two ticks of the shared millisecond.
    let first_frame: Vec<MarketTick> = std::iter::once(shared.clone())
        .chain(opening.iter().cloned())
        .collect();
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, shared_ms)).is_some());
    stream_ticks(&state, NOW_MS, shared_ms + 1, &first_frame);
    answer_streamed_reads(&state, &events, SESSION);

    // The second frame starts at the shared millisecond and repeats it whole, adding a later tick.
    let second_frame = vec![later.clone(), shared.clone(), shared.clone()];
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, later_ms)).is_some());
    stream_ticks(&state, shared_ms, later_ms + 1, &second_frame);
    answer_streamed_reads(&state, &events, SESSION);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published.len(),
        3,
        "the opening keeps its one draw and the stream answers both live pages"
    );

    assert_eq!(
        footprint_bar_trades(&newest_forming_bar(&recorded)),
        u64::try_from(second_frame.len()).expect("the second frame's tick count"),
        "each tick of the live forming bar is counted once"
    );
}

/// The second chart the background tests open beside the default one.
const SECOND_CHART: &str = "second-chart";

/// The id of the default chart, which the background tests keep active until they switch.
const FIRST_CHART: &str = "main";

/// Shows both charts of the background tests, making `active` the active one.
fn show_both_charts(state: &BridgeState, active: &str) {
    let _ = show_charts_inner(
        state,
        vec![FIRST_CHART.into(), SECOND_CHART.into()],
        active.into(),
    )
    .expect("showing two charts should succeed");
}

/// Opens the background chart `SECOND_CHART` showing SYMBOL beside the chart `state` handles, that
/// chart still active, and returns the handle of the background chart.
fn background_chart(state: &BridgeState) -> BridgeState {
    show_both_charts(state, FIRST_CHART);
    let chart = state
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart is open");
    chart.market.lock().unwrap().symbol = Some(SYMBOL.into());
    chart
}

/// Opens the background chart `SECOND_CHART` showing SYMBOL with its `NEXT_INTERVAL` tick bars drawn
/// out of a feed a whole pane of those bars fills.
fn drawn_background_chart(state: &BridgeState, events: &Arc<dyn BridgeEvents>) -> BridgeState {
    let chart = background_chart(state);
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, background_pane_ticks());
    show_interval(&chart, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    answer_first_page(&chart, events, &feed);
    answer_remaining_pages(&chart, events, &feed);
    chart
}

/// The ticks a pane of the background chart's `NEXT_INTERVAL` bars holds: `PANE_BARS` bars of
/// `NEXT_TICKS_PER_BAR` ticks each.
fn background_pane_ticks() -> i64 {
    let bars = i64::try_from(PANE_BARS).expect("a pane's bars fit an i64");
    bars * i64::from(NEXT_TICKS_PER_BAR)
}

/// The default chart drawing its pane out of `feed`, and the background chart `SECOND_CHART` drawing
/// its own pane beside it.
fn drawn_chart_pair(feed: &[MarketTick]) -> (BridgeState, Arc<RecordedEvents>, BridgeState) {
    let (state, recorded) = drawn_tick_chart(feed);
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let second = drawn_background_chart(&state, &events);
    (state, recorded, second)
}

/// Whether `chart` holds a tick bars read.
fn holds_read(chart: &BridgeState) -> bool {
    chart.chart_tick_read.lock().unwrap().is_some()
}

#[test]
fn a_background_chart_draws_its_own_tick_bars() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded, second) = drawn_chart_pair(&feed);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let first = published.first().expect("the active chart drew its pane");
    assert_eq!(first["chartId"], FIRST_CHART);
    assert_eq!(first["interval"], INTERVAL);
    let last = published
        .last()
        .expect("the background chart drew its pane");
    assert_eq!(last["chartId"], SECOND_CHART);
    assert_eq!(last["interval"], NEXT_INTERVAL);
    assert!(holds_read(&state), "the active chart keeps its read");
    assert!(holds_read(&second), "the background chart keeps its read");
}

#[test]
fn a_switch_keeps_both_reads_and_each_live_tail_follows_its_own_chart() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded, second) = drawn_chart_pair(&feed);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    show_both_charts(&state, SECOND_CHART);

    assert!(holds_read(&state), "the background chart keeps its read");
    assert!(holds_read(&second), "the active chart keeps its read");

    let quote_time_ms = NOW_MS + QUOTE_MOVE_MS;
    assert!(
        accept_quote(&events, &second, SESSION, quote_at(SYMBOL, quote_time_ms)).is_some(),
        "the active chart's own quote is accepted"
    );
    let (request_id, _, _) = claim_live_tail_page(&state);
    assert!(
        ticks_slots(&second).is_awaited(),
        "the active chart awaits it"
    );
    assert!(
        !ticks_slots(&state).is_awaited(),
        "the background chart awaits nothing"
    );
    answer_live_page(&second, &events, &request_id, &live_feed(quote_time_ms));

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let live = published.last().expect("the live page drew its bars");
    assert_eq!(live["chartId"], SECOND_CHART);
    assert_eq!(live["phase"], "live");

    show_both_charts(&state, FIRST_CHART);
    let later_quote_ms = quote_time_ms + QUOTE_MOVE_MS;
    assert!(accept_quote(&events, &state, SESSION, quote_at(SYMBOL, later_quote_ms)).is_some());
    let (main_page, _, _) = claim_live_tail_page(&state);
    assert!(
        ticks_slots(&state).is_awaited(),
        "the active chart awaits it again"
    );
    assert!(
        !ticks_slots(&second).is_awaited(),
        "the background chart awaits nothing"
    );
    answer_live_page(&state, &events, &main_page, &live_feed(later_quote_ms));
    let drawn = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        drawn.last().expect("the live page drew its bars")["chartId"],
        FIRST_CHART
    );
}

#[test]
fn a_walk_page_answered_after_a_switch_still_draws_its_own_chart() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    background_chart(&state);
    show(&state).expect("a live chart symbol");
    let queued = claim_next_tick_request(&state, &state.next_request_id, Instant::now())
        .expect("the read queued its newest window");
    assert_eq!(queued.request.key, CHART_TICK_BARS_KEY);

    show_both_charts(&state, SECOND_CHART);

    answer_awaited_page(&state, &events, &queued.request_id, &feed);
    answer_remaining_pages(&state, &events, &feed);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    let opening = published.first().expect("the read drew its opening");
    assert_eq!(opening["chartId"], FIRST_CHART);
    assert_eq!(opening["phase"], "opening");
}

#[test]
fn stopping_one_chart_keeps_the_others_read() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, _, second) = drawn_chart_pair(&feed);

    stop_chart_tick_bars_inner(&second).expect("the session holds the chart's reads");

    assert!(
        !holds_read(&second),
        "the stopped chart drops the read it drew"
    );
    assert!(holds_read(&state), "the other chart keeps its read");
}

#[test]
fn a_symbol_change_drops_only_that_charts_read() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded, second) = drawn_chart_pair(&feed);
    let events: Arc<dyn BridgeEvents> = recorded.clone();

    publish_market(
        &events,
        &second,
        SESSION,
        MarketSnapshot {
            symbol: Some(SWITCHED_SYMBOL.into()),
            ..MarketSnapshot::default()
        },
    );

    assert!(
        !holds_read(&second),
        "the chart that changed symbol drops its read"
    );
    assert!(holds_read(&state), "the other chart keeps its read");
}

#[test]
fn a_background_charts_tick_bars_publish_their_own_footprint() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let background = background_chart(&state);
    footprint_on(&background, &events);
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, background_pane_ticks());

    show_interval(&background, NEXT_INTERVAL, NEXT_TICKS_PER_BAR).expect("a live chart symbol");
    answer_first_page(&background, &events, &feed);
    answer_remaining_pages(&background, &events, &feed);

    let windows = recorded.named(CHART_FOOTPRINT_EVENT);
    assert!(
        !windows.is_empty(),
        "the background chart publishes its footprint window"
    );
    for window in &windows {
        assert_eq!(window["chartId"], SECOND_CHART);
        assert_eq!(window["timeframe"], NEXT_INTERVAL);
    }
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    assert!(
        !forming.is_empty(),
        "the background chart publishes its forming footprint"
    );
    for event in &forming {
        assert_eq!(event["chartId"], SECOND_CHART);
        assert_eq!(event["timeframe"], NEXT_INTERVAL);
    }
}

#[test]
fn a_chart_with_its_footprint_off_publishes_none_beside_one_that_has_it() {
    let feed = ticks_back(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    footprint_on(&state, &events);
    show(&state).expect("a live chart symbol");
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);
    let windows = recorded.named(CHART_FOOTPRINT_EVENT).len();
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT).len();
    assert_eq!(
        windows, 1,
        "the active chart's opening publishes its window"
    );
    assert_eq!(
        forming, 1,
        "the active chart's opening publishes its forming bar"
    );

    drawn_background_chart(&state, &events);

    let published = recorded.named(CHART_TICK_BARS_EVENT);
    assert_eq!(
        published
            .last()
            .expect("the background chart drew its bars")["chartId"],
        SECOND_CHART,
        "the background chart draws its own bars"
    );
    assert_eq!(
        recorded.named(CHART_FOOTPRINT_EVENT).len(),
        windows,
        "a chart whose footprint is off publishes no footprint window"
    );
    assert_eq!(
        recorded.named(CHART_FOOTPRINT_FORMING_EVENT).len(),
        forming,
        "a chart whose footprint is off publishes no forming footprint"
    );
}

#[test]
fn a_seconds_chart_of_no_second_or_more_than_the_widest_is_refused() {
    let (state, _recorded) = tick_chart_state();
    for count in [0, u32::MAX] {
        assert!(show_chart_tick_bars_inner(
            &state,
            SYMBOL.into(),
            INTERVAL.into(),
            ChartTickGroupingInput::Seconds { count },
            None,
            None,
            NOW_MS,
        )
        .is_err());
    }
    assert_no_tick_request(&state);
}

#[cfg(not(windows))]
#[test]
fn the_tick_chart_commands_show_and_stop_the_chart_s_read() {
    use crate::bridge::chart_tick_bars::{
        request_older_chart_tick_bars, show_chart_tick_bars, stop_chart_tick_bars,
    };
    use tauri::Manager;
    let (state, _recorded) = tick_chart_state();
    let app = tauri::test::mock_app();
    app.manage(state.clone());
    tauri::async_runtime::block_on(async {
        show_chart_tick_bars(
            app.state(),
            None,
            SYMBOL.into(),
            INTERVAL.into(),
            grouping_ticks(TICKS_PER_BAR),
            None,
            None,
            NOW_MS,
        )
        .await
        .expect("the chart shows its ticks");
        assert!(state.chart_tick_read.lock().unwrap().is_some());
        let no_bars =
            request_older_chart_tick_bars(app.handle().clone(), app.state(), None, Some(0)).await;
        assert!(no_bars.is_err());
        stop_chart_tick_bars(app.state(), None)
            .await
            .expect("the chart stops its ticks");
        assert!(state.chart_tick_read.lock().unwrap().is_none());
    });
}

/// What the forming footprint of a tick chart weighs its trades by while the newest candle of the
/// chart's window reports `real_volume`.
fn forming_volume_kind(real_volume: u64) -> serde_json::Value {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    state.market.lock().unwrap().candles = vec![MarketCandle {
        time_ms: NOW_MS - MINUTE_MS,
        open: "100".into(),
        high: "100".into(),
        low: "100".into(),
        close: "100".into(),
        tick_volume: 1,
        spread: 0,
        real_volume,
    }];
    footprint_on(&state, &events);
    remember_tick_size(&state);
    show(&state).expect("a live chart symbol");
    let feed = zigzag_feed(NOW_MS, TICK_SPACING_MS, PANE_TICKS);
    answer_first_page(&state, &events, &feed);
    answer_remaining_pages(&state, &events, &feed);
    let forming = recorded.named(CHART_FOOTPRINT_FORMING_EVENT);
    forming.last().expect("a forming bar")["bar"]["volume"].clone()
}

#[test]
fn a_tick_chart_weighs_trades_by_real_volume_only_while_the_symbol_reports_some() {
    assert_eq!(forming_volume_kind(0), "ticks");
    assert_eq!(forming_volume_kind(2), "real");
}

#[test]
fn a_read_that_does_not_follow_the_feed_is_left_to_the_ea() {
    let (state, recorded) = tick_chart_state();
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    *state.tick_stream.lock().unwrap() = true;
    let from_ms = NOW_MS - MINUTE_MS;
    state.live_ticks.lock().unwrap().retain_from(Some(from_ms));
    stream_ticks(&state, from_ms, NOW_MS, &live_feed(NOW_MS - 1));
    let request = IndicatorTicksRequest::build(
        "indicator".into(),
        SYMBOL.into(),
        from_ms,
        NOW_MS,
        PAGE_BOUND,
        PAGE_BOUND,
    );
    let request = request.expect("a valid read");
    let streamed = state.live_ticks.lock().unwrap().answer(&request.page);
    assert!(streamed.is_some(), "the stream holds the whole window");
    ticks_slots(&state).queue(request);

    answer_streamed_reads(&state, &events, SESSION);

    let asked = claim_next_tick_request(&state, &state.next_request_id, Instant::now());
    assert_eq!(asked.expect("still queued").request.key, "indicator");
}
