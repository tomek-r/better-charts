//! Memory profile of five footprint range charts holding a full tick history.
//!
//! The profile builds one priced feed of [`HISTORY_TICKS`] history ticks plus [`LIVE_TICKS`] live
//! ticks, loads the whole history into [`CHARTS`] footprint range charts closing a bar every
//! [`RANGE_TICKS`] ticks, streams the live tail into every chart, recomputes every chart's window
//! event with [`NARROW_TICKS_PER_ROW`] ticks a row, and finally closes all but [`KEPT_CHARTS`] of
//! the charts. After each of the five phases it prints the elapsed time together with the resident
//! and the peak memory the charts hold above the feed, so a later change to the tick read or the
//! footprint bridge can be compared against these numbers. The history load is measured twice, one
//! chart first and then the rest, so what a single chart holds stands on its own. The last phase
//! shows what the closed charts leave resident, which includes the memory the allocator keeps for
//! reuse. The closed-bar events it prints are the ones the live tail booked on its own: the history
//! load's are dropped before the live phase starts.
//!
//! It is `#[ignore]`d, so a plain `cargo test` never runs it. Run it, built the way a user runs the
//! app, with
//!
//! ```text
//! cargo test --release -p better-charts --lib perf_report_tests::footprint_memory -- --ignored --nocapture
//! ```

use std::fs;
use std::time::{Duration, Instant};

use rust_decimal::Decimal;
use serde::Serialize;
use trading_core::footprint::FootprintSettings;
use trading_core::tick_bars::{PricedTick, RangeSize, TickGrouping};

use super::{
    price_decimal, priced, priced_in, print_row, quote_schedule, synthetic_ticks, tick_time_ms,
    FIRST_TIME_MS, OLDER_BARS_WANTED, PANE_BARS, SYMBOL,
};

use crate::chart_footprint::events::{
    ChartFootprintClosedEvent, ChartFootprintEvent, FootprintChart,
};
use crate::chart_footprint::tick_bars::TickBarFootprints;
use crate::chart_tick_read::{
    ChartTickRead, ReadStep, TickBarsDraw, TickWindow, CHART_READ_PAGE_TICKS,
};

/// The charts the profile keeps alive at the same time.
const CHARTS: usize = 5;
/// The charts the profile loads first, on their own, so what one chart holds stands apart.
const FIRST_CHART_COUNT: usize = 1;
/// The charts the profile keeps resident once the other charts close.
const KEPT_CHARTS: usize = 1;
/// Synthetic ticks the profile loads as history into every chart.
const HISTORY_TICKS: usize = 400_000;
/// Synthetic ticks the profile streams as the live tail into every chart.
const LIVE_TICKS: usize = 20_000;
/// Ticks the live tail is answered in per accepted live page.
const LIVE_PAGE_TICKS: usize = 200;
/// Raw ticks alive at once while the feed is built, so the memory they free stays too small to
/// hide what the charts hold.
const FEED_CHUNK_TICKS: usize = 1_000;
/// Live pages the live tail is answered in: `LIVE_TICKS` cut into `LIVE_PAGE_TICKS` pages.
const LIVE_PAGES: usize = LIVE_TICKS / LIVE_PAGE_TICKS;
/// Pages a history walk may answer before it is called runaway: a feed of `HISTORY_TICKS` ticks
/// fills far fewer, so the room covers truncated and empty windows both.
const MAX_WALK_PAGES: usize = 2_000;
/// Range, in ticks, the charts close a bar at: a range the synthetic sweep of 400 steps breaks
/// several times a leg, so the charts hold thousands of closed bars and close one every hundred
/// ticks or so.
const RANGE_TICKS: u32 = 100;
/// Footprint row width, in ticks, the charts load and stream with: a fifth of [`RANGE_TICKS`], the
/// automatic row of a range chart.
const TICKS_PER_ROW: u32 = 20;
/// Footprint row width, in ticks, the window events are recomputed with: half the loaded row.
const NARROW_TICKS_PER_ROW: u32 = 10;
/// Value-area share, in percent, the profiled chart's footprint rows hold.
const VALUE_AREA_PERCENT: i64 = 70;
/// Imbalance ratio, in percent, the profiled chart's footprint rows mark.
const IMBALANCE_PERCENT: i64 = 300;
/// The chart id the desktop bridge stamps on the profiled charts.
const CHART_ID: &str = "perf-range-footprint";
/// The timeframe the desktop bridge stamps on a range chart.
const RANGE_TIMEFRAME: &str = "range";
/// The millisecond a window ends past its last tick: tick windows are half-open.
const PAST_LAST_TICK_MS: i64 = 1;
/// The Linux status file reporting the resident and the peak memory size of this process.
const PROC_STATUS_PATH: &str = "/proc/self/status";
/// The status field holding the resident set size.
const RESIDENT_FIELD: &str = "VmRSS:";
/// The status field holding the peak resident set size.
const PEAK_FIELD: &str = "VmHWM:";
/// The Linux file whose [`PEAK_RESET_COMMAND`] resets the peak resident set size.
const PEAK_RESET_PATH: &str = "/proc/self/clear_refs";
/// Writing this to [`PEAK_RESET_PATH`] drops the peak back to the resident size.
const PEAK_RESET_COMMAND: &str = "5";
/// Bytes in a kibibyte, the unit the status file states memory in.
const BYTES_PER_KIB: usize = 1024;
/// The kibibytes in a mebibyte, the unit the report states memory in.
const KIB_PER_MIB: f64 = 1024.0;

