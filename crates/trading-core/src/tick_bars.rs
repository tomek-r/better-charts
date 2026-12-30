//! The bars a chart's tick intervals group, built from raw ticks alone so a
//! host can draw a tick chart without shipping the ticks to the client. A range
//! bar is bounded by price rather than by a count of ticks or a block of
//! seconds: it spans at most a fixed number of ticks of price, and the ranges a
//! tick jumps over get no bar at all, so the chart shows a price gap there.
//!
//! An N-tick bar groups `n` consecutive ticks; a seconds bar groups every tick
//! of one block of its broker day's grid. A read starts mid-stream, so the ticks
//! short of the oldest bar it would draw are held back
//! ([`TickBarHold::oldest_ticks`]) for the page before it, which
//! [`joined_tick_bars`] completes into a whole bar.
//!
//! An N-tick bar never spans a break in the symbol's quote hours
//! ([`QuoteSchedule`]): a history read counts each run of ticks between breaks
//! from its newest tick, so the run's first bar is the short one, while a live
//! fold closes the forming bar when the next tick opens a new session. Seconds
//! and range bars ignore the schedule.
//!
//! Every bar is priced from the price MT5 builds the symbol's bars from
//! ([`PriceBasis`]): the bid of a bid-built symbol, and the last price of a
//! last-built one, whose feed reports its trades on records of their own.
//!
//! Bars come oldest first and their times strictly increase, because the chart
//! library refuses equal times; prices are [`Decimal`]s and are never turned
//! into floats.

use rust_decimal::Decimal;

use crate::footprint::{reports_last_trade, DecimalTick, FootprintTick};
use crate::protocol::{MarketTick, PriceBasis};
use crate::quote_sessions::QuoteSchedule;
use crate::volume_profile::TICK_FLAG_BID;

/// The milliseconds in a second: ticks arrive timed in epoch milliseconds and a
/// bar is timed in epoch seconds.
const MILLISECONDS_PER_SECOND: i64 = 1_000;

/// The seconds of a broker day: a seconds interval's block grid counts from the
/// start of each day.
const SECONDS_PER_DAY: i64 = 86_400;

/// The chart library refuses equal times, so two N-tick bars whose ticks all
/// arrived within one second are drawn a second apart: the times order the bars
/// instead of placing them on the broker's clock. A seconds bar needs none of
/// that, because its block start already is its own.
const MINIMUM_BAR_GAP_SECONDS: i64 = 1;

/// How a chart groups the ticks it reads into bars.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TickGrouping {
    /// One bar per this many ticks.
    Ticks(u32),
    /// One bar per block of this many seconds of the broker day.
    Seconds(u32),
    /// One bar per span of this many of the symbol's tick sizes of price.
    Range(RangeSize),
}

/// A tick a bar can be built from: when it arrived, the price it carries, and
/// the trade a footprint counts for it, if it is one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PricedTick {
    pub time_ms: i64,
    pub price: Decimal,
    /// The trade a footprint counts for this tick, or `None` when the tick
    /// prices a bar but is no trade.
    pub trade: Option<FootprintTick>,
}

/// One bar of a tick chart, timed in the broker's seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TickBar {
    pub time_s: i64,
    pub open: Decimal,
    pub high: Decimal,
    pub low: Decimal,
    pub close: Decimal,
    /// The ticks the bar groups.
    pub volume: u64,
}

/// The newest bar of a series still taking ticks, with the instant of the newest
/// tick it folded in, which tells whether the next tick crosses a break.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FormingBar {
    pub bar: TickBar,
    pub newest_tick_ms: i64,
}

/// The bars a fold builds, with the trades each bar folded in.
///
/// `bar_trades` has one entry per bar, and `bar_trades[i]` holds, oldest first,
/// the trade of every tick folded into `bars[i]`. A tick whose trade is `None`,
/// and a seconds tick of a block older than the newest bar (which the fold
/// ignores) add none.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TickBarFold {
    pub bars: Vec<TickBar>,
    pub bar_trades: Vec<Vec<FootprintTick>>,
}

/// The bars a read builds, and the ticks of the oldest bar it left short.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TickBarHold {
    /// The bars to draw, oldest first, with strictly increasing times.
    pub bars: Vec<TickBar>,
    /// The trades each bar folded in, one entry per bar, as in [`TickBarFold`].
    pub bar_trades: Vec<Vec<FootprintTick>>,
    /// The ticks the read left short of a bar, oldest first, which an older page
    /// completes - or, for a range read, every tick the read took, which an older
    /// page restarts the series from.
    pub oldest_ticks: Vec<PricedTick>,
}

impl TickBarHold {
    /// The hold of a fold's bars and trades with the ticks it keeps for the next page.
    fn holding(fold: TickBarFold, oldest_ticks: Vec<PricedTick>) -> Self {
        Self {
            bars: fold.bars,
            bar_trades: fold.bar_trades,
            oldest_ticks,
        }
    }
}

/// The price a bar can read off a tick, for the price basis MT5 builds the symbol's bars from: the bid
/// of a bid-built symbol, or its last price when the feed quotes no bid, and the last price of a
/// last-built one — of the record that reports a last trade, since the quote record a feed pairs with it
/// carries the previous, stale last and prices no bar.
///
/// A bid-built symbol reads only the records that moved its price ([`prices_a_bid_bar`]), so the
/// last record a last-reporting feed pairs with its quote record prices no bar of that basis either.
pub fn tick_price(tick: &MarketTick, basis: PriceBasis) -> Option<Decimal> {
    match basis {
        PriceBasis::Bid if prices_a_bid_bar(tick) => bid_or_last(tick),
        PriceBasis::Bid => None,
        PriceBasis::Last if reports_last_trade(tick) => price_above_zero(&tick.last),
        PriceBasis::Last => None,
    }
}

/// Whether a tick prices a bar of a bid-built symbol, by the rule [`prices_a_bid_bar_of`] makes of
/// its flags and volume.
fn prices_a_bid_bar(tick: &MarketTick) -> bool {
    prices_a_bid_bar_of(tick.flags, tick.volume)
}

