//! Ignored performance-report tests of the backend's hot paths: the tick block codec, the chart's
//! range tick read, the bar cache store and the live tick stream, each measured with `Instant` and
//! printed as a table a performance report can quote.
//!
//! Every one of them is `#[ignore]`d, so a plain `cargo test` never runs one. Run them all, built
//! the way a user runs the app, with
//!
//! ```text
//! cargo test --release -p better-charts --lib perf_report_tests -- --ignored --nocapture
//! ```
//!
//! On Unix, set `BACKEND_FLAMEGRAPH_OUT` to a path and
//! [`profile_chart_tick_read_range_400r`] also writes a pprof CPU flamegraph of the tick block
//! codec and the chart tick read.

use std::mem::size_of;
use std::time::{Duration, Instant};

use rust_decimal::Decimal;
use trading_core::footprint::{footprint_trade, FootprintTick, TradeRule, TradeWeighting};
use trading_core::protocol::{
    default_ticks_per_page, MarketTick, PriceBasis, TickHistoryRequest, TickStream,
};
use trading_core::quote_sessions::{from_sessions, QuoteSchedule};
use trading_core::tick_bars::{priced_ticks, PricedTick, RangeSize, TickBar, TickGrouping};
use trading_core::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

use crate::bar_cache::{profiled_cache, BAR_CACHE_FILE_NAME};
use crate::bridge::live_ticks::{LiveTickStream, MAX_STREAM_TICKS};
use crate::chart_tick_read::{BarTrades, ChartTickRead, DrawPhase, CHART_READ_PAGE_TICKS};
use crate::tick_store::profiled_blocks;

#[cfg(target_os = "linux")]
mod footprint_memory;

/// The chart symbol every synthetic tick quotes.
const SYMBOL: &str = "US100.pro";
/// The symbol's tick size as the wire carries it.
const TICK_SIZE_TEXT: &str = "0.1";
/// The fractional digits every synthetic price quotes: one, the symbol's own.
const PRICE_SCALE: u32 = 1;
/// The mantissa of the band's lowest bid, `15000.0` at scale one.
const PRICE_BASE_MANTISSA: i64 = 150_000;
/// Whole price steps between the bid and the ask: a two-tick spread.
const SPREAD_STEPS: usize = 2;
/// Ticks one MT5 page carries: the page a chart read asks for.
const TICK_PAGE: usize = 50_000;
/// Ticks the four pages of a range chart's opening read carry.
const FOUR_PAGES: usize = 200_000;
/// Live ticks the chart read folds in after its opening and older scroll.
const LIVE_TICKS: usize = 1_000;
/// Live stream frames the stream test feeds, and the ticks each one carries.
const LIVE_FRAMES: usize = 1_000;
const LIVE_FRAME_TICKS: usize = 200;
/// Candles the bar cache test saves and loads.
const CACHE_BARS: usize = 1_000;
/// The bars a chart shows at once, which its opening read fills.
const PANE_BARS: usize = 200;
/// The older bars a scroll asks for beyond the ones the chart draws.
const OLDER_BARS_WANTED: usize = 50;
/// Pages the older scroll may take before the test stops driving it.
const OLDER_PAGE_LIMIT: usize = 64;
/// Ticks of the block the tick store test decodes out of the middle of a page.
const MIDDLE_QUERY_TICKS: usize = 5_000;
/// The synthetic clock's first instant, in UNIX milliseconds.
const FIRST_TIME_MS: i64 = 1_700_000_000_000;
/// Milliseconds between two synthetic ticks: a two-tick-a-second index CFD feed.
const MILLISECONDS_PER_TICK: i64 = 500;
/// Whole price steps one leg of the synthetic sweep covers across the band.
const SWEEP_STEPS: usize = 400;
/// Whole price steps the band drifts per sweep, so a range bar closes every few hundred ticks.
const SWEEP_DRIFT_STEPS: usize = 4;
/// Price steps a range bar spans: the chart's `400R` on a symbol quoting one decimal.
const RANGE_BAR_TICKS: u32 = 400;
/// The milliseconds in a second, for the report's time columns.
const MILLISECONDS_PER_SECOND: f64 = 1_000.0;
/// The microseconds in a second, for the report's per-frame column.
const MICROSECONDS_PER_SECOND: f64 = 1_000_000.0;
/// The CPU profiler's sampling frequency, in hertz.
#[cfg(unix)]
const FLAMEGRAPH_FREQUENCY_HZ: i32 = 1_000;
/// Iterations the flamegraph loop runs, so the CPU profiler collects samples.
#[cfg(unix)]
const FLAMEGRAPH_ITERATIONS: usize = 5;
/// The path a backend flamegraph is written to when the run asks for one.
#[cfg(unix)]
const BACKEND_FLAMEGRAPH_OUT: &str = "BACKEND_FLAMEGRAPH_OUT";

/// The price `step` whole ticks above the band's base, as the decimal its wire text quotes.
fn price_decimal(step: usize) -> Decimal {
    let step = i64::try_from(step).expect("a price step fits an i64");
    Decimal::new(PRICE_BASE_MANTISSA + step, PRICE_SCALE)
}

/// `price_decimal` as the wire carries it: the exact text the backend parses a tick's prices from.
fn price_text(step: usize) -> String {
    price_decimal(step).to_string()
}

