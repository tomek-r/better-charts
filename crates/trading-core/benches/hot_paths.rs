//! Criterion benchmarks of the decode and fold paths a tick page walks on the bridge.
//!
//! Every measurement runs on synthetic `US100.pro` ticks generated here: 50,000 ticks is one MT5
//! page (about 6.3 MB of JSON) and 200,000 ticks is the four pages a range chart's opening read
//! takes. Nothing here touches the bridge, a mutex or the network, so a run measures the parsing
//! and the folding alone.
//!
//! `cargo bench -p trading-core` runs the whole set. The 50,000 and 200,000 tick groups take ten
//! samples each, which keeps the run well inside a minute.

use std::hint::black_box;
use std::time::Duration;

use criterion::{criterion_group, criterion_main, Criterion};
use rust_decimal::Decimal;
use trading_core::footprint::{footprint_trade, TradeRule, TradeWeighting};
use trading_core::protocol::{
    decode_json, Envelope, MarketTick, MessageType, PriceBasis, QuoteUpdate, RawEnvelope,
    TickHistorySnapshot, TickStream, PROTOCOL_VERSION,
};
use trading_core::quote_sessions::{from_sessions, QuoteSchedule};
use trading_core::tick_bars::{
    count_range_bars, priced_ticks, whole_tick_bar_fold, whole_tick_bar_fold_without_trades,
    whole_tick_bars, PricedTick, RangeSize, TickGrouping,
};
use trading_core::volume_profile::{
    FixedRangeProfileAccumulator, FixedRangeProfileConfig, Tick, TICK_FLAG_ASK, TICK_FLAG_BID,
};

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
/// The identifiers the benchmark envelopes carry.
const REQUEST_ID: &str = "hot-paths-request";
const SESSION_ID: &str = "hot-paths-session";
/// Ticks one MT5 page carries: the page a chart read asks for.
const TICK_PAGE: usize = 50_000;
/// Ticks the four pages of a range chart's opening read carry.
const FOUR_PAGES: usize = 200_000;
/// Ticks of the short stream frame a live read answers.
const STREAM_FRAME_TICKS: usize = 20;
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
/// Whole ticks one N-tick bar groups in the tick-group benchmark.
const TICKS_PER_BAR: u32 = 100;
/// Price levels a fixed-range profile accumulator may hold for the synthetic band.
const PROFILE_MAX_PRICES: usize = 4_096;
/// The 4-byte big-endian length the frame format puts in front of a JSON payload.
const FRAME_LENGTH_BYTES: usize = 4;
/// Samples the 50,000 and 200,000 tick benchmarks take.
const HEAVY_SAMPLE_SIZE: usize = 10;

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

/// The rule every pricing in these benchmarks reads the synthetic ticks by: a bid-built symbol
/// whose candles report a real volume.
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

/// `payload` inside the session envelope the bridge carries it in.
fn envelope(message_type: MessageType, payload: serde_json::Value) -> Envelope {
    Envelope {
        v: PROTOCOL_VERSION,
        message_type,
        id: REQUEST_ID.to_owned(),
        session_id: Some(SESSION_ID.to_owned()),
        sent_at_ms: FIRST_TIME_MS,
        payload,
    }
}

/// `envelope` as the wire frames it: a 4-byte big-endian length, then the envelope's JSON. A
/// reader strips that prefix the way the frame decoder does and hands the rest to [`decode_json`].
fn framed_envelope(envelope: &Envelope) -> Vec<u8> {
    let payload = serde_json::to_vec(envelope).expect("envelope encodes");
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
    framed_envelope(&envelope(
        MessageType::TickHistorySnapshot,
        serde_json::to_value(snapshot).expect("valid snapshot"),
    ))
}

/// One page of 50,000 ticks decoded twice: the envelope, then its payload, which is the path the
/// bridge walks for every page MT5 answers.
fn decode_json_tick_history_50k(criterion: &mut Criterion) {
    let frame = tick_history_frame(&synthetic_ticks(0, TICK_PAGE));
    let payload = payload_of(&frame);
    criterion.bench_function("decode_json_tick_history_50k", |bencher| {
        bencher.iter(|| {
            let envelope: Envelope = decode_json(black_box(payload)).expect("snapshot decodes");
            let value = black_box(envelope.payload);
            let snapshot = serde_json::from_value::<TickHistorySnapshot>(value);
            black_box(snapshot.expect("valid snapshot").ticks.len())
        });
    });
}