/// Whether a tick whose `flags` name what it changed and that moved `volume` prices a bar of a
/// bid-built symbol: MT5 builds such a symbol's bars from the records that moved the bid, so a record
/// that names what it changed (its flags are set) yet moved neither the bid ([`TICK_FLAG_BID`]) nor a
/// volume prices no bar.
///
/// The last record a last-reporting feed pairs with its quote record is such a one: it carries the
/// unchanged bid, and pricing it would group the update's two records into one bar where the
/// footprint counts its quote record alone as the update's trade. A record whose flags name no change
/// (a synthetic tick, or an older feed's) names nothing to judge, so it prices a bar as it always has.
fn prices_a_bid_bar_of(flags: u32, volume: u64) -> bool {
    if flags == 0 {
        return true;
    }
    volume != 0 || flags & TICK_FLAG_BID != 0
}

/// The bid a tick quotes, or its last price when the feed quotes no bid: an exchange feed quotes none
/// and carries the price on the last price instead.
fn bid_or_last(tick: &MarketTick) -> Option<Decimal> {
    price_above_zero(&tick.bid).or_else(|| price_above_zero(&tick.last))
}

/// The ticks a bar can be built from, in the order the wire delivered them: a tick carrying no price is
/// no tick at all. A kept tick carries the trade `trade_of` reads it as, if it is one: the host passes
/// its reading of a wire tick as a trade.
pub fn priced_ticks(
    ticks: &[MarketTick],
    basis: PriceBasis,
    trade_of: impl Fn(&MarketTick) -> Option<FootprintTick>,
) -> Vec<PricedTick> {
    let mut priced = Vec::with_capacity(ticks.len());
    for tick in ticks {
        if let Some(price) = tick_price(tick, basis) {
            priced.push(PricedTick {
                time_ms: tick.time_ms,
                price,
                trade: trade_of(tick),
            });
        }
    }
    priced
}

/// The tick `tick` prices as a bar tick for `basis`, carrying `trade`: the very tick [`priced_ticks`]
/// builds of the wire tick it was decoded from, with no price parsed back out of wire text.
pub fn priced_tick_from_decimals(
    tick: &DecimalTick,
    basis: PriceBasis,
    trade: Option<FootprintTick>,
) -> Option<PricedTick> {
    let price = tick_price_of_decimals(tick, basis)?;
    Some(PricedTick {
        time_ms: tick.time_ms,
        price,
        trade,
    })
}

/// The price a decoded tick reads for `basis`, by the very rule [`tick_price`] reads a wire tick's:
/// the bid of a bid-built symbol when it prices a bar, else its last price, and the last price of a
/// last-built symbol's record that reports a last trade.
fn tick_price_of_decimals(tick: &DecimalTick, basis: PriceBasis) -> Option<Decimal> {
    match basis {
        PriceBasis::Bid if prices_a_bid_bar_of(tick.flags, tick.volume) => {
            bid_or_last_of_decimals(tick)
        }
        PriceBasis::Bid => None,
        PriceBasis::Last if tick.reports_last_trade() => price_above_zero_of(tick.last),
        PriceBasis::Last => None,
    }
}

/// The bid a decoded tick quotes, or its last price when the feed quotes no bid.
fn bid_or_last_of_decimals(tick: &DecimalTick) -> Option<Decimal> {
    price_above_zero_of(tick.bid).or_else(|| price_above_zero_of(tick.last))
}

