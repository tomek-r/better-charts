//! One wire tick as the footprint trade a bar counts, with the one rule both host paths read ticks by.
//!
//! The MT5-timeframe feed and the tick charts — tick, seconds and range alike — read their ticks
//! through [`footprint_trade`], the rule the EA's own counted pages follow
//! (`FootprintTradeWeight` in `BetterChartsBridge.mq5`), so a bar weighs and sides its trades the same
//! whichever path filled it.
//!
//! # The price MT5 builds a symbol's bars from
//!
//! MT5 builds a symbol's bars from one price, and [`PriceBasis`] names which; the trade a tick reports
//! is the one that moved it.
//!
//! * From the **last** price, for a feed that reports its trades — an index, a stock or a future, for
//!   example OANDA's US100. Such a feed sends each price update as two records at the same millisecond:
//!   a quote record, whose flags name the bid or the ask that changed while its last still carries the
//!   previous one, and a last record, flagged [`TICK_FLAG_LAST`](super::TICK_FLAG_LAST), carrying the
//!   new last price. Only a record that reports a last trade counts, and it trades at that last price.
//!   A record may also carry bid, ask and last together.
//! * From the **bid**, for most forex and many CFD feeds. Their quotes carry no last price of their
//!   own: a record that moved a volume or the bid counts, and it trades at the bid — the price MT5
//!   builds such a symbol's bars from — or at the last price when the feed quotes no bid.
//!
//! # The weight and the side of a trade
//!
//! The weighting ([`TradeWeighting`]) and the side rules are the same whichever basis names the trades:
//! a trade weighs the volume it moved or counts as one trade, and its side is the one its flags name,
//! else the one the quote rule reads from its own last price against its own bid/ask mid, else the
//! tick rule's.

use rust_decimal::Decimal;

use super::{FootprintTick, TickSide, TICK_FLAG_BUY, TICK_FLAG_LAST, TICK_FLAG_SELL};
use crate::protocol::{MarketTick, PriceBasis};
use crate::volume_profile::TICK_FLAG_BID;

/// What one tick weighs in a footprint: the volume it moved, or the single trade it counts as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TradeWeighting {
    /// The tick weighs the volume it moved: the real volume the broker reports, or its tick count when
    /// it reports no real volume.
    RealVolume,
    /// The tick weighs one trade, however much volume it reports: a tick volume counts the quotes that
    /// moved a price, not the lots that traded.
    ///
    /// A counted trade weighs [`Decimal::ZERO`], the engine's convention: a zero-volume trade counts
    /// as one trade, so a bar of them counts each of its trades once and reads as
    /// `FootprintVolume::Ticks` rather than as real volume.
    TradeCount,
}

impl TradeWeighting {
    /// The weighting of a feed whose candles do, or do not, report a real volume.
    pub fn of_real_volume(reports_real_volume: bool) -> Self {
        if reports_real_volume {
            Self::RealVolume
        } else {
            Self::TradeCount
        }
    }

    /// The weight `tick` carries under this weighting, or `None` when the record moved nothing it can
    /// weigh.
    ///
    /// [`Self::TradeCount`] weighs every trade it counts [`Decimal::ZERO`]: the trade keeps its price
    /// and side, while the bar it fills counts it as one trade and holds no volume of its own.
    fn weight<T: FootprintFields>(self, tick: &T) -> Option<Decimal> {
        match self {
            Self::RealVolume => tick.volume_real().or_else(|| tick_count(tick.volume())),
            Self::TradeCount => Some(Decimal::ZERO),
        }
    }
}

/// How a footprint reads a wire tick: what the trade weighs ([`TradeWeighting`]), and the price MT5
/// builds its symbol's bars from ([`PriceBasis`]), which decides the records that count and the price
/// they trade at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TradeRule {
    pub weighting: TradeWeighting,
    pub basis: PriceBasis,
}

impl TradeRule {
    /// The weight `tick` carries under this rule, or `None` when the record is no trade of this feed.
    fn weight<T: FootprintFields>(self, tick: &T) -> Option<Decimal> {
        if !trade_eligible(self, tick.flags(), tick.volume()) {
            return None;
        }
        self.weighting.weight(tick)
    }

    /// The price the tick traded at: the last price MT5 builds a last-built symbol's bars from, and the
    /// bid of a bid-built one, which stands in the last price when the feed quotes no bid.
    fn traded_price<T: FootprintFields>(self, tick: &T) -> Option<Decimal> {
        match self.basis {
            PriceBasis::Last => tick.last(),
            PriceBasis::Bid => tick.bid().or_else(|| tick.last()),
        }
    }
}

/// A wire tick decoded for a footprint: the prices and volume the rule reads as decimals, with no
/// wire text left to parse.
///
/// The tick store decodes its raw ticks straight into this shape, so pricing a page of stored ticks
/// never writes a price or a volume back out as text and parses it again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DecimalTick {
    pub time_ms: i64,
    pub bid: Decimal,
    pub ask: Decimal,
    pub last: Decimal,
    pub volume: u64,
    pub volume_real: Decimal,
    pub flags: u32,
}