/// One page of 50,000 ticks decoded in one pass: the envelope keeps its payload as raw JSON text and
/// deserializes it straight into [`TickHistorySnapshot`], so no `serde_json::Value` tree is built.
fn decode_raw_tick_history_50k(criterion: &mut Criterion) {
    let frame = tick_history_frame(&synthetic_ticks(0, TICK_PAGE));
    let payload = payload_of(&frame);
    criterion.bench_function("decode_raw_tick_history_50k", |bencher| {
        bencher.iter(|| {
            let envelope: RawEnvelope = decode_json(black_box(payload)).expect("snapshot decodes");
            let snapshot = envelope.deserialize_payload::<TickHistorySnapshot>();
            black_box(snapshot.expect("valid snapshot").ticks.len())
        });
    });
}

/// A `tick_stream` frame of [`STREAM_FRAME_TICKS`] ticks, as the EA pushes it.
fn tick_stream_frame() -> Vec<u8> {
    let ticks = synthetic_ticks(0, STREAM_FRAME_TICKS);
    let stream = TickStream {
        symbol: SYMBOL.to_owned(),
        from_ms: ticks.first().map_or(0, |tick| tick.time_ms),
        to_ms: ticks
            .last()
            .map_or(1, |tick| tick.time_ms + MILLISECONDS_PER_TICK),
        tick_size: TICK_SIZE_TEXT.to_owned(),
        ticks,
    };
    framed_envelope(&envelope(
        MessageType::TickStream,
        serde_json::to_value(stream).expect("stream encodes"),
    ))
}

/// One `quote_update` frame of the live feed.
fn quote_update_frame() -> Vec<u8> {
    let quote = QuoteUpdate {
        symbol: SYMBOL.to_owned(),
        time_ms: FIRST_TIME_MS,
        bid: price_text(0),
        ask: price_text(SPREAD_STEPS),
        last: price_text(SPREAD_STEPS / 2),
        volume: 1,
        volume_real: "1.5".to_owned(),
        flags: TICK_FLAG_BID | TICK_FLAG_ASK,
    };
    framed_envelope(&envelope(
        MessageType::QuoteUpdate,
        serde_json::to_value(quote).expect("quote encodes"),
    ))
}

/// One live stream frame of 20 ticks: the same double parse on the short frame the EA pushes.
fn decode_json_tick_stream_20(criterion: &mut Criterion) {
    let frame = tick_stream_frame();
    let payload = payload_of(&frame);
    criterion.bench_function("decode_json_tick_stream_20", |bencher| {
        bencher.iter(|| {
            let envelope: Envelope = decode_json(black_box(payload)).expect("frame decodes");
            let value = black_box(envelope.payload);
            let stream = serde_json::from_value::<TickStream>(value);
            black_box(stream.expect("valid stream").ticks.len())
        });
    });
}

/// The same 20 tick frame decoded in one pass: the payload stays raw JSON text and deserializes
/// straight into [`TickStream`].
fn decode_raw_tick_stream_20(criterion: &mut Criterion) {
    let frame = tick_stream_frame();
    let payload = payload_of(&frame);
    criterion.bench_function("decode_raw_tick_stream_20", |bencher| {
        bencher.iter(|| {
            let envelope: RawEnvelope = decode_json(black_box(payload)).expect("frame decodes");
            let stream = envelope.deserialize_payload::<TickStream>();
            black_box(stream.expect("valid stream").ticks.len())
        });
    });
}

/// One quote update of the live feed, decoded the same way.
fn decode_json_quote_update(criterion: &mut Criterion) {
    let frame = quote_update_frame();
    let payload = payload_of(&frame);
    criterion.bench_function("decode_json_quote_update", |bencher| {
        bencher.iter(|| {
            let envelope: Envelope = decode_json(black_box(payload)).expect("frame decodes");
            let value = black_box(envelope.payload);
            let quote = serde_json::from_value::<QuoteUpdate>(value);
            black_box(quote.expect("valid quote").time_ms)
        });
    });
}

/// The same quote update decoded in one pass, its payload never built into a `serde_json::Value`.
fn decode_raw_quote_update(criterion: &mut Criterion) {
    let frame = quote_update_frame();
    let payload = payload_of(&frame);
    criterion.bench_function("decode_raw_quote_update", |bencher| {
        bencher.iter(|| {
            let envelope: RawEnvelope = decode_json(black_box(payload)).expect("frame decodes");
            let quote = envelope.deserialize_payload::<QuoteUpdate>();
            black_box(quote.expect("valid quote").time_ms)
        });
    });
}