/// The bars `ticks` build for `grouping`, whole, with the trades each bar
/// folded in: no tick is held back, so every bar groups its interval's whole
/// count - except an N-tick bar a break closes, which ends on the ticks before
/// the break.
///
/// A read that starts mid-stream holds the ticks short of its oldest bar back
/// ([`held_tick_bars`]); this one is for the ticks a whole window holds, where
/// the oldest bar needs no page before it.
pub fn whole_tick_bar_fold(
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> TickBarFold {
    extend_tick_bar_fold(None, ticks, grouping, schedule)
}

/// The bars `ticks` build for `grouping`, whole, without the trades each bar folded in: the fold
/// [`whole_tick_bar_fold`] builds, leaving `bar_trades` empty, so a caller that reads the bars alone
/// keeps no allocation per trade.
pub fn whole_tick_bar_fold_without_trades(
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> TickBarFold {
    extend_tick_bar_fold_without_trades(None, ticks, grouping, schedule)
}

/// The bars `ticks` build for `grouping`, whole: no tick is held back, so every
/// bar groups its interval's whole count - except an N-tick bar a break closes,
/// which ends on the ticks before the break.
///
/// A read that starts mid-stream holds the ticks short of its oldest bar back
/// ([`held_tick_bars`]); this one is for the ticks a whole window holds, where
/// the oldest bar needs no page before it.
pub fn whole_tick_bars(
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> Vec<TickBar> {
    whole_tick_bar_fold_without_trades(ticks, grouping, schedule).bars
}

/// The bars a series whose newest bar is `forming` becomes once `ticks` - every
/// one of them newer than the ticks that built it - fold in, with the trades the
/// ticks folded in, oldest first: the former forming bar first, extended or
/// closed, then every bar the ticks open, the last of them still forming. A host
/// that reads on after building a series continues it from its forming bar
/// instead of rebuilding every bar from every tick.
///
/// With a forming bar, `bar_trades[0]` holds only the trades from `ticks` that
/// the former forming bar took; its earlier trades are the caller's. With no
/// forming bar the ticks build the series from nothing, as [`whole_tick_bars`]
/// does. A grouping of zero ticks or zero seconds groups nothing, so the series
/// stays as it is.
///
/// The forming bar carries the instant of the newest tick it folded in, so the
/// fold closes it when the first tick of `ticks` opens a quote session
/// (`schedule`): an N-tick bar never spans a break.
pub fn extend_tick_bar_fold(
    forming: Option<FormingBar>,
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> TickBarFold {
    extend_fold(forming, ticks, grouping, schedule, true)
}

/// The bars a series whose newest bar is `forming` becomes once `ticks` fold in, without the trades
/// each bar folded in: [`extend_tick_bar_fold`] leaving `bar_trades` empty, so a caller that reads the
/// bars alone keeps no allocation per trade.
pub fn extend_tick_bar_fold_without_trades(
    forming: Option<FormingBar>,
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> TickBarFold {
    extend_fold(forming, ticks, grouping, schedule, false)
}

/// The bars `forming` then `ticks` build, keeping the trade of every tick folded in only when
/// `collect_trades`: a caller that reads the bars alone builds the same bars and holds no trades.
fn extend_fold(
    forming: Option<FormingBar>,
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
    collect_trades: bool,
) -> TickBarFold {
    match grouping {
        TickGrouping::Ticks(ticks_per_bar) => {
            fold_tick_group_bars(forming, ticks, ticks_per_bar, schedule, collect_trades)
        }
        TickGrouping::Seconds(seconds_per_bar) => fold_second_group_bars_of(
            forming_bar_of(forming),
            ticks,
            i64::from(seconds_per_bar),
            collect_trades,
        ),
        TickGrouping::Range(range) => {
            fold_range_bars(forming_bar_of(forming), ticks, range, collect_trades)
        }
    }
}

/// The bar `forming` built, for the groupings that read no tick instant: only an
/// N-tick bar closes at a break.
fn forming_bar_of(forming: Option<FormingBar>) -> Option<TickBar> {
    forming.map(|forming| forming.bar)
}

/// The bars `ticks` build for `grouping`, the trades each bar folded in, and the
/// ticks held back for the page before them.
///
/// An N-tick read counts every run of ticks a break separates from the run's own
/// newest tick, so the run's first bar is the short one and no bar holds ticks
/// from both sides of the break; a seconds or range read ignores `schedule`.
pub fn held_tick_bars(
    ticks: &[PricedTick],
    grouping: TickGrouping,
    schedule: &QuoteSchedule,
) -> TickBarHold {
    match grouping {
        TickGrouping::Ticks(ticks_per_bar) => held_tick_group_bars(ticks, ticks_per_bar, schedule),
        TickGrouping::Seconds(seconds_per_bar) => held_second_bars(ticks, seconds_per_bar),
        // A range read keeps every tick, since an older page changes where the
        // series starts.
        TickGrouping::Range(range) => {
            let fold = fold_range_bars(None, ticks, range, true);
            TickBarHold::holding(fold, ticks.to_vec())
        }
    }
}

/// The bars a page of `older` ticks puts in front of the bars a chart already
/// draws from `oldest_drawn_time_s`, with the trades each bar folded in, and the
/// ticks still short of a bar.
///
/// The newest of the older ticks complete the oldest bar the chart held short,
/// so every bar added groups its interval's whole count and the chart's first
/// bar joins them without a seam. An N-tick page joins the run of ticks a break
/// bounds on its old side as well, counted from that run's newest tick
/// (`schedule`). A range series has no such seam: it is path-dependent from its
/// oldest tick, so an older page rebuilds the whole series from the joined ticks
/// instead of adding bars in front of them.
pub fn joined_tick_bars(
    older: &[PricedTick],
    held_oldest: &[PricedTick],
    grouping: TickGrouping,
    oldest_drawn_time_s: i64,
    schedule: &QuoteSchedule,
) -> TickBarHold {
    let mut joined_ticks = Vec::with_capacity(older.len() + held_oldest.len());
    joined_ticks.extend_from_slice(older);
    joined_ticks.extend_from_slice(held_oldest);
    match grouping {
        TickGrouping::Range(range) => {
            let fold = fold_range_bars(None, &joined_ticks, range, true);
            TickBarHold::holding(fold, joined_ticks)
        }
        TickGrouping::Ticks(_) | TickGrouping::Seconds(_) => {
            let joined = held_tick_bars(&joined_ticks, grouping, schedule);
            let fold = TickBarFold {
                bars: joined.bars,
                bar_trades: joined.bar_trades,
            };
            let before_chart = match grouping {
                TickGrouping::Seconds(_) => drawn_before(fold, oldest_drawn_time_s),
                _ => timed_before(fold, oldest_drawn_time_s),
            };
            TickBarHold::holding(before_chart, joined.oldest_ticks)
        }
    }
}

/// The price `price` quotes, or none when it is not above zero.
fn price_above_zero_of(price: Decimal) -> Option<Decimal> {
    (price > Decimal::ZERO).then_some(price)
}

/// The price `text` quotes, or none when it does not read as a positive one.
fn price_above_zero(text: &str) -> Option<Decimal> {
    price_above_zero_of(text.parse().ok()?)
}

/// The bar a tick opens: its own price is all of its open, high, low and close,
/// and the one tick it holds is its volume.
fn opened_bar(time_s: i64, price: Decimal) -> TickBar {
    TickBar {
        time_s,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1,
    }
}

/// The bar with one more tick folded into its high, low, close and count.
fn extended_bar(bar: TickBar, price: Decimal) -> TickBar {
    TickBar {
        high: bar.high.max(price),
        low: bar.low.min(price),
        close: price,
        volume: bar.volume + 1,
        ..bar
    }
}

/// The bar `bar` moved `shift_seconds` earlier, to sit before a bar the chart
/// already draws.
fn shifted_earlier(bar: TickBar, shift_seconds: i64) -> TickBar {
    TickBar {
        time_s: bar.time_s - shift_seconds,
        ..bar
    }
}

/// When a bar whose own second is `time_s` is drawn: then, unless the bar before
/// it already has that second.
fn bar_time_after(previous_time_s: Option<i64>, time_s: i64) -> i64 {
    match previous_time_s {
        None => time_s,
        Some(previous_time_s) => time_s.max(previous_time_s + MINIMUM_BAR_GAP_SECONDS),
    }
}

/// Pushes `bar`, timed by the second of its first tick, yet kept at least a
/// second after the bar before it.
fn push_timed_bar(bars: &mut Vec<TickBar>, bar: TickBar) {
    let time_s = bar_time_after(bars.last().map(|last_bar| last_bar.time_s), bar.time_s);
    bars.push(TickBar { time_s, ..bar });
}

/// The broker second an instant of epoch milliseconds falls in.
fn tick_seconds_of(time_ms: i64) -> i64 {
    time_ms.div_euclid(MILLISECONDS_PER_SECOND)
}

/// The start of the `seconds_per_bar` block holding `seconds`, counted from the
/// start of the tick's own broker day: the grid never shifts when older history
/// loads, and a day's last block may be shorter than its interval.
fn block_start_s(seconds: i64, seconds_per_bar: i64) -> i64 {
    let day_start = seconds.div_euclid(SECONDS_PER_DAY) * SECONDS_PER_DAY;
    day_start + (seconds - day_start).div_euclid(seconds_per_bar) * seconds_per_bar
}

/// The start of the block of `seconds_per_bar` seconds that `tick` falls in.
fn block_of(tick: &PricedTick, seconds_per_bar: i64) -> i64 {
    block_start_s(tick_seconds_of(tick.time_ms), seconds_per_bar)
}

/// Records `trade` on the bar at `bar_index`, growing `bar_trades` with empty
/// entries up to it: a tick with no trade records nothing.
fn record_trade(
    bar_trades: &mut Vec<Vec<FootprintTick>>,
    bar_index: usize,
    trade: Option<FootprintTick>,
) {
    let Some(trade) = trade else {
        return;
    };
    if bar_trades.len() <= bar_index {
        bar_trades.resize(bar_index + 1, Vec::new());
    }
    bar_trades[bar_index].push(trade);
}

/// The fold of `bars` with `bar_trades`, grown with empty entries so the trades
/// line up one entry per bar; a fold that collected no trades keeps none.
fn fold_of(
    bars: Vec<TickBar>,
    mut bar_trades: Vec<Vec<FootprintTick>>,
    collect_trades: bool,
) -> TickBarFold {
    if collect_trades {
        bar_trades.resize(bars.len(), Vec::new());
    }
    TickBarFold { bars, bar_trades }
}

/// The fold a grouping of zero leaves: the forming bar alone, holding no trades
/// yet, so the trades still line up one entry per bar - unless the fold collects
/// no trades at all.
fn unfolded(forming: Option<TickBar>, collect_trades: bool) -> TickBarFold {
    let bars: Vec<TickBar> = forming.into_iter().collect();
    let bar_trades = if collect_trades {
        vec![Vec::new(); bars.len()]
    } else {
        Vec::new()
    };
    TickBarFold { bars, bar_trades }
}

/// The N-tick bars `forming` then `ticks` build, oldest first, the last still
/// forming: `forming` takes ticks until it holds a whole bar of `ticks_per_bar`
/// ticks or a quote session opens before the tick, and every tick after that
/// opens a bar of its own. Each tick's trade is recorded on the newest bar once
/// it folds in, while `collect_trades` keeps the trades at all.
fn fold_tick_group_bars(
    forming: Option<FormingBar>,
    ticks: &[PricedTick],
    ticks_per_bar: u32,
    schedule: &QuoteSchedule,
    collect_trades: bool,
) -> TickBarFold {
    if ticks_per_bar == 0 {
        return unfolded(forming_bar_of(forming), collect_trades);
    }
    let whole_bar_volume = u64::from(ticks_per_bar);
    let mut closed_bars = Vec::new();
    let mut bar_trades = Vec::new();
    let mut newest_bar = forming;
    for tick in ticks {
        newest_bar = Some(next_tick_group_bar(
            &mut closed_bars,
            newest_bar,
            *tick,
            whole_bar_volume,
            schedule,
        ));
        if collect_trades {
            record_trade(&mut bar_trades, closed_bars.len(), tick.trade);
        }
    }
    closed_bars.extend(forming_bar_of(newest_bar));
    fold_of(closed_bars, bar_trades, collect_trades)
}

/// The newest N-tick bar once `tick` folds in, with the tick's instant as the
/// newest it folded in: the forming bar extended while it takes the tick, and
/// otherwise closed into `closed_bars` for the bar the tick opens a second after
/// it.
fn next_tick_group_bar(
    closed_bars: &mut Vec<TickBar>,
    forming: Option<FormingBar>,
    tick: PricedTick,
    whole_bar_volume: u64,
    schedule: &QuoteSchedule,
) -> FormingBar {
    let bar = match forming {
        None => opened_bar(tick_seconds_of(tick.time_ms), tick.price),
        Some(forming) if takes_tick(&forming, &tick, whole_bar_volume, schedule) => {
            extended_bar(forming.bar, tick.price)
        }
        Some(forming) => {
            closed_bars.push(forming.bar);
            let time_s = bar_time_after(Some(forming.bar.time_s), tick_seconds_of(tick.time_ms));
            opened_bar(time_s, tick.price)
        }
    };
    FormingBar {
        bar,
        newest_tick_ms: tick.time_ms,
    }
}

/// Whether the forming bar takes `tick` rather than closing for it: it holds
/// fewer than `whole_bar_volume` ticks, and no quote session opens between the
/// newest tick it folded in and this one, so an N-tick bar never spans a break.
fn takes_tick(
    forming: &FormingBar,
    tick: &PricedTick,
    whole_bar_volume: u64,
    schedule: &QuoteSchedule,
) -> bool {
    forming.bar.volume < whole_bar_volume
        && !schedule.opens_between(forming.newest_tick_ms, tick.time_ms)
}

/// The N-tick bars `ticks` build, holding back the ticks of the bar the read
/// leaves short at its old end, and counting every run a break separates from the
/// run's own newest tick.
fn held_tick_group_bars(
    ticks: &[PricedTick],
    ticks_per_bar: u32,
    schedule: &QuoteSchedule,
) -> TickBarHold {
    let group_size = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
    if group_size == 0 {
        return TickBarHold::default();
    }
    let mut runs = break_runs(ticks, schedule).into_iter();
    let mut series = TickBarFold::default();
    let mut oldest_ticks = Vec::new();
    if let Some(oldest_run) = runs.next() {
        let held_count = oldest_run.len() % group_size;
        oldest_ticks = oldest_run[..held_count].to_vec();
        let whole_ticks = &oldest_run[held_count..];
        append_timed_fold(
            &mut series,
            fold_tick_group_bars(None, whole_ticks, ticks_per_bar, schedule, true),
        );
    }
    for run in runs {
        append_timed_fold(
            &mut series,
            newest_counted_fold(run, ticks_per_bar, schedule),
        );
    }
    TickBarHold::holding(series, oldest_ticks)
}

/// The runs `ticks` split into at every quote session that opens between two
/// consecutive ticks, oldest first: no N-tick bar spans a break, so every run is
/// a series of its own. Ticks no break separates make one run, and no ticks make
/// one empty run.
fn break_runs<'ticks>(
    ticks: &'ticks [PricedTick],
    schedule: &QuoteSchedule,
) -> Vec<&'ticks [PricedTick]> {
    let mut runs: Vec<&[PricedTick]> = Vec::new();
    let mut run_start = 0;
    for (index, pair) in ticks.windows(2).enumerate() {
        if schedule.opens_between(pair[0].time_ms, pair[1].time_ms) {
            let break_index = index + 1;
            runs.push(&ticks[run_start..break_index]);
            run_start = break_index;
        }
    }
    runs.push(&ticks[run_start..]);
    runs
}

/// The N-tick bars `run` builds counted from its newest tick, for a run a break
/// bounds on its old side: the ticks left over when the rest groups into whole
/// bars make the run's first bar, and every bar after it holds a whole count. No
/// tick is held back, because the break already bounds the run there.
fn newest_counted_fold(
    run: &[PricedTick],
    ticks_per_bar: u32,
    schedule: &QuoteSchedule,
) -> TickBarFold {
    if ticks_per_bar == 0 {
        return TickBarFold::default();
    }
    let group_size = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
    let short_bar_ticks = run.len() % group_size;
    let (short_ticks, whole_ticks) = run.split_at(short_bar_ticks);
    let mut fold = TickBarFold::default();
    append_timed_fold(
        &mut fold,
        fold_tick_group_bars(None, short_ticks, ticks_per_bar, schedule, true),
    );
    append_timed_fold(
        &mut fold,
        fold_tick_group_bars(None, whole_ticks, ticks_per_bar, schedule, true),
    );
    fold
}

/// Appends `fold`'s bars and the trades each folded in after the ones `series`
/// already holds, every bar timed at least a second after the bar before it: a
/// run's bars keep their own seconds, yet the chart refuses equal times. A fold
/// that collected no trades appends its bars alone.
fn append_timed_fold(series: &mut TickBarFold, fold: TickBarFold) {
    let TickBarFold { bars, bar_trades } = fold;
    let mut trades = bar_trades.into_iter();
    for bar in bars {
        push_timed_bar(&mut series.bars, bar);
        if let Some(trades) = trades.next() {
            series.bar_trades.push(trades);
        }
    }
}

/// The seconds bars `forming` then `ticks` build, oldest first, the last still
/// forming, with the trades each bar folded in: `forming` while the ticks fall in
/// its block, then a bar per block.
fn fold_second_group_bars(
    forming: Option<TickBar>,
    ticks: &[PricedTick],
    seconds_per_bar: i64,
) -> TickBarFold {
    fold_second_group_bars_of(forming, ticks, seconds_per_bar, true)
}

/// The seconds bars `forming` then `ticks` build, oldest first, the last still
/// forming: `forming` while the ticks fall in its block, then a bar per block.
/// A tick of a block older than the newest bar is ignored, and each tick that
/// folds in records its trade on the newest bar while `collect_trades` keeps the
/// trades at all.
fn fold_second_group_bars_of(
    forming: Option<TickBar>,
    ticks: &[PricedTick],
    seconds_per_bar: i64,
    collect_trades: bool,
) -> TickBarFold {
    if seconds_per_bar == 0 {
        return unfolded(forming, collect_trades);
    }
    let mut closed_bars = Vec::new();
    let mut bar_trades = Vec::new();
    let mut newest_bar = forming;
    for tick in ticks {
        let block_start = block_of(tick, seconds_per_bar);
        if let Some(bar) = &newest_bar {
            if block_start < bar.time_s {
                continue;
            }
        }
        newest_bar = Some(next_second_bar(
            &mut closed_bars,
            newest_bar,
            *tick,
            seconds_per_bar,
        ));
        if collect_trades {
            record_trade(&mut bar_trades, closed_bars.len(), tick.trade);
        }
    }
    closed_bars.extend(newest_bar);
    fold_of(closed_bars, bar_trades, collect_trades)
}

/// The newest seconds bar once `tick` folds in: `newest_bar` extended by a tick of
/// its own block, and closed into `closed_bars` by a tick of a newer one, which
/// opens that block's bar. A tick of an older block never reaches here: the fold
/// ignores it.
fn next_second_bar(
    closed_bars: &mut Vec<TickBar>,
    newest_bar: Option<TickBar>,
    tick: PricedTick,
    seconds_per_bar: i64,
) -> TickBar {
    let block_start = block_of(&tick, seconds_per_bar);
    let Some(bar) = newest_bar else {
        return opened_bar(block_start, tick.price);
    };
    if block_start == bar.time_s {
        return extended_bar(bar, tick.price);
    }
    closed_bars.push(bar);
    opened_bar(block_start, tick.price)
}

/// How many of `ticks`'s leading ticks fall in the block of its oldest tick.
fn ticks_in_oldest_block(ticks: &[PricedTick], seconds_per_bar: i64) -> usize {
    let Some(oldest) = ticks.first() else {
        return 0;
    };
    let oldest_block = block_of(oldest, seconds_per_bar);
    ticks
        .iter()
        .position(|tick| block_of(tick, seconds_per_bar) != oldest_block)
        .unwrap_or(ticks.len())
}

/// The seconds bars `ticks` build, holding back the ticks of the block the read
/// starts in: it starts mid-stream, so that block may be short of them.
fn held_second_bars(ticks: &[PricedTick], seconds_per_bar: u32) -> TickBarHold {
    if seconds_per_bar == 0 {
        return TickBarHold::default();
    }
    let seconds_per_bar = i64::from(seconds_per_bar);
    let held_count = ticks_in_oldest_block(ticks, seconds_per_bar);
    let fold = fold_second_group_bars(None, &ticks[held_count..], seconds_per_bar);
    TickBarHold::holding(fold, ticks[..held_count].to_vec())
}

/// `fold` without the bars a chart that already draws from
/// `oldest_drawn_time_s` cannot take: a seconds bar keeps its own second, so one
/// the chart draws from is dropped instead of moved off the grid. The bars
/// strictly increase, so the ones kept are a prefix, and the trades are cut to
/// the same length.
fn drawn_before(mut fold: TickBarFold, oldest_drawn_time_s: i64) -> TickBarFold {
    let kept = fold
        .bars
        .partition_point(|bar| bar.time_s < oldest_drawn_time_s);
    fold.bars.truncate(kept);
    fold.bar_trades.truncate(kept);
    fold
}

/// `fold` timed so the newest of its bars sits just before `next_time_s`, the bar
/// the chart already draws after them: only the bars move, so the trades stay
/// as they are.
fn timed_before(fold: TickBarFold, next_time_s: i64) -> TickBarFold {
    let Some(newest_time_s) = fold.bars.last().map(|bar| bar.time_s) else {
        return fold;
    };
    if newest_time_s < next_time_s {
        return fold;
    }
    let shift_seconds = newest_time_s - next_time_s + MINIMUM_BAR_GAP_SECONDS;
    TickBarFold {
        bars: fold
            .bars
            .into_iter()
            .map(|bar| shifted_earlier(bar, shift_seconds))
            .collect(),
        bar_trades: fold.bar_trades,
    }
}

/// How wide a range bar may grow: `ticks` symbol ticks of `tick_size` each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RangeSize {
    ticks: u32,
    tick_size: Decimal,
}

impl RangeSize {
    /// Builds a range size, or `None` when it could never hold a price move
    /// (`ticks == 0`, or a tick size that is not strictly positive).
    pub fn new(ticks: u32, tick_size: Decimal) -> Option<Self> {
        if ticks == 0 || tick_size <= Decimal::ZERO {
            return None;
        }
        Some(Self { ticks, tick_size })
    }

    /// Widest price distance one bar may cover: `high - low <= span`.
    pub fn span(self) -> Decimal {
        self.tick_size * Decimal::from(self.ticks)
    }
}

/// Builds range bars from chronological ticks.
///
/// A range bar covers at most `range` ticks of price. A tick that would push
/// the forming bar past its span closes that bar on the bound the range
/// reaches - `low + span` on an up break, `high - span` on a down break - and
/// opens the next bar on the last bound it reached. The close sits on the bound
/// because the range, not a tick, ends the bar. The ranges a tick jumps over
/// get no bar at all, because nothing traded there, so the chart shows a price
/// gap between the closed bar and the bar the tick opens. The last bar of the
/// result is the one still forming; no ticks produce no bars.
pub fn range_bars(ticks: &[PricedTick], range: RangeSize) -> Vec<TickBar> {
    fold_range_bars(None, ticks, range, false).bars
}

/// The range bars the ticks whose instants and prices `prices` holds build, oldest first, the last
/// still forming: the very bars [`range_bars`] builds of the ticks those instants and prices came
/// from, since a range bar reads no trade. No prices produce no bars.
pub fn whole_range_bars_from_prices(prices: &[(i64, Decimal)], range: RangeSize) -> Vec<TickBar> {
    let steps = prices.iter().map(column_step);
    fold_range_steps(None, steps, range, false).bars
}

/// The range bars the ticks whose instants and prices `steps` yields build, oldest first, the last
/// still forming: the very bars [`whole_range_bars_from_prices`] builds of the prices a read holds in
/// columns, streamed one at a time so the read keeps no vector of them. No prices produce no bars.
pub fn whole_range_bars_from_iter(
    steps: impl IntoIterator<Item = (i64, Decimal)>,
    range: RangeSize,
) -> Vec<TickBar> {
    let steps = steps.into_iter().map(streamed_step);
    fold_range_steps(None, steps, range, false).bars
}

/// The range bars `ticks` yields build, oldest first, the last still forming, with the trades each
/// bar folded in only while `collect_trades`: the very fold a [`TickGrouping::Range`] read of the
/// ticks builds, streamed one at a time so the read keeps no vector of them.
pub fn whole_range_bar_fold_from_iter(
    ticks: impl IntoIterator<Item = PricedTick>,
    range: RangeSize,
    collect_trades: bool,
) -> TickBarFold {
    fold_range_steps(None, tick_steps(ticks), range, collect_trades)
}

/// The range bars `ticks` yields build, oldest first, the last still forming, handing each trade to
/// `keep_trade` beside the index of the bar it folds into: the very bars
/// [`whole_range_bar_fold_from_iter`] builds, so a caller that keeps the trades of a long series
/// compactly holds no vector of them.
///
/// A trade belongs to the newest bar the walk holds, and a breaking tick's to the bar it opens, so
/// the indexes never go down and a bar without a trade is never named. No ticks build no bar and
/// name none.
pub fn whole_range_bars_with_trades(
    ticks: impl IntoIterator<Item = PricedTick>,
    range: RangeSize,
    keep_trade: impl FnMut(usize, FootprintTick),
) -> Vec<TickBar> {
    walk_range_steps(None, tick_steps(ticks), range, keep_trade)
}

/// How many bars `forming` then `ticks` build as range bars, and the bar the series still holds
/// forming: the very bars [`range_bars`] builds, counted without building a bar, keeping a trade or
/// allocating anything.
///
/// The forming bar carries the second it is drawn at, so counting a series a page at a time from the
/// forming bar one page left is counting the whole series at once.
pub fn count_range_bars(
    forming: Option<TickBar>,
    ticks: &[PricedTick],
    range: RangeSize,
) -> (usize, Option<TickBar>) {
    count_range_steps(forming, ticks.iter().map(RangeStep::of_tick), range)
}

/// How many bars `forming` then the ticks whose instants and prices `prices` holds build as range
/// bars, and the bar the series still holds forming: the very count [`count_range_bars`] makes of
/// the ticks those instants and prices came from, since a range bar reads no trade.
pub fn count_range_bars_from_prices(
    forming: Option<TickBar>,
    prices: &[(i64, Decimal)],
    range: RangeSize,
) -> (usize, Option<TickBar>) {
    count_range_steps(forming, prices.iter().map(RangeStep::of_price), range)
}

/// How many bars `forming` then the ticks whose instants and prices `steps` yields build as range
/// bars, and the bar the series still holds forming: the very count [`count_range_bars_from_prices`]
/// makes of the prices a read holds in columns, streamed one at a time so the read keeps no vector
/// of them.
pub fn count_range_bars_from_iter(
    forming: Option<TickBar>,
    steps: impl IntoIterator<Item = (i64, Decimal)>,
    range: RangeSize,
) -> (usize, Option<TickBar>) {
    count_range_steps(forming, steps.into_iter().map(RangeStep::of_pair), range)
}

/// How many bars `forming` then `steps` build as range bars, and the bar the walk still holds
/// forming: one counter for both the ticks a range read holds and the prices it holds them as.
fn count_range_steps(
    forming: Option<TickBar>,
    steps: impl Iterator<Item = RangeStep>,
    range: RangeSize,
) -> (usize, Option<TickBar>) {
    let span = range.span();
    let mut counter = RangeBarCounter {
        closed_bars: 0,
        newest_closed_time_s: None,
        forming: forming.map(|bar| FormingRangeBar::of_bar(bar, span)),
    };
    for step in steps {
        counter.fold(step, span);
    }
    counter.counted()
}

/// The bars a range walk closes and the bar it holds forming, counted without building the bars it
/// closes: a range series counts from the ticks alone, so counting it needs neither the closed bars
/// nor their trades.
struct RangeBarCounter {
    /// How many bars the walk closed.
    closed_bars: usize,
    /// The second the newest closed bar is drawn at, which the bar after it is timed from.
    newest_closed_time_s: Option<i64>,
    /// The newest bar the walk holds, still forming, with the bounds its span reaches cached beside
    /// it.
    forming: Option<FormingRangeBar>,
}

impl RangeBarCounter {
    /// Folds `step` in: extends the forming bar while `span` holds the step's price, and otherwise
    /// closes that bar on the bound the step breaks it over and opens the next one on the last bound
    /// the step reached.
    fn fold(&mut self, step: RangeStep, span: Decimal) {
        if let Some(closed) = fold_range_step(&mut self.forming, step, span) {
            self.close(closed);
        }
    }

    /// Closes `bar`: counts it and keeps the second it is drawn at, which the bar after it is timed
    /// from.
    fn close(&mut self, bar: TickBar) {
        self.newest_closed_time_s = Some(bar_time_after(self.newest_closed_time_s, bar.time_s));
        self.closed_bars = self.closed_bars.saturating_add(1);
    }

    /// The bars the walk closed, and the bar it still holds forming, timed as the fold times it.
    fn counted(self) -> (usize, Option<TickBar>) {
        let forming = self.forming.map(|forming| TickBar {
            time_s: bar_time_after(self.newest_closed_time_s, forming.bar.time_s),
            ..forming.bar
        });
        (self.closed_bars, forming)
    }
}

/// The range bars `forming` then `ticks` build, oldest first, the last still
/// forming: `forming` extended by every tick its span holds, and closed by the
/// ticks that break it over one or more ranges, which open their own bar on the
/// last bound they reached. A breaking tick records its trade on the bar it
/// opens, while `collect_trades` keeps the trades at all.
fn fold_range_bars(
    forming: Option<TickBar>,
    ticks: &[PricedTick],
    range: RangeSize,
    collect_trades: bool,
) -> TickBarFold {
    let steps = ticks.iter().map(tick_step);
    fold_range_steps(forming, steps, range, collect_trades)
}

/// The range bars `forming` then `steps` build, oldest first, the last still forming, handing the
/// trade of every step's tick to `keep_trade` beside the index of the bar it folds into: the one
/// walk a fold off ticks and a fold off the prices a read holds in columns both read. Every bar
/// is timed by [`push_timed_bar`], the forming one last.
///
/// A trade folds into the newest bar the walk holds, whose index is the count of the bars already
/// closed: the indexes never go down, and a bar without a trade is never named.
fn walk_range_steps(
    forming: Option<TickBar>,
    steps: impl IntoIterator<Item = (RangeStep, Option<FootprintTick>)>,
    range: RangeSize,
    mut keep_trade: impl FnMut(usize, FootprintTick),
) -> Vec<TickBar> {
    let span = range.span();
    let mut closed_bars = Vec::new();
    let mut forming = forming.map(|bar| FormingRangeBar::of_bar(bar, span));
    for (step, trade) in steps {
        if let Some(closed) = fold_range_step(&mut forming, step, span) {
            push_timed_bar(&mut closed_bars, closed);
        }
        if let Some(trade) = trade {
            keep_trade(closed_bars.len(), trade);
        }
    }
    if let Some(newest_bar) = forming.map(|forming| forming.bar) {
        push_timed_bar(&mut closed_bars, newest_bar);
    }
    closed_bars
}

/// The range bars `forming` then `steps` build, oldest first, the last still forming, with the trade
/// of every step's tick recorded on the bar it folds into while `collect_trades` keeps the trades at
/// all: the walk [`walk_range_steps`] makes, folded with the trades it kept.
fn fold_range_steps(
    forming: Option<TickBar>,
    steps: impl IntoIterator<Item = (RangeStep, Option<FootprintTick>)>,
    range: RangeSize,
    collect_trades: bool,
) -> TickBarFold {
    let mut bar_trades = Vec::new();
    let bars = walk_range_steps(forming, steps, range, |bar_index, trade| {
        if collect_trades {
            record_trade(&mut bar_trades, bar_index, Some(trade));
        }
    });
    fold_of(bars, bar_trades, collect_trades)
}

/// One step of a range walk: the instant and the price of a tick, which are all a range bar reads.
///
/// A walk steps on these two alone, so the walk a caller counts or builds off a series of price
/// pairs is the very walk it builds off the ticks those pairs came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct RangeStep {
    time_ms: i64,
    price: Decimal,
}

impl RangeStep {
    /// The step of `tick`, reading no trade.
    fn of_tick(tick: &PricedTick) -> Self {
        Self {
            time_ms: tick.time_ms,
            price: tick.price,
        }
    }

    /// The step of an instant and a price held apart, as a read keeps them in columns.
    fn of_price(&(time_ms, price): &(i64, Decimal)) -> Self {
        Self { time_ms, price }
    }

    /// The step of an instant and a price a read streams, held apart.
    fn of_pair((time_ms, price): (i64, Decimal)) -> Self {
        Self { time_ms, price }
    }
}

/// The walk step of an instant and a price a read holds in columns, with the no trade a range bar
/// reads none of.
fn column_step(price: &(i64, Decimal)) -> (RangeStep, Option<FootprintTick>) {
    (RangeStep::of_price(price), None)
}

/// The walk step of an instant and a price a read streams, with the no trade a range bar reads none
/// of.
fn streamed_step(pair: (i64, Decimal)) -> (RangeStep, Option<FootprintTick>) {
    (RangeStep::of_pair(pair), None)
}

/// The walk step of `tick`, with the trade it carries for a walk that keeps trades.
fn tick_step(tick: &PricedTick) -> (RangeStep, Option<FootprintTick>) {
    (RangeStep::of_tick(tick), tick.trade)
}

/// The walk steps of `ticks`, streamed one at a time, each with the trade it carries for a walk that
/// keeps trades.
fn tick_steps(
    ticks: impl IntoIterator<Item = PricedTick>,
) -> impl Iterator<Item = (RangeStep, Option<FootprintTick>)> {
    ticks.into_iter().map(|tick| tick_step(&tick))
}

/// The forming bar of a range walk, with the bounds its span reaches cached beside it: every step
/// compares its price against those two bounds instead of subtracting the bar's low or its high from
/// it. When a bound overflows `Decimal`, no representable price can cross it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FormingRangeBar {
    /// The newest bar the walk holds, still forming.
    bar: TickBar,
    /// `bar.low + span`, which a price above breaks the bar upwards; `None` where that overflows.
    upper_bound: Option<Decimal>,
    /// `bar.high - span`, which a price below breaks the bar downwards; `None` where that overflows.
    lower_bound: Option<Decimal>,
}

