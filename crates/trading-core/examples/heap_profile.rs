//! Heap and CPU profile of the decode and fold paths a tick page walks.
//!
//! `cargo run --release -p trading-core --example heap_profile` prints a table of what each phase
//! allocated. `dhat`'s `total_blocks` and `total_bytes` count every allocation since the profiler
//! started, so each row is the delta against the snapshot taken just before the phase: that is
//! what the phase allocated, not what the phases before it did. The live column is the delta of
//! `curr_bytes` — the bytes the phase's own results still hold — and the peak column is the peak
//! live bytes the process reached.
//!
//! Set `FLAMEGRAPH_OUT` to a path (`FLAMEGRAPH_OUT=/tmp/trading-core.svg cargo run --release
//! -p trading-core --example heap_profile`) and, on Unix, the run also writes a CPU flamegraph SVG
//! of the decode, range fold and volume profile loop.

use std::hint::black_box;
use std::mem::size_of;

use dhat::{Alloc, HeapStats, Profiler};
use rust_decimal::Decimal;
use trading_core::footprint::{footprint_trade, FootprintTick, TradeRule, TradeWeighting};
use trading_core::protocol::{
    decode_json, Envelope, MarketTick, MessageType, PriceBasis, RawEnvelope, TickHistorySnapshot,
    PROTOCOL_VERSION,
};
use trading_core::quote_sessions::{from_sessions, QuoteSchedule};
use trading_core::tick_bars::{
    count_range_bars, priced_ticks, whole_tick_bar_fold, whole_tick_bar_fold_without_trades,
    PricedTick, RangeSize, TickBar, TickGrouping,
};
use trading_core::volume_profile::{
    FixedRangeProfile, FixedRangeProfileAccumulator, FixedRangeProfileConfig, Tick, TICK_FLAG_ASK,
    TICK_FLAG_BID,
};

/// The allocator every row of the report is measured through.
#[global_allocator]
static ALLOC: Alloc = Alloc;

/// The chart symbol the synthetic ticks quote.
const SYMBOL: &str = "US100.pro";
/// The symbol's tick size as the wire carries it.
const TICK_SIZE_TEXT: &str = "0.1";
/// The fractional digits every synthetic price quotes: one, the symbol's own.
const PRICE_SCALE: u32 = 1;
/// The mantissa of the band's lowest bid, `15000.0` at scale one.
const PRICE_BASE_MANTISSA: i64 = 150_000;
/// Whole price steps between the bid and the ask: a two-tick spread.
const SPREAD_STEPS: usize = 2;
/// The identifiers the profiled envelope carries.
const REQUEST_ID: &str = "heap-profile-request";
const SESSION_ID: &str = "heap-profile-session";
/// Ticks one MT5 page carries: the page a chart read asks for.
const TICK_PAGE: usize = 50_000;
/// Ticks the four pages of a range chart's opening read carry.
const FOUR_PAGES: usize = 200_000;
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
/// Price levels a fixed-range profile accumulator may hold for the synthetic band.
const PROFILE_MAX_PRICES: usize = 4_096;
/// The 4-byte big-endian length the frame format puts in front of a JSON payload.
const FRAME_LENGTH_BYTES: usize = 4;
/// Iterations the flamegraph loop runs, so the CPU profiler collects samples.
#[cfg(unix)]
const FLAMEGRAPH_ITERATIONS: usize = 5;
/// The CPU profiler's sampling frequency, in hertz.
#[cfg(unix)]
const FLAMEGRAPH_FREQUENCY_HZ: i32 = 1_000;
/// The path a flamegraph is written to when the run asks for one.
#[cfg(unix)]
const FLAMEGRAPH_OUT: &str = "FLAMEGRAPH_OUT";

/// The price `step` whole ticks above the band's base, as the decimal its wire text quotes.
fn price_decimal(step: usize) -> Decimal {
    let step = i64::try_from(step).expect("a price step fits an i64");
    Decimal::new(PRICE_BASE_MANTISSA + step, PRICE_SCALE)
}

/// `price_decimal` as the wire carries it: the exact text the host parses a tick's prices from.
fn price_text(step: usize) -> String {
    price_decimal(step).to_string()
}