/// The price step of the `index`th synthetic tick: a triangular sweep across `SWEEP_STEPS` whole
/// ticks whose band drifts `SWEEP_DRIFT_STEPS` ticks per sweep, so the series oscillates as it
/// trends and a `400R` range bar closes every few hundred ticks.
fn price_step(index: usize) -> usize {
    let period = SWEEP_STEPS * 2;
    let phase = index % period;
    let leg = if phase < SWEEP_STEPS {
        phase
    } else {
        period - 1 - phase
    };
    (index / period) * SWEEP_DRIFT_STEPS + leg
}

/// The instant the `index`th synthetic tick arrived, in UNIX milliseconds.
fn tick_time_ms(index: usize) -> i64 {
    let index = i64::try_from(index).expect("a tick index fits an i64");
    FIRST_TIME_MS + index * MILLISECONDS_PER_TICK
}

/// The `index`th synthetic `US100.pro` tick: both quote sides move one step along the sweep, with
/// a last price at the mid and the volume a quote count of that tick reports.
fn synthetic_tick(index: usize) -> MarketTick {
    let step = price_step(index);
    MarketTick {
        time_ms: tick_time_ms(index),
        bid: price_text(step),
        ask: price_text(step + SPREAD_STEPS),
        last: price_text(step + SPREAD_STEPS / 2),
        volume: 1 + u64::try_from(index % 3).expect("a remainder fits a u64"),
        volume_real: "1.5".to_owned(),
        flags: TICK_FLAG_BID | TICK_FLAG_ASK,
    }
}

/// `count` synthetic ticks from `first_index` on, oldest first.
fn synthetic_ticks(first_index: usize, count: usize) -> Vec<MarketTick> {
    (first_index..first_index + count)
        .map(synthetic_tick)
        .collect()
}

/// The rule the backend reads the synthetic ticks by: a bid-built symbol whose candles report a
/// real volume.
fn trade_rule() -> TradeRule {
    TradeRule {
        weighting: TradeWeighting::of_real_volume(true),
        basis: PriceBasis::Bid,
    }
}

/// The priced ticks of `ticks`, each carrying the footprint trade the backend reads it as.
fn priced(ticks: &[MarketTick]) -> Vec<PricedTick> {
    let rule = trade_rule();
    priced_ticks(ticks, PriceBasis::Bid, |tick| footprint_trade(tick, rule))
}

/// The priced ticks whose instant falls in the half-open `[from_ms, to_ms)`, oldest first.
fn priced_in(priced: &[PricedTick], from_ms: i64, to_ms: i64) -> &[PricedTick] {
    let oldest = priced.partition_point(|tick| tick.time_ms < from_ms);
    let past_end = priced.partition_point(|tick| tick.time_ms < to_ms);
    &priced[oldest..past_end]
}

/// The symbol's quote hours: none, so no N-tick bar closes early across a session break.
fn quote_schedule() -> QuoteSchedule {
    from_sessions(&[])
}

/// The chart's `400R` range bars on a symbol quoting one decimal.
fn range_400() -> RangeSize {
    RangeSize::new(RANGE_BAR_TICKS, price_decimal(1))
        .expect("400 whole ticks is a range a bar can hold")
}

/// The grouping the chart read builds: the symbol's `400R` range bars.
fn range_grouping() -> TickGrouping {
    TickGrouping::Range(range_400())
}

/// `duration` in milliseconds, for the report's time columns.
fn millis(duration: Duration) -> f64 {
    duration.as_secs_f64() * MILLISECONDS_PER_SECOND
}

/// `bytes` per `count`, for the report's per-tick columns.
fn per_count(bytes: usize, count: usize) -> f64 {
    let bytes = f64::from(u32::try_from(bytes).unwrap_or(u32::MAX));
    let count = f64::from(u32::try_from(count).unwrap_or(1).max(1));
    bytes / count
}

/// Prints one measured row: what it measured, how long it took, and what it produced.
fn print_row(label: &str, elapsed: Duration, note: &str) {
    println!("  {label:<40}{:>10.1} ms  {note}", millis(elapsed));
}

/// The note a decoded page carries: how many ticks came back and whether the query cut them.
fn truncated_note(ticks: usize, truncated: bool) -> String {
    format!("{ticks} ticks, truncated={truncated}")
}

/// What one full `US100.pro 400R` lifecycle of a chart tick read measured.
#[derive(Default)]
struct Lifecycle {
    opening_pages: usize,
    opening_ticks: usize,
    opening_bars: usize,
    opening_elapsed: Duration,
    older_pages: usize,
    older_ticks: usize,
    older_bars: usize,
    older_rebuilt: bool,
    older_elapsed: Duration,
    live_page_ticks: usize,
    live_fresh_ticks: usize,
    live_bars: usize,
    live_elapsed: Duration,
    rebuild_bars: usize,
    rebuild_trades: usize,
    rebuild_elapsed: Duration,
    /// The ticks the read keeps for its next page: every tick a range read took, which is what
    /// `held_oldest` holds. The read keeps that buffer private, so the lifecycle counts the ticks
    /// it handed the read instead.
    held_ticks: usize,
    /// The bytes `held_oldest` is really allocated in, which the read itself measures.
    held_bytes: usize,
}

