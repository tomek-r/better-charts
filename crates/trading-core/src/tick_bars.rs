//! The bars a chart's tick intervals group, built from raw ticks alone so a
//! host can draw a tick chart without shipping the ticks to the client.
//!
//! An N-tick bar groups `n` consecutive ticks; a seconds bar groups every tick
//! of one block of its broker day's grid. A read starts mid-stream, so the ticks
//! short of the oldest bar it would draw are held back
//! ([`TickBarHold::oldest_ticks`]) for the page before it, which
//! [`joined_tick_bars`] completes into a whole bar.
//!
//! Bars come oldest first and their times strictly increase, because the chart
//! library refuses equal times; prices are [`Decimal`]s and are never turned
//! into floats.

use rust_decimal::Decimal;

use crate::protocol::MarketTick;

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
}

/// A tick a bar can be built from: when it arrived, and the price it carries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PricedTick {
    pub time_ms: i64,
    pub price: Decimal,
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

/// The bars a read builds, and the ticks of the oldest bar it left short.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TickBarHold {
    /// The bars to draw, oldest first, with strictly increasing times.
    pub bars: Vec<TickBar>,
    /// The ticks the read left short of a bar, oldest first, which an older page
    /// completes.
    pub oldest_ticks: Vec<PricedTick>,
}

/// The price a bar can read off a tick: its bid, or its last price when the feed
/// quotes no bid.
pub fn tick_price(tick: &MarketTick) -> Option<Decimal> {
    if let Some(bid) = price_above_zero(&tick.bid) {
        return Some(bid);
    }
    // An exchange feed quotes no bid: its trades carry the price on the last
    // price instead.
    price_above_zero(&tick.last)
}

/// The ticks a bar can be built from, in the order the wire delivered them: a
/// tick carrying no price is no tick at all.
pub fn priced_ticks(ticks: &[MarketTick]) -> Vec<PricedTick> {
    let mut priced = Vec::with_capacity(ticks.len());
    for tick in ticks {
        if let Some(price) = tick_price(tick) {
            priced.push(PricedTick {
                time_ms: tick.time_ms,
                price,
            });
        }
    }
    priced
}

/// The bars `ticks` build for `grouping`, whole: no tick is held back, so every
/// bar groups its interval's whole count.
///
/// A read that starts mid-stream holds the ticks short of its oldest bar back
/// ([`held_tick_bars`]); this one is for the ticks a whole range holds, where the
/// oldest bar needs no page before it.
pub fn whole_tick_bars(ticks: &[PricedTick], grouping: TickGrouping) -> Vec<TickBar> {
    match grouping {
        TickGrouping::Ticks(ticks_per_bar) => {
            let ticks_per_bar = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
            if ticks_per_bar == 0 {
                return Vec::new();
            }
            tick_group_bars(ticks, ticks_per_bar)
        }
        TickGrouping::Seconds(seconds_per_bar) => {
            if seconds_per_bar == 0 {
                return Vec::new();
            }
            second_group_bars(ticks, i64::from(seconds_per_bar))
        }
    }
}

/// The bars `ticks` build for `grouping`, and the ticks held back for the page
/// before them.
pub fn held_tick_bars(ticks: &[PricedTick], grouping: TickGrouping) -> TickBarHold {
    match grouping {
        TickGrouping::Ticks(ticks_per_bar) => held_tick_group_bars(ticks, ticks_per_bar),
        TickGrouping::Seconds(seconds_per_bar) => held_second_bars(ticks, seconds_per_bar),
    }
}

/// The bars a page of `older` ticks puts in front of the bars a chart already
/// draws from `oldest_drawn_time_s`, and the ticks still short of a bar.
///
/// The newest of the older ticks complete the oldest bar the chart held short,
/// so every bar added groups its interval's whole count and the chart's first
/// bar joins them without a seam.
pub fn joined_tick_bars(
    older: &[PricedTick],
    held_oldest: &[PricedTick],
    grouping: TickGrouping,
    oldest_drawn_time_s: i64,
) -> TickBarHold {
    let mut joined_ticks = Vec::with_capacity(older.len() + held_oldest.len());
    joined_ticks.extend_from_slice(older);
    joined_ticks.extend_from_slice(held_oldest);
    let joined = held_tick_bars(&joined_ticks, grouping);
    let bars = match grouping {
        TickGrouping::Seconds(_) => drawn_before(joined.bars, oldest_drawn_time_s),
        TickGrouping::Ticks(_) => timed_before(joined.bars, oldest_drawn_time_s),
    };
    TickBarHold {
        bars,
        oldest_ticks: joined.oldest_ticks,
    }
}