/// The whole range fold of one page and of four: the bars alone, which allocates nothing per
/// trade, against the bars with the trades each folded in.
fn range_bars(criterion: &mut Criterion) {
    let schedule = schedule();
    let grouping = TickGrouping::Range(range_400());
    for (label, count) in [
        ("range_bars_50k", TICK_PAGE),
        ("range_bars_200k", FOUR_PAGES),
    ] {
        let ticks = priced(&synthetic_ticks(0, count));
        criterion.bench_function(&format!("{label}/no_trades"), |bencher| {
            bencher.iter(|| {
                let fold =
                    whole_tick_bar_fold_without_trades(black_box(&ticks), grouping, &schedule);
                black_box(fold.bars.len())
            });
        });
        criterion.bench_function(&format!("{label}/with_trades"), |bencher| {
            bencher.iter(|| {
                let fold = whole_tick_bar_fold(black_box(&ticks), grouping, &schedule);
                black_box((fold.bars.len(), fold.bar_trades.len()))
            });
        });
    }
}

/// Counting the bars of four pages without building them: the walk an older range scroll makes to
/// learn whether it has collected the bars the chart asked for.
fn count_range_bars_200k(criterion: &mut Criterion) {
    let ticks = priced(&synthetic_ticks(0, FOUR_PAGES));
    let range = range_400();
    criterion.bench_function("count_range_bars_200k", |bencher| {
        bencher.iter(|| black_box(count_range_bars(None, black_box(&ticks), range).0));
    });
}

/// One page of 50,000 ticks grouped into hundred-tick bars, the bars alone.
fn whole_tick_bars_50k(criterion: &mut Criterion) {
    let ticks = priced(&synthetic_ticks(0, TICK_PAGE));
    let schedule = schedule();
    criterion.bench_function("whole_tick_bars_50k", |bencher| {
        bencher.iter(|| {
            let bars = whole_tick_bars(
                black_box(&ticks),
                TickGrouping::Ticks(TICKS_PER_BAR),
                &schedule,
            );
            black_box(bars.len())
        });
    });
}

/// One page of 50,000 wire ticks read into footprint trades: the rule every tick-built bar and
/// every counted page of the footprint feed runs.
fn footprint_trade_50k(criterion: &mut Criterion) {
    let ticks = synthetic_ticks(0, TICK_PAGE);
    let rule = trade_rule();
    criterion.bench_function("footprint_trade_50k", |bencher| {
        bencher.iter(|| {
            let trades = ticks
                .iter()
                .filter_map(|tick| footprint_trade(black_box(tick), rule))
                .count();
            black_box(trades)
        });
    });
}

/// One page of 50,000 ticks fed through a fixed-range volume profile accumulator and turned into
/// its histogram: the exact profile every tick profile request walks.
fn volume_profile_50k(criterion: &mut Criterion) {
    let ticks = (0..TICK_PAGE).map(profile_tick).collect::<Vec<_>>();
    let config = FixedRangeProfileConfig {
        tick_size: tick_size(),
        ..FixedRangeProfileConfig::default()
    };
    criterion.bench_function("volume_profile_50k", |bencher| {
        bencher.iter(|| {
            let mut accumulator = FixedRangeProfileAccumulator::new(PROFILE_MAX_PRICES);
            for tick in &ticks {
                accumulator
                    .push(black_box(tick))
                    .expect("the synthetic band fits the accumulator");
            }
            black_box(accumulator.calculate(&config).total_weight)
        });
    });
}

criterion_group! {
    name = page_benches;
    config = Criterion::default()
        .sample_size(HEAVY_SAMPLE_SIZE)
        .warm_up_time(Duration::from_secs(1))
        .measurement_time(Duration::from_secs(2));
    targets =
        decode_json_tick_history_50k,
        decode_raw_tick_history_50k,
        range_bars,
        count_range_bars_200k,
        whole_tick_bars_50k,
        footprint_trade_50k,
        volume_profile_50k
}

criterion_group! {
    name = frame_benches;
    config = Criterion::default();
    targets = decode_json_tick_stream_20,
        decode_raw_tick_stream_20,
        decode_json_quote_update,
        decode_raw_quote_update
}

criterion_main!(page_benches, frame_benches);