/// The symbol's tick size as a decimal.
fn tick_size() -> Decimal {
    Decimal::new(1, PRICE_SCALE)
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

/// The profile tick of the `index`th synthetic quote: the volume profile reads the same decimals
/// and the same change flags the wire carries.
fn profile_tick(index: usize) -> Tick {
    let step = price_step(index);
    Tick {
        time_millis: tick_time_ms(index),
        bid: price_decimal(step),
        ask: price_decimal(step + SPREAD_STEPS),
        flags: TICK_FLAG_BID | TICK_FLAG_ASK,
    }
}

/// The rule every pricing in this profile reads the synthetic ticks by: a bid-built symbol whose
/// candles report a real volume.
fn trade_rule() -> TradeRule {
    TradeRule {
        weighting: TradeWeighting::of_real_volume(true),
        basis: PriceBasis::Bid,
    }
}

/// The priced ticks of `ticks`, each carrying the footprint trade the bridge reads it as.
fn priced(ticks: &[MarketTick]) -> Vec<PricedTick> {
    let rule = trade_rule();
    priced_ticks(ticks, PriceBasis::Bid, |tick| footprint_trade(tick, rule))
}

/// The symbol's quote hours: none, so no N-tick bar closes early across a session break.
fn schedule() -> QuoteSchedule {
    from_sessions(&[])
}

/// The chart's `400R` range bars on a symbol quoting one decimal.
fn range_400() -> RangeSize {
    RangeSize::new(RANGE_BAR_TICKS, tick_size()).expect("400 whole ticks is a range a bar can hold")
}

/// The fixed-range profile settings the profile phase measures: the default rows over the
/// symbol's own tick size.
fn profile_config() -> FixedRangeProfileConfig {
    FixedRangeProfileConfig {
        tick_size: tick_size(),
        ..FixedRangeProfileConfig::default()
    }
}

/// A `tick_history_snapshot` frame carrying `ticks`, as the bridge delivers one page of its chart
/// symbol.
fn tick_history_frame(ticks: &[MarketTick]) -> Vec<u8> {
    let from_ms = ticks.first().map_or(0, |tick| tick.time_ms);
    let to_ms = ticks
        .last()
        .map_or(1, |tick| tick.time_ms + MILLISECONDS_PER_TICK);
    let snapshot = TickHistorySnapshot {
        request_id: REQUEST_ID.to_owned(),
        symbol: SYMBOL.to_owned(),
        from_ms,
        to_ms,
        tick_size: TICK_SIZE_TEXT.to_owned(),
        complete: true,
        synchronized: true,
        ticks: ticks.to_vec(),
    };
    let envelope = Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::TickHistorySnapshot,
        id: REQUEST_ID.to_owned(),
        session_id: Some(SESSION_ID.to_owned()),
        sent_at_ms: FIRST_TIME_MS,
        payload: serde_json::to_value(snapshot).expect("valid snapshot"),
    };
    let payload = serde_json::to_vec(&envelope).expect("envelope encodes");
    let length = u32::try_from(payload.len()).expect("a payload fits a u32 length");
    let mut frame = Vec::with_capacity(FRAME_LENGTH_BYTES + payload.len());
    frame.extend_from_slice(&length.to_be_bytes());
    frame.extend_from_slice(&payload);
    frame
}

/// The JSON payload `frame` carries, once its length prefix is stripped.
fn payload_of(frame: &[u8]) -> &[u8] {
    &frame[FRAME_LENGTH_BYTES..]
}

/// One page read the way the bridge reads it: the envelope first, then the payload the bridge
/// walks as a [`TickHistorySnapshot`].
fn decode_snapshot(payload: &[u8]) -> TickHistorySnapshot {
    let envelope: Envelope = decode_json(payload).expect("snapshot decodes");
    let value = envelope.payload;
    let snapshot = serde_json::from_value::<TickHistorySnapshot>(value);
    snapshot.expect("valid snapshot")
}

/// The same page read the single-pass way the market frames are: the envelope keeps its payload as
/// raw JSON text and deserializes it straight into a [`TickHistorySnapshot`].
fn decode_raw_snapshot(payload: &[u8]) -> TickHistorySnapshot {
    let envelope: RawEnvelope = decode_json(payload).expect("snapshot decodes");
    envelope.deserialize_payload().expect("valid snapshot")
}

/// Feeds `ticks` through a fixed-range profile accumulator and turns it into its histogram.
fn accumulate_profile(ticks: &[Tick]) -> FixedRangeProfile {
    let mut accumulator = FixedRangeProfileAccumulator::new(PROFILE_MAX_PRICES);
    for tick in ticks {
        accumulator
            .push(tick)
            .expect("the synthetic band fits the accumulator");
    }
    accumulator.calculate(&profile_config())
}

/// Prints the size of the models the phases allocate and move.
fn print_sizes() {
    println!("struct sizes");
    for (name, bytes) in [
        ("MarketTick", size_of::<MarketTick>()),
        ("PricedTick", size_of::<PricedTick>()),
        ("FootprintTick", size_of::<FootprintTick>()),
        ("TickBar", size_of::<TickBar>()),
        ("Envelope", size_of::<Envelope>()),
    ] {
        println!("  {name:<16}{bytes:>8} bytes");
    }
}