/// Reads the whole `US100.pro 400R` lifecycle once: the opening pages until the chart's pane is
/// drawn, the older scroll the chart asks for, the live ticks the feed pushes after it, and the
/// footprint rebuild a chart turning its footprint on makes.
///
/// `priced` holds the chart's ticks oldest first, and `newest_ms` is the instant of the newest one
/// the opening read starts from, so the ticks after it are the live ones.
fn run_lifecycle(priced: &[PricedTick], newest_ms: i64, page_bound: u32) -> Lifecycle {
    let mut measured = Lifecycle::default();
    let (mut read, step) = ChartTickRead::start(
        range_grouping(),
        quote_schedule(),
        newest_ms,
        page_bound,
        PANE_BARS,
    );
    let Some(first_window) = step.next else {
        return measured;
    };

    let opening_started = Instant::now();
    let mut pending = first_window;
    loop {
        let page = priced_in(priced, pending.from_ms, pending.to_ms);
        measured.opening_pages += 1;
        measured.opening_ticks += page.len();
        let step = read.accept_page(
            pending.from_ms,
            pending.to_ms,
            true,
            page.len(),
            page,
            page_bound,
        );
        if let Some(draw) = step.draw {
            measured.opening_bars = draw.bars.len();
            break;
        }
        match step.next {
            Some(next) => pending = next,
            None => break,
        }
    }
    measured.opening_elapsed = opening_started.elapsed();

    let older_started = Instant::now();
    let mut pending = read.request_older(OLDER_BARS_WANTED, page_bound).next;
    for _ in 0..OLDER_PAGE_LIMIT {
        let Some(window) = pending else {
            break;
        };
        let page = priced_in(priced, window.from_ms, window.to_ms);
        measured.older_pages += 1;
        measured.older_ticks += page.len();
        let step = read.accept_page(
            window.from_ms,
            window.to_ms,
            true,
            page.len(),
            page,
            page_bound,
        );
        if let Some(draw) = step.draw {
            measured.older_bars = draw.bars.len();
            measured.older_rebuilt = draw.phase == DrawPhase::Rebuilt;
            break;
        }
        pending = step.next;
    }
    measured.older_elapsed = older_started.elapsed();

    let live_started = Instant::now();
    let read_end_ms = priced.last().map_or(newest_ms + 1, |tick| tick.time_ms + 1);
    if let Some(window) = read.follow_quote(read_end_ms, page_bound) {
        let page = priced_in(priced, window.from_ms, window.to_ms);
        measured.live_page_ticks = page.len();
        measured.live_fresh_ticks = page.iter().filter(|tick| tick.time_ms > newest_ms).count();
        let newest_answered_ms = page.last().map(|tick| tick.time_ms);
        let step = read.accept_live_page(
            window.from_ms,
            window.to_ms,
            true,
            newest_answered_ms,
            page,
            page_bound,
        );
        if let Some(draw) = step.draw {
            measured.live_bars = draw.bars.len();
        }
    }
    measured.live_elapsed = live_started.elapsed();

    measured.held_ticks = measured.opening_ticks + measured.older_ticks + measured.live_fresh_ticks;
    measured.held_bytes = read.held_oldest_allocated_bytes();
    let rebuild_started = Instant::now();
    if let Some(draw) = read.rebuild_range_footprint_draw() {
        measured.rebuild_bars = draw.bars.len();
        measured.rebuild_trades = draw.bar_trades.iter().map(BarTrades::len).sum();
    }
    measured.rebuild_elapsed = rebuild_started.elapsed();
    measured
}

/// `ticks` cut into chained frames of [`LIVE_FRAME_TICKS`] ticks each, the way the EA pushes them:
/// every frame's `from_ms` is the frame before it's `to_ms`.
fn live_frames(ticks: &[MarketTick]) -> Vec<TickStream> {
    let frame_span_ms = i64::try_from(LIVE_FRAME_TICKS).unwrap_or(1) * MILLISECONDS_PER_TICK;
    ticks
        .chunks(LIVE_FRAME_TICKS)
        .map(|frame_ticks| {
            let from_ms = frame_ticks
                .first()
                .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
            TickStream {
                symbol: SYMBOL.to_owned(),
                from_ms,
                to_ms: from_ms + frame_span_ms,
                tick_size: TICK_SIZE_TEXT.to_owned(),
                ticks: frame_ticks.to_vec(),
            }
        })
        .collect()
}

/// `duration` in microseconds, for the report's per-frame column.
fn micros_each(duration: Duration, count: usize) -> f64 {
    let frames = f64::from(u32::try_from(count).unwrap_or(1).max(1));
    duration.as_secs_f64() * MICROSECONDS_PER_SECOND / frames
}