/// The chart identity and the footprint settings the desktop bridge serialises its footprint events
/// for.
struct FootprintEventSource {
    chart: FootprintChart,
    settings: FootprintSettings,
}

impl FootprintEventSource {
    /// The bridge inputs for footprint rows `ticks_per_row` ticks wide.
    fn with_ticks_per_row(ticks_per_row: u32) -> Self {
        Self {
            chart: FootprintChart {
                chart_id: CHART_ID.to_owned(),
                symbol: SYMBOL.to_owned(),
                timeframe: RANGE_TIMEFRAME.to_owned(),
                mintick: tick_size(),
            },
            settings: FootprintSettings {
                ticks_per_row,
                va_percent: Decimal::new(VALUE_AREA_PERCENT, 0),
                imbalance_percent: Decimal::new(IMBALANCE_PERCENT, 0),
            },
        }
    }
}

/// The tick size of the synthetic feed: one step of its price scale.
fn tick_size() -> Decimal {
    price_decimal(1) - price_decimal(0)
}

/// The grouping the charts close bars with: a range of [`RANGE_TICKS`] of the feed's ticks.
fn range_grouping() -> TickGrouping {
    let range = RangeSize::new(RANGE_TICKS, tick_size())
        .expect("a positive range of the feed's tick size is a valid range size");
    TickGrouping::Range(range)
}

/// One footprint range chart: the tick read it draws from, the footprint bridge that keeps its
/// bars, the closed bars the bridge has published altogether, and what the closed-bar events the
/// bridge emitted weigh.
struct FootprintRangeChart {
    read: ChartTickRead,
    footprints: TickBarFootprints,
    closed_bars: usize,
    closed_bar_events: usize,
    closed_bar_event_bytes: usize,
}

impl FootprintRangeChart {
    /// A chart opened on the newest history tick, with the whole history walked into it.
    fn load_history(feed: &[PricedTick], events: &FootprintEventSource) -> Self {
        let (read, start_step) = ChartTickRead::start(
            range_grouping(),
            quote_schedule(),
            tick_time_ms(HISTORY_TICKS - 1),
            CHART_READ_PAGE_TICKS,
            PANE_BARS,
        );
        let mut chart = Self {
            read,
            footprints: TickBarFootprints::default(),
            closed_bars: 0,
            closed_bar_events: 0,
            closed_bar_event_bytes: 0,
        };
        chart.read.set_collect_trades(true);
        chart.walk_history(feed, start_step, events);
        chart
    }

    /// Accepts every page the read asks for, out of the feed, until the window it took reached the
    /// first tick or the read stopped asking for one, and then folds the draw the abandoned read
    /// carries.
    fn walk_history(
        &mut self,
        feed: &[PricedTick],
        start_step: ReadStep,
        events: &FootprintEventSource,
    ) {
        let mut pending = self.fold_step(start_step, events);
        let mut answered_pages = 0;
        while let Some(window) = self.next_history_window(pending, events) {
            pending = self.accept_history_page(feed, window, events);
            answered_pages += 1;
            assert!(
                answered_pages <= MAX_WALK_PAGES,
                "a walk of {HISTORY_TICKS} ticks answered more than {MAX_WALK_PAGES} pages"
            );
            if window.from_ms <= FIRST_TIME_MS {
                break;
            }
        }
        let abandon_step = self.read.abandon();
        self.fold_step(abandon_step, events);
    }

