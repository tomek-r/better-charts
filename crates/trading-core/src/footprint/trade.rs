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
    fn weight(self, tick: &MarketTick) -> Option<Decimal> {
        match self {
            Self::RealVolume => positive_decimal(&tick.volume_real).or_else(|| tick_count(tick)),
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
    fn weight(self, tick: &MarketTick) -> Option<Decimal> {
        if !self.trades(tick) {
            return None;
        }
        self.weighting.weight(tick)
    }

    /// Whether the record is one of the feed's trades at all: only a record that reports a last trade
    /// moves a last-built symbol's price, while a bid-built feed counts the ticks its weighting weighs
    /// — MT5 counts a tick that moved a volume or the bid, so a bid-built quote that moved only the ask
    /// or the last price is no trade.
    fn trades(self, tick: &MarketTick) -> bool {
        match (self.basis, self.weighting) {
            (PriceBasis::Last, _) => reports_last_trade(tick),
            (PriceBasis::Bid, TradeWeighting::TradeCount) => counts_as_trade(tick),
            (PriceBasis::Bid, TradeWeighting::RealVolume) => true,
        }
    }

    /// The price the tick traded at: the last price MT5 builds a last-built symbol's bars from, and the
    /// bid of a bid-built one, which stands in the last price when the feed quotes no bid.
    fn traded_price(self, tick: &MarketTick) -> Option<Decimal> {
        match self.basis {
            PriceBasis::Last => positive_decimal(&tick.last),
            PriceBasis::Bid => positive_decimal(&tick.bid).or_else(|| positive_decimal(&tick.last)),
        }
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
    let volume = rule.weight(tick)?;
    let traded_price = rule.traded_price(tick)?;
    Some(FootprintTick {
        time_ms: tick.time_ms,
        price: traded_price,
        volume,
        side: trade_side_with_traded(tick, rule.basis, traded_price),
    })
}

/// Whether the record reports a last trade: MT5 flags the record that moved the last price, a trade
/// record carries the volume it moved, and a feed that reports its trades often flags the side they
/// took.
pub fn reports_last_trade(tick: &MarketTick) -> bool {
    tick.flags & TICK_FLAG_LAST != 0
        || tick.volume != 0
        || tick.flags & TICK_FLAG_BUY != 0
        || tick.flags & TICK_FLAG_SELL != 0
}

/// `value` as a decimal above zero; `None` when the wire text is not one.
fn positive_decimal(value: &str) -> Option<Decimal> {
    let decimal = value.parse::<Decimal>().ok()?;
    (decimal > Decimal::ZERO).then_some(decimal)
}

/// The tick count a tick weighs as its volume, or `None` when the wire reports none.
fn tick_count(tick: &MarketTick) -> Option<Decimal> {
    if tick.volume == 0 {
        return None;
    }
    Some(Decimal::from(tick.volume))
}

/// Whether a tick of a feed that reports no real volume is one of its trades: MT5 counts a tick that
/// moved a volume, or the bid, as one, so a quote that moved only the ask or the last price is no
/// trade.
fn counts_as_trade(tick: &MarketTick) -> bool {
    tick.volume != 0 || tick.flags & TICK_FLAG_BID != 0
}

/// The side the tick trades on, with the price it traded at read already: the side its flags name,
/// or — when they name none, neither or both — the side the quote rule reads. A last-built symbol
/// trades at its own last price, so reading it once here is what keeps the price from being parsed a
/// second time for the side.
fn trade_side_with_traded(tick: &MarketTick, basis: PriceBasis, traded_price: Decimal) -> TickSide {
    match TickSide::from_flags(tick.flags) {
        TickSide::Unknown => quote_rule_side_with_traded(tick, basis, traded_price),
        side => side,
    }
}

/// The side the tick trades on: the side its flags name, or — when they name none, neither or both —
/// the side the quote rule reads from its own prices.
fn trade_side(tick: &MarketTick) -> TickSide {
    match TickSide::from_flags(tick.flags) {
        TickSide::Unknown => quote_rule_side(tick),
        side => side,
    }
}

/// The side the quote rule reads for a tick whose traded price `traded_price` is read already: a
/// last-built symbol trades at its own last price, so the rule compares that price instead of reading
/// the wire text again, while a bid-built symbol trades at its bid, which says nothing of the last
/// price the rule compares, so its flags and its own prices name its side.
fn quote_rule_side_with_traded(
    tick: &MarketTick,
    basis: PriceBasis,
    traded_price: Decimal,
) -> TickSide {
    match basis {
        PriceBasis::Last => quote_rule_side_of_last(tick, traded_price),
        PriceBasis::Bid => trade_side(tick),
    }
}

/// The side the tick's own last price names against its own bid/ask mid: the quote rule of
/// [`quote_rule_side_of_last`], reading the last price off the tick's wire text.
///
/// A tick without a last price names no side here.
fn quote_rule_side(tick: &MarketTick) -> TickSide {
    let Some(last) = positive_decimal(&tick.last) else {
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
fn quote_rule_side_of_last(tick: &MarketTick, last: Decimal) -> TickSide {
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
fn mid_price(tick: &MarketTick) -> Option<Decimal> {
    let bid = positive_decimal(&tick.bid)?;
    let ask = positive_decimal(&tick.ask)?;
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
