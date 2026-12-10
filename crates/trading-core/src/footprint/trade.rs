//! One wire tick as the footprint trade a bar counts, with the one rule both host paths read ticks by.
//!
//! The MT5-timeframe feed and the tick charts — tick, seconds and range alike — read their ticks
//! through [`footprint_trade`], the rule the EA's own counted pages follow
//! (`FootprintTradeWeight` in `BetterChartsBridge.mq5`), so a bar weighs and sides its trades the same
//! whichever path filled it.

use rust_decimal::Decimal;

use super::{FootprintTick, TickSide};
use crate::protocol::MarketTick;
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

    /// The weight `tick` carries under this weighting, or `None` when the tick is no trade at all.
    ///
    /// [`Self::TradeCount`] weighs every trade it counts [`Decimal::ZERO`]: the trade keeps its price
    /// and side, while the bar it fills counts it as one trade and holds no volume of its own.
    fn weight(self, tick: &MarketTick) -> Option<Decimal> {
        match self {
            Self::RealVolume => positive_decimal(&tick.volume_real).or_else(|| tick_count(tick)),
            Self::TradeCount => counts_as_trade(tick).then_some(Decimal::ZERO),
        }
    }
}

/// The footprint trade `tick` reports, weighed by `weighting`: the price it traded at, what it weighed,
/// and the side it took. `None` when the tick is no trade, or names no price above zero.
///
/// The price is the last price when the broker reports one, else the mid of its bid and ask — a
/// quote-only feed trades between them — and else the bid alone. The side is the one the tick's flags
/// name, else the one the quote rule reads from its own last price against its own bid/ask mid — a last
/// within half a point of its mid names no side, because a feed may report a last that is only the mid
/// rounded to the price's digits — and else none, which leaves the tick rule of
/// [`footprint_rows`](crate::footprint::footprint_rows) to decide.
///
/// A trade [`TradeWeighting::TradeCount`] counts weighs nothing, [`Decimal::ZERO`]: it is still a
/// trade, one the bar it fills counts as such, but it carries no volume of its own, so a bar of them
/// reads as tick volume rather than as the real volume their quote counts would pass for.
pub fn footprint_trade(tick: &MarketTick, weighting: TradeWeighting) -> Option<FootprintTick> {
    let volume = weighting.weight(tick)?;
    Some(FootprintTick {
        time_ms: tick.time_ms,
        price: traded_price(tick)?,
        volume,
        side: trade_side(tick),
    })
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

/// The price the tick traded at: its last price when the broker reports one. A quote-only feed (CFDs,
/// forex) reports none, so its tick trades at the mid of its bid and ask, which moves whichever side
/// re-quotes and so gives the tick rule a change to read; without both quotes the bid stands in.
fn traded_price(tick: &MarketTick) -> Option<Decimal> {
    positive_decimal(&tick.last)
        .or_else(|| mid_price(tick))
        .or_else(|| positive_decimal(&tick.bid))
}

/// The mid of the tick's bid and ask, when it quotes both above zero: the price a quote trades at, and
/// the price the quote rule compares a last price with.
fn mid_price(tick: &MarketTick) -> Option<Decimal> {
    let bid = positive_decimal(&tick.bid)?;
    let ask = positive_decimal(&tick.ask)?;
    Some((bid + ask) / Decimal::TWO)
}

/// The side the tick trades on: the side its flags name, or — when they name none, neither or both —
/// the side the quote rule reads from its own prices.
fn trade_side(tick: &MarketTick) -> TickSide {
    match TickSide::from_flags(tick.flags) {
        TickSide::Unknown => quote_rule_side(tick),
        side => side,
    }
}

/// The side the tick's own last price names against its own bid/ask mid, the quote rule of Lee and
/// Ready: above the mid the trade took the ask, below it the bid.
///
/// The comparison keeps a half point of tolerance around the mid, because a feed may report a last
/// that is its mid rounded to the price's digits — OANDA's "last" is exactly that — and a rounded last
/// sits on the mid or within half of the last digit the price is quoted in, on either side of it. Read
/// strictly, such a last is above its mid on every tick, which names every tick a buy and leaves every
/// delta positive; read with the tolerance it names no side, and the tick rule decides the trade.
///
/// A tick without a last price, or without both a bid and an ask to take a mid from, names no side
/// here.
fn quote_rule_side(tick: &MarketTick) -> TickSide {
    let (Some(last), Some(mid)) = (positive_decimal(&tick.last), mid_price(tick)) else {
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

/// Half of the last digit `price` is quoted in: the distance a last rounded to that digit may sit off
/// its mid.
fn half_point_of(price: Decimal) -> Decimal {
    Decimal::new(1, price.scale()) / Decimal::TWO
}

#[cfg(test)]
#[path = "trade_tests.rs"]
mod tests;