/// Writes a pprof CPU flamegraph of the tick block codec and the chart tick read to the path
/// `BACKEND_FLAMEGRAPH_OUT` names, when the run asked for one.
#[cfg(unix)]
fn write_backend_flamegraph() {
    let Ok(path) = std::env::var(BACKEND_FLAMEGRAPH_OUT) else {
        return;
    };
    let guard = match pprof::ProfilerGuardBuilder::default()
        .frequency(FLAMEGRAPH_FREQUENCY_HZ)
        .build()
    {
        Ok(guard) => guard,
        Err(error) => {
            eprintln!("no backend flamegraph at {path}: the CPU profiler could not start: {error}");
            return;
        }
    };
    let ticks = synthetic_ticks(0, FOUR_PAGES + LIVE_TICKS);
    let priced = priced(&ticks);
    let newest_ms = ticks
        .get(FOUR_PAGES - 1)
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let valid_range = (0, ticks.last().map_or(1, |tick| tick.time_ms) + 1);
    for _ in 0..FLAMEGRAPH_ITERATIONS {
        if let Some(block) = profiled_blocks::encode(&ticks[..TICK_PAGE]) {
            std::hint::black_box(profiled_blocks::decode_range(
                &block,
                valid_range,
                valid_range,
                TICK_PAGE,
            ));
        }
        std::hint::black_box(
            run_lifecycle(&priced, newest_ms, CHART_READ_PAGE_TICKS).rebuild_trades,
        );
    }
    let report = match guard.report().build() {
        Ok(report) => report,
        Err(error) => {
            eprintln!("no backend flamegraph at {path}: the CPU profile failed: {error}");
            return;
        }
    };
    let file = match std::fs::File::create(&path) {
        Ok(file) => file,
        Err(error) => {
            eprintln!("no backend flamegraph at {path}: the file could not be created: {error}");
            return;
        }
    };
    match report.flamegraph(file) {
        Ok(()) => println!("  flamegraph written to {path}"),
        Err(error) => {
            eprintln!("no backend flamegraph at {path}: the profile could not be written: {error}");
        }
    }
}

/// The tick store's block codec: how long one page of 50,000 ticks takes to write, how many bytes
/// it takes, and how long reading the whole page, the middle 5,000 ticks and a range holding no
/// tick take.
#[test]
#[ignore]
fn profile_tick_store_block() {
    let ticks = synthetic_ticks(0, TICK_PAGE);
    let encode_started = Instant::now();
    let block = profiled_blocks::encode(&ticks).expect("the page encodes");
    let encode_elapsed = encode_started.elapsed();

    let newest_ms = ticks.last().map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let valid_range = (0, newest_ms + MILLISECONDS_PER_TICK);
    let middle_start = ticks
        .get(TICK_PAGE / 2)
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let middle_span_ms = i64::try_from(MIDDLE_QUERY_TICKS).unwrap_or(0) * MILLISECONDS_PER_TICK;
    let whole = valid_range;
    let middle = (middle_start, middle_start + middle_span_ms);
    let outside = (valid_range.1, valid_range.1 + 1);

    let full_started = Instant::now();
    let (full_ticks, full_truncated) =
        profiled_blocks::decode_range(&block, valid_range, whole, TICK_PAGE)
            .expect("the whole page decodes");
    let full_elapsed = full_started.elapsed();
    let middle_started = Instant::now();
    let (middle_ticks, middle_truncated) =
        profiled_blocks::decode_range(&block, valid_range, middle, MIDDLE_QUERY_TICKS)
            .expect("the middle of the page decodes");
    let middle_elapsed = middle_started.elapsed();
    let outside_started = Instant::now();
    let (outside_ticks, outside_truncated) =
        profiled_blocks::decode_range(&block, valid_range, outside, TICK_PAGE)
            .expect("a range holding no tick decodes");
    let outside_elapsed = outside_started.elapsed();

    let encode_note = format!(
        "{} bytes, {:.1} bytes/tick",
        block.len(),
        per_count(block.len(), ticks.len())
    );
    let full_note = truncated_note(full_ticks.len(), full_truncated);
    let middle_note = truncated_note(middle_ticks.len(), middle_truncated);
    let outside_note = truncated_note(outside_ticks.len(), outside_truncated);
    println!(
        "\ntick store block, {TICK_PAGE} {SYMBOL} ticks, {} bytes",
        block.len()
    );
    print_row("encode", encode_elapsed, &encode_note);
    print_row("decode_range, whole page", full_elapsed, &full_note);
    print_row("decode_range, middle 5,000", middle_elapsed, &middle_note);
    print_row(
        "decode_range, no tick in range",
        outside_elapsed,
        &outside_note,
    );
    assert_eq!(full_ticks.len(), TICK_PAGE, "the whole page came back");
    assert_eq!(
        middle_ticks.len(),
        MIDDLE_QUERY_TICKS,
        "the middle query held whole ticks of the page"
    );
    assert!(outside_ticks.is_empty(), "no tick lies past the page");
}