    /// The history window the walk has to answer next: the one the read asked for, or the one an
    /// older-bars request brings, once the read has drawn and asks for no page of its own.
    fn next_history_window(
        &mut self,
        pending: Option<TickWindow>,
        events: &FootprintEventSource,
    ) -> Option<TickWindow> {
        match pending {
            Some(window) => Some(window),
            None if self.read.has_drawn() => {
                let step = self
                    .read
                    .request_older(OLDER_BARS_WANTED, CHART_READ_PAGE_TICKS);
                self.fold_step(step, events)
            }
            None => None,
        }
    }

    /// Answers one history window with the feed ticks it asks for and folds the draw that comes
    /// back, reporting the window the read asks for next.
    fn accept_history_page(
        &mut self,
        feed: &[PricedTick],
        window: TickWindow,
        events: &FootprintEventSource,
    ) -> Option<TickWindow> {
        let page = priced_in(feed, window.from_ms, window.to_ms);
        let step = self.read.accept_page(
            window.from_ms,
            window.to_ms,
            true,
            page.len(),
            page,
            CHART_READ_PAGE_TICKS,
        );
        self.fold_step(step, events)
    }

    /// Folds the draw a read step carries and reports the window the read asks for next.
    fn fold_step(&mut self, step: ReadStep, events: &FootprintEventSource) -> Option<TickWindow> {
        self.fold_draw(step.draw, events);
        step.next
    }

    /// Feeds one draw through the footprint bridge the way the live desktop bridge does: the bars
    /// the draw closed publish either the closed-bars event the chart merges into the window it
    /// holds or, where it holds no window of the same basis, the whole window, and the forming
    /// event is serialised beside them.
    fn fold_draw(&mut self, draw: Option<TickBarsDraw>, events: &FootprintEventSource) {
        let Some(mut draw) = draw else {
            return;
        };
        let change = self.footprints.apply_draw(&mut draw);
        let published =
            self.footprints
                .closed_bars_events(&change, &events.chart, &events.settings);
        if let Some(window) = published.window.as_ref() {
            self.book_window(window);
        }
        if let Some(closed) = published.closed.as_ref() {
            self.book_closed_bars(closed);
        }
        let forming_event = self
            .footprints
            .forming_event(&events.chart, &events.settings);
        let _forming_json = serialise_event(&forming_event);
    }

    /// Serialises one window event the way the bridge sends it and books the closed bars it
    /// carries: the window is the whole closed set, so it sets the count the chart holds.
    fn book_window(&mut self, window: &ChartFootprintEvent) {
        let json = serialise_event(window);
        self.closed_bars = window.bars.len();
        self.book_closed_bar_event(json.len());
    }

    /// Serialises one closed-bars event the way the bridge sends it and books the bars it carries:
    /// the chart merges them into the window it already holds, so they add to the bars held.
    fn book_closed_bars(&mut self, closed: &ChartFootprintClosedEvent) {
        let json = serialise_event(closed);
        self.closed_bars += closed.bars.len();
        self.book_closed_bar_event(json.len());
    }

    /// Books one emitted closed-bar event: the event itself and the bytes it serialised to.
    fn book_closed_bar_event(&mut self, json_bytes: usize) {
        self.closed_bar_events += 1;
        self.closed_bar_event_bytes += json_bytes;
    }

    /// Recomputes the window event the bridge would emit for the rows the source carries.
    fn recount_window_event(&mut self, events: &FootprintEventSource) {
        let window_event = self
            .footprints
            .window_event(&events.chart, &events.settings);
        self.book_window(&window_event);
    }

    /// Drops the closed-bar events booked so far and the bytes they serialised to, keeping the
    /// closed bars the chart holds.
    fn reset_closed_bar_events(&mut self) {
        self.closed_bar_events = 0;
        self.closed_bar_event_bytes = 0;
    }