impl FormingRangeBar {
    /// The forming bar `bar` with the bounds its span reaches cached.
    fn of_bar(bar: TickBar, span: Decimal) -> Self {
        Self {
            bar,
            upper_bound: bar.low.checked_add(span),
            lower_bound: bar.high.checked_sub(span),
        }
    }

    /// The forming bar a step opens, whose own price is all of its open, high, low and close.
    fn opened(time_s: i64, price: Decimal, span: Decimal) -> Self {
        Self::of_bar(opened_bar(time_s, price), span)
    }

    /// Folds `step` in: answers the bar the step closes when it breaks the forming bar over its
    /// span, and otherwise extends the forming bar by it.
    fn fold(&mut self, step: RangeStep, span: Decimal) -> Option<TickBar> {
        if self.breaks_upwards(step.price) {
            let (closed, opened) = break_bars_upwards(self.bar, step, span);
            *self = Self::of_bar(opened, span);
            return Some(closed);
        }
        if self.breaks_downwards(step.price) {
            let (closed, opened) = break_bars_downwards(self.bar, step, span);
            *self = Self::of_bar(opened, span);
            return Some(closed);
        }
        self.extend(step.price, span);
        None
    }

    /// Whether `price` leaves the bar upwards: past `bar.low + span`. When `bar.low + span`
    /// overflows `Decimal::MAX`, no representable price can exceed it.
    fn breaks_upwards(&self, price: Decimal) -> bool {
        self.upper_bound.is_some_and(|bound| price > bound)
    }