/// The chart's `400R` tick read over four pages of 50,000 ticks: the opening pages, the older
/// scroll, 1,000 live ticks and the footprint rebuild, with what the read retains and what the
/// trades it keeps weigh.
#[test]
#[ignore]
fn profile_chart_tick_read_range_400r() {
    let page_bound = CHART_READ_PAGE_TICKS;
    let ticks = synthetic_ticks(0, FOUR_PAGES + LIVE_TICKS);
    let priced = priced(&ticks);
    let newest_ms = ticks
        .get(FOUR_PAGES - 1)
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let measured = run_lifecycle(&priced, newest_ms, page_bound);

    let opening_note = format!(
        "{} pages, {} ticks, {} bars",
        measured.opening_pages, measured.opening_ticks, measured.opening_bars
    );
    let older_note = format!(
        "{} pages, {} ticks, {} bars, rebuilt={}",
        measured.older_pages, measured.older_ticks, measured.older_bars, measured.older_rebuilt
    );
    let live_note = format!(
        "{} page ticks, {} fresh, {} bars",
        measured.live_page_ticks, measured.live_fresh_ticks, measured.live_bars
    );
    let rebuild_note = format!("{} bars", measured.rebuild_bars);
    println!("\nchart tick read, {SYMBOL} 400R over {FOUR_PAGES} ticks");
    print_row("opening pages", measured.opening_elapsed, &opening_note);
    print_row("older scroll", measured.older_elapsed, &older_note);
    print_row("live ticks", measured.live_elapsed, &live_note);
    print_row(
        "rebuild_range_footprint_draw",
        measured.rebuild_elapsed,
        &rebuild_note,
    );
    println!("  struct sizes");
    for (name, bytes) in [
        ("PricedTick", size_of::<PricedTick>()),
        ("FootprintTick", size_of::<FootprintTick>()),
        ("TickBar", size_of::<TickBar>()),
        ("Vec<FootprintTick>", size_of::<Vec<FootprintTick>>()),
    ] {
        println!("    {name:<18}{bytes:>6} bytes");
    }
    let held_bytes = measured.held_ticks * size_of::<PricedTick>();
    let trade_bytes = measured.rebuild_trades * size_of::<FootprintTick>()
        + measured.rebuild_bars * size_of::<Vec<FootprintTick>>();
    let retained = format!(
        "held_oldest {} ticks = {} bytes; footprint {} trades in {} bars = {} bytes",
        measured.held_ticks,
        held_bytes,
        measured.rebuild_trades,
        measured.rebuild_bars,
        trade_bytes
    );
    println!("  retained, estimated: {retained}");
    let measured_retained = format!(
        "held_oldest {} ticks = {} bytes, {:.1} bytes/tick; {} bytes as ticks, {:.1}x as much",
        measured.held_ticks,
        measured.held_bytes,
        per_count(measured.held_bytes, measured.held_ticks),
        held_bytes,
        per_count(held_bytes, measured.held_bytes.max(1))
    );
    println!("  retained, measured:  {measured_retained}");
    assert!(measured.opening_bars > 0, "the opening read drew bars");
    assert!(
        measured.older_rebuilt,
        "the older range scroll rebuilt the whole series"
    );
    assert!(
        measured.rebuild_bars > 0 && measured.rebuild_trades > 0,
        "the footprint rebuild folded the trades of the ticks the read holds"
    );

    #[cfg(unix)]
    write_backend_flamegraph();
}

/// The bar cache: one save and one load of 1,000 candles through a real file in the temporary
/// directory, which the test removes before it returns.
#[test]
#[ignore]
fn profile_bar_cache_store() {
    let directory =
        std::env::temp_dir().join(format!("better-charts-perf-report-{}", std::process::id()));
    std::fs::create_dir_all(&directory).expect("the temporary cache directory is created");
    let path = directory.join(BAR_CACHE_FILE_NAME);
    let _ = std::fs::remove_file(&path);

    let round_trip = profiled_cache::save_and_load(&path, CACHE_BARS);
    let (save_elapsed, load_elapsed, loaded) = round_trip.expect("the bar cache round trips");
    let _ = std::fs::remove_dir_all(&directory);

    let save_note = format!("{loaded} candles written to {}", path.display());
    let load_note = format!("{loaded} candles read back");
    println!(
        "\nbar cache store, {CACHE_BARS} candles, {} bytes a candle in memory",
        profiled_cache::cached_bar_bytes()
    );
    print_row("save", save_elapsed, &save_note);
    print_row("load", load_elapsed, &load_note);
    assert_eq!(loaded, CACHE_BARS, "every candle the test saved came back");
}

/// The chart symbol's live tick stream: 1,000 chained frames extended into one buffer, then the
/// coverage test and the answer a live tick read takes from it.
#[test]
#[ignore]
fn profile_live_tick_stream() {
    let ticks = synthetic_ticks(0, LIVE_FRAMES * LIVE_FRAME_TICKS);
    let first_ms = ticks.first().map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let last_ms = ticks.last().map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let frames = live_frames(&ticks);
    let kept_from_ms = ticks
        .get(ticks.len().saturating_sub(MAX_STREAM_TICKS))
        .map_or(first_ms, |tick| tick.time_ms);
    let request = TickHistoryRequest {
        symbol: SYMBOL.to_owned(),
        from_ms: kept_from_ms,
        to_ms: last_ms + MILLISECONDS_PER_TICK,
        max_ticks: default_ticks_per_page(),
    };

    let mut stream = LiveTickStream::default();
    stream.retain_from(Some(first_ms));
    let extend_started = Instant::now();
    for frame in &frames {
        stream.extend(frame);
    }
    let extend_elapsed = extend_started.elapsed();
    let covers_started = Instant::now();
    let covered = stream.covers(&request);
    let covers_elapsed = covers_started.elapsed();
    let answer_started = Instant::now();
    let answer = stream.answer(&request);
    let answer_elapsed = answer_started.elapsed();

    let answered_ticks = answer.as_ref().map_or(0, |snapshot| snapshot.ticks.len());
    let per_frame = micros_each(extend_elapsed, frames.len());
    let extend_note = format!("{} frames, {per_frame:.1} us a frame", frames.len());
    let covers_note = format!("covered={covered}");
    let answer_note = format!("{answered_ticks} ticks, covered={covered}");
    println!(
        "\nlive tick stream, {} frames of {LIVE_FRAME_TICKS} ticks, {} bytes a tick",
        frames.len(),
        size_of::<MarketTick>()
    );
    print_row("extend", extend_elapsed, &extend_note);
    print_row("covers", covers_elapsed, &covers_note);
    print_row("answer", answer_elapsed, &answer_note);
    assert!(covered, "the stream covers the retained tail it streamed");
    assert_eq!(
        stream.len(),
        MAX_STREAM_TICKS,
        "the stream retains exactly MAX_STREAM_TICKS ticks after rolling trim"
    );
    assert_eq!(
        answered_ticks, MAX_STREAM_TICKS,
        "the answer holds every tick in the retained tail"
    );
}