    /// Streams the live tail into the chart, one [`LIVE_PAGE_TICKS`] page at a time: every page
    /// asks the read which window it wants and answers it out of the feed.
    fn follow_live(&mut self, feed: &[PricedTick], events: &FootprintEventSource) {
        for page_index in 0..LIVE_PAGES {
            let page_end_ms = live_page_end_ms(page_index);
            let Some(window) = self.read.follow_quote(page_end_ms, CHART_READ_PAGE_TICKS) else {
                continue;
            };
            self.answer_live_window(feed, window, events);
        }
    }

    /// Answers one live window with the feed ticks it asks for and folds the draw that comes back.
    fn answer_live_window(
        &mut self,
        feed: &[PricedTick],
        window: TickWindow,
        events: &FootprintEventSource,
    ) {
        let page = priced_in(feed, window.from_ms, window.to_ms);
        let step = self.read.accept_live_page(
            window.from_ms,
            window.to_ms,
            true,
            page.last().map(|tick| tick.time_ms),
            page,
            CHART_READ_PAGE_TICKS,
        );
        self.fold_draw(step.draw, events);
    }
}

/// The instant the feed's answer to live page `page_index` ends on: past the last tick it carries.
fn live_page_end_ms(page_index: usize) -> i64 {
    let page_last_tick = HISTORY_TICKS + (page_index + 1) * LIVE_PAGE_TICKS - 1;
    tick_time_ms(page_last_tick) + PAST_LAST_TICK_MS
}

/// One footprint event as the JSON the desktop bridge sends it as.
fn serialise_event<E: Serialize>(event: &E) -> String {
    serde_json::to_string(event).expect("a footprint event serialises to JSON")
}

/// The value of one `/proc/self/status` `field`, in kibibytes.
fn status_kib(field: &str) -> usize {
    let status = fs::read_to_string(PROC_STATUS_PATH).expect("Linux exposes /proc/self/status");
    status
        .lines()
        .find_map(|line| line.strip_prefix(field))
        .expect("the kernel reports the read status field")
        .split_whitespace()
        .next()
        .expect("the status field carries a number")
        .parse()
        .expect("the status field number is a kibiByte count")
}

/// The resident set size of this test process, in kibibytes.
fn resident_kib() -> usize {
    status_kib(RESIDENT_FIELD)
}

/// The peak resident set size of this test process, in kibibytes.
fn peak_kib() -> usize {
    status_kib(PEAK_FIELD)
}

/// Resets the peak resident set size to the current resident size.
fn reset_peak() {
    fs::write(PEAK_RESET_PATH, PEAK_RESET_COMMAND)
        .expect("writing 5 to /proc/self/clear_refs resets VmHWM");
}

/// The mebibytes `bytes` hold, counted through a `u32` so no cast rounds them.
fn mebibytes(bytes: usize) -> f64 {
    f64::from(u32::try_from(bytes / BYTES_PER_KIB).unwrap_or(u32::MAX)) / KIB_PER_MIB
}

/// Prints one phase: how long it took and the resident and peak memory the charts hold above the
/// feed that was measured before the first phase.
fn print_phase(label: &str, elapsed: Duration, feed_bytes: usize) {
    let resident = resident_kib().saturating_mul(BYTES_PER_KIB);
    let peak = peak_kib().saturating_mul(BYTES_PER_KIB);
    let note = format!(
        "resident {:.1} MB, peak {:.1} MB above the feed",
        mebibytes(resident.saturating_sub(feed_bytes)),
        mebibytes(peak.saturating_sub(feed_bytes)),
    );
    print_row(label, elapsed, &note);
}

/// Prints the closed-bar events the live tail booked, the closed bars the charts hold together and
/// the JSON the events serialised to.
fn print_closed_bar_events(charts: &[FootprintRangeChart], elapsed: Duration) {
    let closed_bar_events: usize = charts.iter().map(|chart| chart.closed_bar_events).sum();
    let closed_bars: usize = charts.iter().map(|chart| chart.closed_bars).sum();
    let closed_bar_event_bytes: usize = charts
        .iter()
        .map(|chart| chart.closed_bar_event_bytes)
        .sum();
    let note = format!(
        "{closed_bar_events} closed-bar events, {closed_bars} closed bars, {:.1} MB of JSON",
        mebibytes(closed_bar_event_bytes),
    );
    print_row("closed-bar events", elapsed, &note);
}