    /// Whether `price` leaves the bar downwards: below `bar.high - span`. When `bar.high - span`
    /// underflows `Decimal::MIN`, no representable price can fall below it.
    fn breaks_downwards(&self, price: Decimal) -> bool {
        self.lower_bound.is_some_and(|bound| price < bound)
    }

    /// Extends the forming bar by a price its span holds, exactly as [`extended_bar`] does: the price
    /// takes the high where it is above it and the low where it is below it, and the cached
    /// bound of the side it moved follows it.
    fn extend(&mut self, price: Decimal, span: Decimal) {
        if price > self.bar.high {
            self.bar.high = price;
            self.lower_bound = self.bar.high.checked_sub(span);
        }
        if price < self.bar.low {
            self.bar.low = price;
            self.upper_bound = self.bar.low.checked_add(span);
        }
        self.bar.close = price;
        self.bar.volume += 1;
    }
}

/// Folds `step` into the walk's forming bar: the forming bar a step with nothing forming opens, and
/// otherwise the bar the step closes, if it breaks the forming bar over its span.
fn fold_range_step(
    forming: &mut Option<FormingRangeBar>,
    step: RangeStep,
    span: Decimal,
) -> Option<TickBar> {
    if forming.is_none() {
        *forming = Some(FormingRangeBar::opened(
            tick_seconds_of(step.time_ms),
            step.price,
            span,
        ));
        return None;
    }
    forming.as_mut().and_then(|bar| bar.fold(step, span))
}