/// The charts parked on a range series at once: eight panes of the same 400R chart.
const EIGHT_CHARTS: usize = 8;

/// The ticks each of those charts holds: a 500,000-tick range series, ten pages of `TICK_PAGE`.
const TICKS_PER_CHART: usize = 500_000;

/// The bytes a held tick may cost a parked chart, past which eight of them hold more than the ticks
/// a vector of them would take.
const MAX_BYTES_PER_TICK: f64 = 8.0;

/// Eight charts parked on a 400R range, each holding a 500,000-tick series: what the ticks they keep
/// cost together, and what decoding one 50,000-tick block of the same feed costs priced against
/// plain.
#[test]
#[ignore]
fn profile_eight_range_charts_memory() {
    /// The older bars a parked chart asks for: more than any series holds, so its walk reads back
    /// past the oldest tick before it joins its pages, and every chart then holds every tick it took.
    const OLDER_BARS_WANTED: usize = usize::MAX;
    /// The pages one chart's walk may answer before it is called runaway: 500,000 ticks fill about
    /// thirteen pages, so the room covers truncated and empty windows both.
    const MAX_WALK_PAGES: usize = 500;

    /// The mebibytes `bytes` holds, counted through a `u32` so no cast rounds them.
    fn mebibytes(bytes: usize) -> f64 {
        f64::from(u32::try_from(bytes / 1024).unwrap_or(u32::MAX)) / 1024.0
    }

    let ticks = synthetic_ticks(0, TICKS_PER_CHART);
    let priced_ticks = priced(&ticks);
    let newest_ms = ticks.last().map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let oldest_ms = ticks.first().map_or(FIRST_TIME_MS, |tick| tick.time_ms);

    let holds_started = Instant::now();
    let mut parked: Vec<ChartTickRead> = Vec::with_capacity(EIGHT_CHARTS);
    for _ in 0..EIGHT_CHARTS {
        let (mut read, mut step) = ChartTickRead::start(
            range_grouping(),
            quote_schedule(),
            newest_ms,
            CHART_READ_PAGE_TICKS,
            PANE_BARS,
        );
        let mut asked_older = false;
        let mut walked_to_ms = newest_ms;
        let mut answered_pages = 0usize;
        while let Some(window) = step.next {
            // The ticks the window asks for, cut to the page it may carry: a window that does not fit
            // one page is answered truncated, and the read then asks the rest of it.
            let window_from = priced_ticks.partition_point(|tick| tick.time_ms < window.from_ms);
            let window_to = priced_ticks.partition_point(|tick| tick.time_ms < window.to_ms);
            let asked = &priced_ticks[window_from..window_to];
            let bound = usize::try_from(window.max_ticks).unwrap_or(usize::MAX);
            let page = &asked[..asked.len().min(bound)];
            walked_to_ms = walked_to_ms.min(window.from_ms);
            step = read.accept_page(
                window.from_ms,
                window.to_ms,
                page.len() == asked.len(),
                page.len(),
                page,
                CHART_READ_PAGE_TICKS,
            );
            answered_pages += 1;
            assert!(
                answered_pages < MAX_WALK_PAGES,
                "a walk of {TICKS_PER_CHART} ticks answers fewer than {MAX_WALK_PAGES} pages"
            );
            // The opening holds the newest ticks it drew with: once it drew, the chart asks for the
            // older bars it misses, and the range walk reads back from the oldest tick it took.
            if !asked_older && read.has_drawn() {
                asked_older = true;
                step = read.request_older(OLDER_BARS_WANTED, CHART_READ_PAGE_TICKS);
            }
        }
        assert!(
            walked_to_ms <= oldest_ms,
            "the walk reads back past the oldest tick at {oldest_ms} ms, not only to {walked_to_ms} ms"
        );
        parked.push(read);
    }
    let holds_elapsed = holds_started.elapsed();

    let total_ticks = EIGHT_CHARTS * TICKS_PER_CHART;
    let total_bytes: usize = parked
        .iter()
        .map(|read| read.held_oldest_allocated_bytes())
        .sum();
    let total_mb = mebibytes(total_bytes);
    let bytes_per_tick = per_count(total_bytes, total_ticks);
    let hold_note = format!(
        "{total_ticks} ticks, {total_bytes} bytes, {total_mb:.2} MB, {bytes_per_tick:.2} bytes a tick"
    );
    println!("\n{EIGHT_CHARTS} parked range charts of {TICKS_PER_CHART} ticks each");
    print_row("holds", holds_elapsed, &hold_note);

    // One page of the same feed as the store writes it: the plain decode rebuilds the ticks, the
    // priced decode prices and trades them for the chart's rule.
    let block_ticks = synthetic_ticks(0, TICK_PAGE);
    let block = profiled_blocks::encode(&block_ticks).expect("a 50,000-tick block encodes");
    let first_ms = block_ticks
        .first()
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let last_ms = block_ticks
        .last()
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let valid_range = (first_ms, last_ms.saturating_add(MILLISECONDS_PER_TICK));
    let query_range = valid_range;
    let rule = trade_rule();

    let plain_started = Instant::now();
    let plain = profiled_blocks::decode_range(&block, valid_range, query_range, TICK_PAGE);
    let plain_elapsed = plain_started.elapsed();
    let priced_started = Instant::now();
    let priced_decode =
        profiled_blocks::decode_priced_range(&block, valid_range, query_range, TICK_PAGE, rule);
    let priced_elapsed = priced_started.elapsed();

    let (plain_ticks, plain_truncated) = plain.expect("the whole 50,000-tick block decodes");
    let (page_ticks, answered_ticks, priced_truncated) =
        priced_decode.expect("the whole 50,000-tick block decodes priced");
    let plain_note = format!("{} ticks, truncated={plain_truncated}", plain_ticks.len());
    let priced_note = format!(
        "{} ticks, {answered_ticks} answered, truncated={priced_truncated}",
        page_ticks.len()
    );
    println!(
        "\n{TICK_PAGE} ticks decoded from a {} byte block",
        block.len()
    );
    print_row("decode_range", plain_elapsed, &plain_note);
    print_row("decode_priced_range", priced_elapsed, &priced_note);

    assert!(
        bytes_per_tick < MAX_BYTES_PER_TICK,
        "{EIGHT_CHARTS} parked charts hold {bytes_per_tick:.2} bytes a tick, past {MAX_BYTES_PER_TICK}"
    );
    assert_eq!(
        plain_ticks.len(),
        TICK_PAGE,
        "the plain decode returns every tick of the block"
    );
    assert!(
        !plain_truncated,
        "the plain decode of the whole block holds no tick past its limit"
    );
    assert_eq!(
        page_ticks.len(),
        TICK_PAGE,
        "the priced decode returns every tick of the block"
    );
    assert_eq!(
        answered_ticks, TICK_PAGE,
        "the priced decode answers every tick of the block"
    );
    assert!(
        !priced_truncated,
        "the priced decode of the whole block holds no tick past its limit"
    );
}