impl DecimalTick {
    /// Whether the decoded tick reports a last trade, by the very test [`reports_last_trade`] makes of
    /// a wire tick.
    pub fn reports_last_trade(&self) -> bool {
        reports_last_trade_of(self.flags, self.volume)
    }
}

/// The fields a footprint rule reads off a tick, each price and real volume already above zero or
/// `None` when the tick names none: a field the rule never reads is never parsed off a wire tick.
trait FootprintFields {
    fn time_ms(&self) -> i64;
    fn flags(&self) -> u32;
    fn volume(&self) -> u64;
    fn volume_real(&self) -> Option<Decimal>;
    fn bid(&self) -> Option<Decimal>;
    fn ask(&self) -> Option<Decimal>;
    fn last(&self) -> Option<Decimal>;
}

impl FootprintFields for MarketTick {
    fn time_ms(&self) -> i64 {
        self.time_ms
    }

    fn flags(&self) -> u32 {
        self.flags
    }

    fn volume(&self) -> u64 {
        self.volume
    }

    fn volume_real(&self) -> Option<Decimal> {
        positive_decimal(&self.volume_real)
    }

    fn bid(&self) -> Option<Decimal> {
        positive_decimal(&self.bid)
    }

    fn ask(&self) -> Option<Decimal> {
        positive_decimal(&self.ask)
    }

    fn last(&self) -> Option<Decimal> {
        positive_decimal(&self.last)
    }
}

impl FootprintFields for DecimalTick {
    fn time_ms(&self) -> i64 {
        self.time_ms
    }

    fn flags(&self) -> u32 {
        self.flags
    }

    fn volume(&self) -> u64 {
        self.volume
    }

    fn volume_real(&self) -> Option<Decimal> {
        positive(self.volume_real)
    }

    fn bid(&self) -> Option<Decimal> {
        positive(self.bid)
    }

    fn ask(&self) -> Option<Decimal> {
        positive(self.ask)
    }

    fn last(&self) -> Option<Decimal> {
        positive(self.last)
    }
}

/// The footprint trade `tick` reports under `rule`: the price MT5 builds its symbol's bars from, what
/// the trade weighed, and the side it took. `None` when the tick is no trade, or names no price above
/// zero.
///
/// The side is the one the tick's flags name, else the one the quote rule reads from its own last price
/// against its own bid/ask mid — a last within half a point of its mid names no side, because a feed may
/// report a last that is only the mid rounded to the price's digits — and else none, which leaves the
/// tick rule of [`footprint_rows`](crate::footprint::footprint_rows) to decide.
///
/// A trade [`TradeWeighting::TradeCount`] counts weighs nothing, [`Decimal::ZERO`]: it is still a
/// trade, one the bar it fills counts as such, but it carries no volume of its own, so a bar of them
/// reads as tick volume rather than as the real volume their quote counts would pass for.
pub fn footprint_trade(tick: &MarketTick, rule: TradeRule) -> Option<FootprintTick> {
    footprint_trade_of(tick, rule)
}

/// The footprint trade `tick` reports under `rule`, read from a tick the store already decoded into
/// decimals: the very trade [`footprint_trade`] reads of the wire tick, with no price or volume parsed
/// back out of wire text.
pub fn footprint_trade_decimals(tick: &DecimalTick, rule: TradeRule) -> Option<FootprintTick> {
    footprint_trade_of(tick, rule)
}

/// The one footprint rule both a wire tick and a decoded tick are read by.
fn footprint_trade_of<T: FootprintFields>(tick: &T, rule: TradeRule) -> Option<FootprintTick> {
    let volume = rule.weight(tick)?;
    let traded_price = rule.traded_price(tick)?;
    Some(FootprintTick {
        time_ms: tick.time_ms(),
        price: traded_price,
        volume,
        side: trade_side_with_traded(tick, rule.basis, traded_price),
    })
}

/// Whether the record reports a last trade: MT5 flags the record that moved the last price, a trade
/// record carries the volume it moved, and a feed that reports its trades often flags the side they
/// took.
pub fn reports_last_trade(tick: &MarketTick) -> bool {
    reports_last_trade_of(tick.flags, tick.volume)
}

/// Whether a tick with `flags` and `volume` reports a last trade: the test [`reports_last_trade`]
/// makes of a wire tick, on the fields alone.
fn reports_last_trade_of(flags: u32, volume: u64) -> bool {
    flags & TICK_FLAG_LAST != 0
        || volume != 0
        || flags & TICK_FLAG_BUY != 0
        || flags & TICK_FLAG_SELL != 0
}