/// The bar a step that leaves `forming` upwards closes and the bar it opens: the bar closes on its
/// upper bound, and the step opens the next on the last bound it reached. The ranges the step jumps
/// over get no bar at all, because nothing traded there.
fn break_bars_upwards(forming: TickBar, step: RangeStep, span: Decimal) -> (TickBar, TickBar) {
    let first_bound = forming.low + span;
    let opened_bound = last_upper_bound(first_bound, step.price, span);
    (
        close_on_upper_bound(forming, first_bound),
        bar_opened_on_bound(tick_seconds_of(step.time_ms), opened_bound, step.price),
    )
}

/// Mirror of [`break_bars_upwards`] for a step that leaves the forming bar downwards.
fn break_bars_downwards(forming: TickBar, step: RangeStep, span: Decimal) -> (TickBar, TickBar) {
    let first_bound = forming.high - span;
    let opened_bound = last_lower_bound(first_bound, step.price, span);
    (
        close_on_lower_bound(forming, first_bound),
        bar_opened_on_bound(tick_seconds_of(step.time_ms), opened_bound, step.price),
    )
}

/// The last upper bound an up-breaking tick reaches, counted on from the bound its bar closes on a
/// span at a time: the ranges the tick jumps over get no bar at all, because nothing traded there.
fn last_upper_bound(first_bound: Decimal, price: Decimal, span: Decimal) -> Decimal {
    let excess = price - first_bound;
    let steps = (excess / span).ceil() - Decimal::ONE;
    first_bound + span * steps
}