/// Runs `phase` and prints what it allocated: the deltas of `dhat`'s cumulative `total_blocks`
/// and `total_bytes` against the snapshot taken before it, then the live bytes it left behind
/// and the peak live bytes the process reached.
fn measure(label: &str, phase: impl FnOnce()) {
    let before = HeapStats::get();
    phase();
    let after = HeapStats::get();
    println!(
        "  {label:<28} allocs{:>9}  bytes{:>13}  live{:>13}  peak{:>13}",
        after.total_blocks.saturating_sub(before.total_blocks),
        after.total_bytes.saturating_sub(before.total_bytes),
        after.curr_bytes.saturating_sub(before.curr_bytes),
        after.max_bytes,
    );
}

/// Writes a CPU flamegraph of the decode, range fold and profile loop to the path `FLAMEGRAPH_OUT`
/// names, when the run asked for one.
#[cfg(unix)]
fn write_flamegraph(payload: &[u8], ticks: &[PricedTick], profile_ticks: &[Tick]) {
    let Ok(path) = std::env::var(FLAMEGRAPH_OUT) else {
        return;
    };
    let guard = match pprof::ProfilerGuardBuilder::default()
        .frequency(FLAMEGRAPH_FREQUENCY_HZ)
        .build()
    {
        Ok(guard) => guard,
        Err(error) => {
            eprintln!("no flamegraph at {path}: the CPU profiler could not start: {error}");
            return;
        }
    };
    let schedule = schedule();
    let grouping = TickGrouping::Range(range_400());
    for _ in 0..FLAMEGRAPH_ITERATIONS {
        black_box(decode_snapshot(payload).ticks.len());
        black_box(
            whole_tick_bar_fold_without_trades(ticks, grouping, &schedule)
                .bars
                .len(),
        );
        black_box(accumulate_profile(profile_ticks).total_weight);
    }
    let report = match guard.report().build() {
        Ok(report) => report,
        Err(error) => {
            eprintln!("no flamegraph at {path}: the CPU profile could not be built: {error}");
            return;
        }
    };
    let file = match std::fs::File::create(&path) {
        Ok(file) => file,
        Err(error) => {
            eprintln!("no flamegraph at {path}: the file could not be created: {error}");
            return;
        }
    };
    match report.flamegraph(file) {
        Ok(()) => println!("\nflamegraph written to {path}"),
        Err(error) => {
            eprintln!("no flamegraph at {path}: the profile could not be written: {error}");
        }
    }
}

fn main() {
    // The only profiler alive: `dhat`'s testing mode writes no file and lets every phase read the
    // heap counters the phases before it are already counted in.
    let _profiler = Profiler::builder().testing().build();
    println!("trading-core heap profile (dhat, one page of 50,000 ticks)\n");
    print_sizes();
    println!();

    let ticks_50k = synthetic_ticks(0, TICK_PAGE);
    let frame = tick_history_frame(&ticks_50k);
    let payload = payload_of(&frame);
    let rule = trade_rule();
    let priced_200k = priced(&synthetic_ticks(0, FOUR_PAGES));
    let profile_ticks = (0..TICK_PAGE).map(profile_tick).collect::<Vec<_>>();
    let schedule = schedule();
    let grouping = TickGrouping::Range(range_400());
    let range = range_400();
    println!("allocations per phase");
    measure("decode_tick_history_50k", || {
        black_box(decode_snapshot(payload).ticks.len());
    });
    measure("decode_raw_tick_history_50k", || {
        black_box(decode_raw_snapshot(payload).ticks.len());
    });
    measure("priced_ticks_50k", || {
        black_box(
            priced_ticks(&ticks_50k, PriceBasis::Bid, |tick| {
                footprint_trade(tick, rule)
            })
            .len(),
        );
    });
    measure("range_bars_200k_no_trades", || {
        black_box(
            whole_tick_bar_fold_without_trades(&priced_200k, grouping, &schedule)
                .bars
                .len(),
        );
    });
    measure("range_bars_200k_with_trades", || {
        black_box(
            whole_tick_bar_fold(&priced_200k, grouping, &schedule)
                .bar_trades
                .len(),
        );
    });
    measure("count_range_bars_200k", || {
        black_box(count_range_bars(None, &priced_200k, range).0);
    });
    measure("footprint_trade_50k", || {
        black_box(
            ticks_50k
                .iter()
                .filter_map(|tick| footprint_trade(tick, rule))
                .count(),
        );
    });
    measure("volume_profile_50k", || {
        black_box(accumulate_profile(&profile_ticks).total_weight);
    });

    #[cfg(unix)]
    write_flamegraph(payload, &priced_200k, &profile_ticks);
}