/// Soak test verifying that live structures stay bounded over long-running streams:
/// - `LiveTickStream` with a pinned `retain_from_ms` stays at or below `MAX_STREAM_TICKS`
/// - `TickBarFootprints` fed 600,000 live trades across 600 bars keeps every trade, its encoded
///   closed bars and forming bar under `MAX_SOAK_BYTES_PER_TRADE` bytes a trade
/// - 8 concurrent `400R` range `ChartTickRead`s fed 100,000 live ticks each keep their held
///   storage under `6.0` bytes a tick.
#[test]
#[ignore]
fn profile_live_soak_memory_stays_bounded() {
    use crate::chart_footprint::tick_bars::TickBarFootprints;
    use crate::chart_tick_read::{BarTrades, TickBarsDraw};
    use trading_core::footprint::TickSide;

    const SOAK_STREAM_FRAMES: usize = 1_250;
    const SOAK_FRAME_TICKS: usize = 200;
    const SOAK_FOOTPRINT_BARS: usize = 600;
    const SOAK_TRADES_PER_BAR: usize = 1_000;
    const SOAK_LIVE_TICKS_PER_CHART: usize = 100_000;
    const MAX_SOAK_BYTES_PER_TICK: f64 = 6.0;
    const MAX_SOAK_BYTES_PER_TRADE: f64 = 8.0;

    /// The mebibytes `bytes` holds, counted through a `u32` so no cast rounds them.
    fn mebibytes(bytes: usize) -> f64 {
        f64::from(u32::try_from(bytes / 1024).unwrap_or(u32::MAX)) / 1024.0
    }

    // 1. LiveTickStream under pinned retention bound.
    let mut stream = LiveTickStream::default();
    stream.retain_from(Some(FIRST_TIME_MS));
    let stream_started = Instant::now();
    let mut cursor_ms = FIRST_TIME_MS;
    for frame_index in 0..SOAK_STREAM_FRAMES {
        let ticks = synthetic_ticks(frame_index * SOAK_FRAME_TICKS, SOAK_FRAME_TICKS);
        let end_ms = ticks
            .last()
            .map_or(cursor_ms + MILLISECONDS_PER_TICK, |tick| {
                tick.time_ms.saturating_add(MILLISECONDS_PER_TICK)
            });
        let frame = TickStream {
            symbol: SYMBOL.to_owned(),
            from_ms: cursor_ms,
            to_ms: end_ms,
            tick_size: TICK_SIZE_TEXT.to_owned(),
            ticks,
        };
        stream.extend(&frame);
        cursor_ms = end_ms;
    }
    let stream_elapsed = stream_started.elapsed();
    assert!(
        stream.len() <= MAX_STREAM_TICKS,
        "LiveTickStream grew to {} ticks past MAX_STREAM_TICKS ({MAX_STREAM_TICKS})",
        stream.len()
    );

    // 2. TickBarFootprints keeps all 600k live trades across 600 bars.
    let mut footprints = TickBarFootprints::default();
    let footprint_started = Instant::now();
    for bar_index in 0..SOAK_FOOTPRINT_BARS {
        let time_s = i64::try_from(bar_index).expect("bar index fits i64") + 1_000;
        let price = price_decimal(bar_index % SWEEP_STEPS);
        let bar = TickBar {
            time_s,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: u64::try_from(SOAK_TRADES_PER_BAR).expect("trades fit u64"),
        };
        let trades: Vec<FootprintTick> = (0..SOAK_TRADES_PER_BAR)
            .map(|trade_index| FootprintTick {
                time_ms: time_s * 1_000 + i64::try_from(trade_index).expect("trade fits i64"),
                price,
                volume: Decimal::ONE,
                side: TickSide::Buy,
            })
            .collect();
        let mut draw = TickBarsDraw {
            phase: DrawPhase::Live,
            bars: vec![bar],
            bar_trades: vec![BarTrades::from(trades.as_slice())],
            more: true,
        };
        footprints.apply_draw(&mut draw);
    }
    let footprint_elapsed = footprint_started.elapsed();
    let soak_trades = SOAK_FOOTPRINT_BARS * SOAK_TRADES_PER_BAR;
    assert_eq!(
        footprints.total_trades(),
        soak_trades,
        "every one of the {soak_trades} live trades is held"
    );
    let footprint_bytes_per_trade = per_count(footprints.held_trade_bytes(), soak_trades);
    assert!(
        footprint_bytes_per_trade < MAX_SOAK_BYTES_PER_TRADE,
        "TickBarFootprints holds {footprint_bytes_per_trade:.2} bytes/trade, past {MAX_SOAK_BYTES_PER_TRADE}"
    );

    // 3. 8 concurrent 400R range ChartTickReads fed 100k live ticks each.
    let range_started = Instant::now();
    let opening_ticks = priced(&synthetic_ticks(0, TICK_PAGE));
    let live_ticks = priced(&synthetic_ticks(TICK_PAGE, SOAK_LIVE_TICKS_PER_CHART));
    let opening_end_ms = opening_ticks
        .last()
        .map_or(FIRST_TIME_MS, |tick| tick.time_ms);
    let live_end_ms = live_ticks
        .last()
        .map_or(opening_end_ms, |tick| tick.time_ms.saturating_add(1));
    let mut reads: Vec<ChartTickRead> = Vec::with_capacity(EIGHT_CHARTS);
    for _ in 0..EIGHT_CHARTS {
        let (mut read, mut step) = ChartTickRead::start(
            range_grouping(),
            quote_schedule(),
            opening_end_ms,
            CHART_READ_PAGE_TICKS,
            PANE_BARS,
        );
        while let Some(window) = step.next {
            let window_from = opening_ticks.partition_point(|tick| tick.time_ms < window.from_ms);
            let window_to = opening_ticks.partition_point(|tick| tick.time_ms < window.to_ms);
            let asked = &opening_ticks[window_from..window_to];
            let bound = usize::try_from(window.max_ticks).unwrap_or(usize::MAX);
            let page = &asked[..asked.len().min(bound)];
            step = read.accept_page(
                window.from_ms,
                window.to_ms,
                page.len() == asked.len(),
                page.len(),
                page,
                CHART_READ_PAGE_TICKS,
            );
            if read.has_drawn() {
                break;
            }
        }
        assert!(
            read.has_drawn(),
            "opening read should draw before live ticks"
        );
        for chunk in live_ticks.chunks(TICK_PAGE) {
            let chunk_end = chunk
                .last()
                .map_or(live_end_ms, |tick| tick.time_ms.saturating_add(1));
            if let Some(window) = read.follow_quote(chunk_end, CHART_READ_PAGE_TICKS) {
                let window_from = live_ticks.partition_point(|tick| tick.time_ms < window.from_ms);
                let window_to = live_ticks.partition_point(|tick| tick.time_ms < window.to_ms);
                let asked = &live_ticks[window_from..window_to];
                let bound = usize::try_from(window.max_ticks).unwrap_or(usize::MAX);
                let page = &asked[..asked.len().min(bound)];
                let _ = read.accept_live_page(
                    window.from_ms,
                    window.to_ms,
                    page.len() == asked.len(),
                    page.last().map(|tick| tick.time_ms),
                    page,
                    CHART_READ_PAGE_TICKS,
                );
            }
        }
        reads.push(read);
    }
    let range_elapsed = range_started.elapsed();
    let total_held_ticks = EIGHT_CHARTS * (TICK_PAGE + SOAK_LIVE_TICKS_PER_CHART);
    let total_held_bytes: usize = reads
        .iter()
        .map(ChartTickRead::held_oldest_allocated_bytes)
        .sum();
    assert!(
        total_held_bytes > 0,
        "live range charts should report positive held storage"
    );
    let bytes_per_tick = per_count(total_held_bytes, total_held_ticks);

    println!("\nLive soak memory bounds");
    print_row(
        "live_tick_stream",
        stream_elapsed,
        &format!(
            "len={} cap={} (max={MAX_STREAM_TICKS})",
            stream.len(),
            stream.capacity()
        ),
    );
    print_row(
        "tick_bar_footprints",
        footprint_elapsed,
        &format!(
            "trades={} ({footprint_bytes_per_trade:.2} bytes/trade)",
            footprints.total_trades()
        ),
    );
    print_row(
        "range_8_charts_live",
        range_elapsed,
        &format!(
            "bytes={total_held_bytes} ({:.2} MB, {bytes_per_tick:.2} bytes/tick)",
            mebibytes(total_held_bytes)
        ),
    );

    assert!(
        bytes_per_tick < MAX_SOAK_BYTES_PER_TICK,
        "8 live range charts hold {bytes_per_tick:.2} bytes/tick, past {MAX_SOAK_BYTES_PER_TICK}"
    );
}