/// Mirror of [`last_upper_bound`] for a tick that breaks downwards.
fn last_lower_bound(first_bound: Decimal, price: Decimal, span: Decimal) -> Decimal {
    let excess = first_bound - price;
    let steps = (excess / span).ceil() - Decimal::ONE;
    first_bound - span * steps
}

/// The bar a breaking tick opens on the bound the range reached: `bound` is its
/// open, the tick's price sets its high, low and close, and the one tick it
/// holds is its volume.
fn bar_opened_on_bound(time_s: i64, bound: Decimal, price: Decimal) -> TickBar {
    TickBar {
        high: bound.max(price),
        low: bound.min(price),
        close: price,
        ..opened_bar(time_s, bound)
    }
}

/// Closes `bar` on `upper_bound`: the range sets both the high and the close.
fn close_on_upper_bound(bar: TickBar, upper_bound: Decimal) -> TickBar {
    TickBar {
        high: upper_bound,
        close: upper_bound,
        ..bar
    }
}

/// Closes `bar` on `lower_bound`: the range sets both the low and the close.
fn close_on_lower_bound(bar: TickBar, lower_bound: Decimal) -> TickBar {
    TickBar {
        low: lower_bound,
        close: lower_bound,
        ..bar
    }
}

#[cfg(test)]
#[path = "tick_bars_tests.rs"]
mod tests;
