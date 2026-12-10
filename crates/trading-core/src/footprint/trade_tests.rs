//! The rule both host footprint paths read a wire tick by: what it weighs, and which side it took.

use rust_decimal::Decimal;

use super::{footprint_trade, TradeWeighting};
use crate::footprint::{FootprintTick, TickSide, TICK_FLAG_BUY, TICK_FLAG_SELL};
use crate::protocol::MarketTick;
use crate::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

/// The bid and the ask the quote rule reads a last price against: a mid of 26632.15.
const BID: &str = "26630.8";
const ASK: &str = "26633.5";
/// The time of every tick these tests trade.
const TICK_TIME_MS: i64 = 1_000;

/// The decimal `value` names.
fn dec(value: &str) -> Decimal {
    value.parse().expect("a decimal")
}

/// One tick quoting [`BID`] and [`ASK`] at [`TICK_TIME_MS`], trading `last` as one trade of no real
/// volume and of no side of its own.
fn quoted_tick(last: &str) -> MarketTick {
    MarketTick {
        time_ms: TICK_TIME_MS,
        bid: BID.to_string(),
        ask: ASK.to_string(),
        last: last.to_string(),
        volume: 1,
        volume_real: "0".to_string(),
        flags: 0,
    }
}

#[test]
fn a_last_that_is_its_mid_rounded_to_the_price_digits_names_no_side() {
    // OANDA reports its last as the bid/ask mid rounded to the price's digits: 26632.2 is the mid of
    // 26632.15 rounded up, half a point above it, and no trade of its own.
    let tick = MarketTick {
        flags: TICK_FLAG_BID,
        ..quoted_tick("26632.2")
    };

    assert_eq!(
        footprint_trade(&tick, TradeWeighting::TradeCount),
        Some(FootprintTick {
            time_ms: TICK_TIME_MS,
            price: dec("26632.2"),
            volume: Decimal::ZERO,
            side: TickSide::Unknown,
        }),
        "a rounded last names no side, and the counted trade carries no volume of its own"
    );
}

#[test]
fn a_last_above_the_mid_bought_and_one_below_it_sold() {
    assert_eq!(
        footprint_trade(&quoted_tick(ASK), TradeWeighting::TradeCount).map(|trade| trade.side),
        Some(TickSide::Buy),
        "a last at the ask took it"
    );
    assert_eq!(
        footprint_trade(&quoted_tick(BID), TradeWeighting::TradeCount).map(|trade| trade.side),
        Some(TickSide::Sell),
        "a last at the bid hit it"
    );
}

#[test]
fn the_trade_count_weighting_weighs_every_trade_one_whatever_tick_volume_it_reports() {
    let tick = MarketTick {
        volume: 54,
        flags: TICK_FLAG_BID,
        ..quoted_tick("26632.2")
    };

    assert_eq!(
        footprint_trade(&tick, TradeWeighting::TradeCount).map(|trade| trade.volume),
        Some(Decimal::ZERO),
        "a tick volume of 54 counts quotes, so the trade counts as one and carries no volume"
    );
}

#[test]
fn the_trade_count_weighting_counts_only_the_ticks_that_moved_a_volume_or_the_bid() {
    let ask_only = MarketTick {
        volume: 0,
        flags: TICK_FLAG_ASK,
        ..quoted_tick("26632.2")
    };
    assert!(
        footprint_trade(&ask_only, TradeWeighting::TradeCount).is_none(),
        "a quote that moved nothing but the ask is no trade"
    );

    let counted = MarketTick {
        volume: 7,
        ..quoted_tick("26632.2")
    };
    assert_eq!(
        footprint_trade(&counted, TradeWeighting::TradeCount).map(|trade| trade.volume),
        Some(Decimal::ZERO),
        "a tick that moved a volume is a trade, and a counted trade weighs no volume"
    );
}

#[test]
fn the_real_volume_weighting_weighs_the_volume_the_tick_moved() {
    let real = MarketTick {
        volume_real: "2.5".to_string(),
        ..quoted_tick("26632.2")
    };
    assert_eq!(
        footprint_trade(&real, TradeWeighting::RealVolume).map(|trade| trade.volume),
        Some(dec("2.5")),
        "the real volume the broker reports is the weight"
    );

    let counted = MarketTick {
        volume: 3,
        ..quoted_tick("26632.2")
    };
    assert_eq!(
        footprint_trade(&counted, TradeWeighting::RealVolume).map(|trade| trade.volume),
        Some(dec("3")),
        "a symbol that reports no real volume weighs the tick count it reports"
    );

    let moved_nothing = MarketTick {
        volume: 0,
        ..quoted_tick("26632.2")
    };
    assert!(
        footprint_trade(&moved_nothing, TradeWeighting::RealVolume).is_none(),
        "a tick that moved no volume and no real volume is no trade"
    );
}

#[test]
fn a_flagged_side_wins_over_the_quote_rule() {
    let buy_flagged = MarketTick {
        flags: TICK_FLAG_BUY,
        ..quoted_tick(BID)
    };
    assert_eq!(
        footprint_trade(&buy_flagged, TradeWeighting::TradeCount).map(|trade| trade.side),
        Some(TickSide::Buy),
        "a buy flag names the side even when the last sits below the mid"
    );

    let flagged_both = MarketTick {
        flags: TICK_FLAG_BUY | TICK_FLAG_SELL,
        ..quoted_tick(ASK)
    };
    assert_eq!(
        footprint_trade(&flagged_both, TradeWeighting::TradeCount).map(|trade| trade.side),
        Some(TickSide::Buy),
        "flags naming both sides leave the quote rule to decide"
    );
}