/// The priced feed of `tick_count` synthetic ticks, built one [`FEED_CHUNK_TICKS`] chunk at a
/// time: at most one chunk of raw ticks is ever alive, so the memory its freed strings leave in
/// the allocator stays too small to be handed to the charts and hide what they hold.
fn priced_feed(tick_count: usize) -> Vec<PricedTick> {
    let mut feed = Vec::with_capacity(tick_count);
    let mut first_index = 0;
    while first_index < tick_count {
        let chunk_len = FEED_CHUNK_TICKS.min(tick_count - first_index);
        feed.extend(priced(&synthetic_ticks(first_index, chunk_len)));
        first_index += chunk_len;
    }
    feed
}

/// `chart_count` profiled charts, each with the whole history feed loaded.
fn load_charts(
    feed: &[PricedTick],
    events: &FootprintEventSource,
    chart_count: usize,
) -> Vec<FootprintRangeChart> {
    (0..chart_count)
        .map(|_| FootprintRangeChart::load_history(feed, events))
        .collect()
}

/// Streams the live tail into every chart.
fn follow_live_charts(
    charts: &mut [FootprintRangeChart],
    feed: &[PricedTick],
    events: &FootprintEventSource,
) {
    for chart in charts {
        chart.follow_live(feed, events);
    }
}

/// Recomputes the window event of every chart for the rows `events` carries.
fn recount_window_events(charts: &mut [FootprintRangeChart], events: &FootprintEventSource) {
    for chart in charts {
        chart.recount_window_event(events);
    }
}

/// Drops the closed-bar events every chart booked so far, so the events the live tail books stand
/// on their own.
fn reset_charts_closed_bar_events(charts: &mut [FootprintRangeChart]) {
    for chart in charts {
        chart.reset_closed_bar_events();
    }
}

/// Asserts that every chart holds more than one closed bar, the bars its closed-bar events publish.
fn assert_charts_drew_closed_bars(charts: &[FootprintRangeChart]) {
    for (index, chart) in charts.iter().enumerate() {
        let closed_bars = chart.closed_bars;
        assert!(
            closed_bars > 1,
            "chart {index} holds {closed_bars} closed bars, expected more than 1",
        );
    }
}

/// Five footprint range charts holding `HISTORY_TICKS` of history: how long the load, the live tail,
/// a narrower-row window event and closing four of the charts take, and what each phase holds
/// resident and at peak above the tick feed all five read from.
#[test]
#[ignore]
#[cfg(target_os = "linux")]
fn profile_five_range_footprint_charts_memory() {
    let feed = priced_feed(HISTORY_TICKS + LIVE_TICKS);
    let feed_bytes = resident_kib() * BYTES_PER_KIB;
    let bridge_events = FootprintEventSource::with_ticks_per_row(TICKS_PER_ROW);

    println!(
        "\n{CHARTS} footprint range charts, {HISTORY_TICKS} history and {LIVE_TICKS} live \
         {SYMBOL} ticks"
    );

    reset_peak();
    let first_chart_load_started = Instant::now();
    let mut charts = load_charts(&feed, &bridge_events, FIRST_CHART_COUNT);
    print_phase(
        "history load, first chart",
        first_chart_load_started.elapsed(),
        feed_bytes,
    );

    reset_peak();
    let remaining_charts_load_started = Instant::now();
    charts.extend(load_charts(&feed, &bridge_events, CHARTS - 1));
    print_phase(
        "history load, all charts",
        remaining_charts_load_started.elapsed(),
        feed_bytes,
    );

    reset_charts_closed_bar_events(&mut charts);
    reset_peak();
    let live_started = Instant::now();
    follow_live_charts(&mut charts, &feed, &bridge_events);
    let live_elapsed = live_started.elapsed();
    print_phase("live tail", live_elapsed, feed_bytes);
    print_closed_bar_events(&charts, live_elapsed);
    assert_charts_drew_closed_bars(&charts);

    reset_peak();
    let recount_started = Instant::now();
    let narrow_events = FootprintEventSource::with_ticks_per_row(NARROW_TICKS_PER_ROW);
    recount_window_events(&mut charts, &narrow_events);
    print_phase(
        "narrow-row window events",
        recount_started.elapsed(),
        feed_bytes,
    );

    reset_peak();
    let close_started = Instant::now();
    charts.truncate(KEPT_CHARTS);
    print_phase("four charts closed", close_started.elapsed(), feed_bytes);
}