/// Whether a tick with `flags` and `volume` is one of the feed's trades: only a record that reports a
/// last trade moves a last-built symbol's price, while a bid-built feed counts the ticks its weighting
/// weighs — MT5 counts a tick that moved a volume or the bid, so a bid-built quote that moved only the
/// ask or the last price is no trade.
fn trade_eligible(rule: TradeRule, flags: u32, volume: u64) -> bool {
    match (rule.basis, rule.weighting) {
        (PriceBasis::Last, _) => reports_last_trade_of(flags, volume),
        (PriceBasis::Bid, TradeWeighting::TradeCount) => counts_as_trade(flags, volume),
        (PriceBasis::Bid, TradeWeighting::RealVolume) => true,
    }
}

/// Whether a tick with `flags` and `volume` moved a volume or the bid.
fn counts_as_trade(flags: u32, volume: u64) -> bool {
    volume != 0 || flags & TICK_FLAG_BID != 0
}

/// `value` as a decimal above zero; `None` when it is not one.
fn positive(value: Decimal) -> Option<Decimal> {
    (value > Decimal::ZERO).then_some(value)
}

/// `text` as a decimal above zero; `None` when the wire text is not one.
fn positive_decimal(text: &str) -> Option<Decimal> {
    positive(text.parse::<Decimal>().ok()?)
}

/// The tick count a tick that moved `volume` weighs as its volume, or `None` when it moved none.
fn tick_count(volume: u64) -> Option<Decimal> {
    if volume == 0 {
        return None;
    }
    Some(Decimal::from(volume))
}

/// The side a tick with `flags` takes: the side its flags name, else the side `quote_side` reads.
fn side_from_flags_or_quote(flags: u32, quote_side: impl FnOnce() -> TickSide) -> TickSide {
    match TickSide::from_flags(flags) {
        TickSide::Unknown => quote_side(),
        side => side,
    }
}

/// The side the tick trades on, with the price it traded at read already: the side its flags name,
/// or — when they name none, neither or both — the side the quote rule reads. A last-built symbol
/// trades at its own last price, so reading it once here is what keeps the price from being parsed a
/// second time for the side.
fn trade_side_with_traded<T: FootprintFields>(
    tick: &T,
    basis: PriceBasis,
    traded_price: Decimal,
) -> TickSide {
    side_from_flags_or_quote(tick.flags(), || {
        quote_rule_side_of_decimals(tick, basis, traded_price)
    })
}

/// The side the quote rule reads for a tick whose traded price `traded_price` is read already: a
/// last-built symbol trades at its own last price, so the rule compares that price instead of reading
/// the wire text again, while a bid-built symbol trades at its bid, which says nothing of the last
/// price the rule compares, so its own prices name its side.
fn quote_rule_side_of_decimals<T: FootprintFields>(
    tick: &T,
    basis: PriceBasis,
    traded_price: Decimal,
) -> TickSide {
    match basis {
        PriceBasis::Last => quote_rule_side_of_last(tick, traded_price),
        PriceBasis::Bid => quote_rule_side(tick),
    }
}

/// The side the tick's own last price names against its own bid/ask mid: the quote rule of
/// [`quote_rule_side_of_last`].
///
/// A tick without a last price names no side here.
fn quote_rule_side<T: FootprintFields>(tick: &T) -> TickSide {
    let Some(last) = tick.last() else {
        return TickSide::Unknown;
    };
    quote_rule_side_of_last(tick, last)
}

/// The side the last price `last` names against the tick's own bid/ask mid, the quote rule of Lee and
/// Ready: above the mid the trade took the ask, below it the bid.
///
/// The comparison keeps a half point of tolerance around the mid, because a feed may report a last
/// that is its mid rounded to the price's digits — OANDA's "last" is exactly that — and a rounded last
/// sits on the mid or within half of the last digit the price is quoted in, on either side of it. Read
/// strictly, such a last is above its mid on every tick, which names every tick a buy and leaves every
/// delta positive; read with the tolerance it names no side, and the tick rule decides the trade.
///
/// A tick without both a bid and an ask to take a mid from names no side here.
fn quote_rule_side_of_last<T: FootprintFields>(tick: &T, last: Decimal) -> TickSide {
    let Some(mid) = mid_price(tick) else {
        return TickSide::Unknown;
    };
    let half_point = half_point_of(last);
    if last - mid > half_point {
        return TickSide::Buy;
    }
    if mid - last > half_point {
        return TickSide::Sell;
    }
    TickSide::Unknown
}

/// The mid of the tick's bid and ask, when it quotes both above zero: the price a quote trades through,
/// and the price the quote rule compares a last price with.
fn mid_price<T: FootprintFields>(tick: &T) -> Option<Decimal> {
    let bid = tick.bid()?;
    let ask = tick.ask()?;
    Some((bid + ask) / Decimal::TWO)
}

/// Half of the last digit `price` is quoted in: the distance a last rounded to that digit may sit off
/// its mid.
fn half_point_of(price: Decimal) -> Decimal {
    Decimal::new(1, price.scale()) / Decimal::TWO
}

#[cfg(test)]
#[path = "trade_tests.rs"]
mod tests;