/// The price `text` quotes, or none when it does not read as a positive one.
fn price_above_zero(text: &str) -> Option<Decimal> {
    let price: Decimal = text.parse().ok()?;
    (price > Decimal::ZERO).then_some(price)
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

/// The bar one group of ticks forms: opened on its first tick's own second,
/// timed after `previous_time_s` so the bar before it does not share that
/// second.
fn tick_group_bar(group: &[PricedTick], previous_time_s: Option<i64>) -> Option<TickBar> {
    let (first, rest) = group.split_first()?;
    let time_s = bar_time_after(previous_time_s, tick_seconds_of(first.time_ms));
    let mut bar = opened_bar(time_s, first.price);
    for tick in rest {
        bar = extended_bar(bar, tick.price);
    }
    Some(bar)
}

/// The N-tick bars `ticks` build, each timed so the one before it does not share
/// its second.
fn tick_group_bars(ticks: &[PricedTick], ticks_per_bar: usize) -> Vec<TickBar> {
    let mut bars = Vec::new();
    let mut previous_time_s = None;
    for group in ticks.chunks(ticks_per_bar) {
        let Some(bar) = tick_group_bar(group, previous_time_s) else {
            continue;
        };
        previous_time_s = Some(bar.time_s);
        bars.push(bar);
    }
    bars
}

/// The N-tick bars `ticks` build, holding back the ticks of the bar the read
/// leaves short at its old end.
fn held_tick_group_bars(ticks: &[PricedTick], ticks_per_bar: u32) -> TickBarHold {
    let ticks_per_bar = usize::try_from(ticks_per_bar).unwrap_or(usize::MAX);
    if ticks_per_bar == 0 {
        return TickBarHold::default();
    }
    let held_count = ticks.len() % ticks_per_bar;
    TickBarHold {
        bars: tick_group_bars(&ticks[held_count..], ticks_per_bar),
        oldest_ticks: ticks[..held_count].to_vec(),
    }
}

/// The seconds bars `ticks` build on the block grid of `seconds_per_bar`
/// seconds: one bar per block, opened by its block start.
fn second_group_bars(ticks: &[PricedTick], seconds_per_bar: i64) -> Vec<TickBar> {
    let mut closed_bars: Vec<TickBar> = Vec::new();
    let mut newest_bar: Option<TickBar> = None;
    for tick in ticks {
        let block_start = block_start_s(tick_seconds_of(tick.time_ms), seconds_per_bar);
        newest_bar = match newest_bar.take() {
            None => Some(opened_bar(block_start, tick.price)),
            Some(bar) if block_start == bar.time_s => Some(extended_bar(bar, tick.price)),
            // A tick of a block older than the newest bar would rewrite history,
            // so it is dropped.
            Some(bar) if block_start < bar.time_s => Some(bar),
            Some(bar) => {
                closed_bars.push(bar);
                Some(opened_bar(block_start, tick.price))
            }
        };
    }
    closed_bars.extend(newest_bar);
    closed_bars
}

/// How many of `ticks`'s leading ticks fall in the block of its oldest tick.
fn ticks_in_oldest_block(ticks: &[PricedTick], seconds_per_bar: i64) -> usize {
    let Some(oldest) = ticks.first() else {
        return 0;
    };
    let oldest_block = block_start_s(tick_seconds_of(oldest.time_ms), seconds_per_bar);
    for (index, tick) in ticks.iter().enumerate() {
        if block_start_s(tick_seconds_of(tick.time_ms), seconds_per_bar) != oldest_block {
            return index;
        }
    }
    ticks.len()
}

/// The seconds bars `ticks` build, holding back the ticks of the block the read
/// starts in: it starts mid-stream, so that block may be short of them.
fn held_second_bars(ticks: &[PricedTick], seconds_per_bar: u32) -> TickBarHold {
    if seconds_per_bar == 0 {
        return TickBarHold::default();
    }
    let seconds_per_bar = i64::from(seconds_per_bar);
    let held_count = ticks_in_oldest_block(ticks, seconds_per_bar);
    TickBarHold {
        bars: second_group_bars(&ticks[held_count..], seconds_per_bar),
        oldest_ticks: ticks[..held_count].to_vec(),
    }
}

/// `bars` without the ones a chart that already draws from
/// `oldest_drawn_time_s` cannot take: a seconds bar keeps its own second, so one
/// the chart draws from is dropped instead of moved off the grid.
fn drawn_before(mut bars: Vec<TickBar>, oldest_drawn_time_s: i64) -> Vec<TickBar> {
    bars.retain(|bar| bar.time_s < oldest_drawn_time_s);
    bars
}

/// `bars` timed so the newest of them sits just before `next_time_s`, the bar the
/// chart already draws after them.
fn timed_before(bars: Vec<TickBar>, next_time_s: i64) -> Vec<TickBar> {
    let Some(newest_time_s) = bars.last().map(|bar| bar.time_s) else {
        return bars;
    };
    if newest_time_s < next_time_s {
        return bars;
    }
    let shift_seconds = newest_time_s - next_time_s + MINIMUM_BAR_GAP_SECONDS;
    bars.into_iter()
        .map(|bar| shifted_earlier(bar, shift_seconds))
        .collect()
}

#[cfg(test)]
#[path = "tick_bars_tests.rs"]
mod tests;
