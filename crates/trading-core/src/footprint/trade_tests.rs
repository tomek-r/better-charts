//! The rule both host footprint paths read a wire tick by: which records trade, at which price, what
//! they weigh, and which side they took.

use rust_decimal::Decimal;

use super::{
    footprint_trade, footprint_trade_decimals, reports_last_trade, DecimalTick, TradeRule,
    TradeWeighting,
};
use crate::footprint::{FootprintTick, TickSide, TICK_FLAG_BUY, TICK_FLAG_LAST, TICK_FLAG_SELL};
use crate::protocol::{MarketTick, PriceBasis};
use crate::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

/// The bid and the ask the quote rule reads a last price against: a mid of 26632.15.
const BID: &str = "26630.8";
const ASK: &str = "26633.5";
/// The time of every tick these tests trade.
const TICK_TIME_MS: i64 = 1_000;

/// MT5's `TICK_FLAG_VOLUME`: the record moved a volume.
const TICK_FLAG_VOLUME: u32 = 16;

/// The flags of the quote record a feed opens each price update with: the bid and the ask moved.
const QUOTE_RECORD_FLAGS: u32 = TICK_FLAG_BID | TICK_FLAG_ASK;
/// The bid and the ask of a paired price update, and their mid of 26656.3.
const PAIRED_BID: &str = "26654.8";
const PAIRED_ASK: &str = "26657.8";
/// The last price the update before it traded at, which the quote record still carries.
const STALE_LAST: &str = "26656.5";
/// The last price the update itself traded at.
const TRADED_LAST: &str = "26656.3";

/// The decimal `value` names.
fn dec(value: &str) -> Decimal {
    value.parse().expect("a decimal")
}

/// The rule a bid-built symbol's ticks are read by: MT5 builds its bars from the bid.
fn bid_rule(weighting: TradeWeighting) -> TradeRule {
    TradeRule {
        weighting,
        basis: PriceBasis::Bid,
    }
}

/// The rule a last-built symbol's ticks are read by: MT5 builds its bars from the last price.
fn last_rule(weighting: TradeWeighting) -> TradeRule {
    TradeRule {
        weighting,
        basis: PriceBasis::Last,
    }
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

/// The quote record a price update opens with: it moved the bid and the ask, and its last is the stale
/// one of the update before it.
fn quote_record() -> MarketTick {
    MarketTick {
        time_ms: TICK_TIME_MS,
        bid: PAIRED_BID.to_string(),
        ask: PAIRED_ASK.to_string(),
        last: STALE_LAST.to_string(),
        volume: 0,
        volume_real: "0".to_string(),
        flags: QUOTE_RECORD_FLAGS,
    }
}

/// The record the update reports its trade on: same quotes, and the new last price.
fn last_record() -> MarketTick {
    MarketTick {
        last: TRADED_LAST.to_string(),
        flags: TICK_FLAG_LAST,
        ..quote_record()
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
        footprint_trade(&tick, last_rule(TradeWeighting::TradeCount)),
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
        footprint_trade(&quoted_tick(ASK), last_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.side),
        Some(TickSide::Buy),
        "a last at the ask took it"
    );
    assert_eq!(
        footprint_trade(&quoted_tick(BID), last_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.side),
        Some(TickSide::Sell),
        "a last at the bid hit it"
    );
}

#[test]
fn a_last_half_a_point_under_the_mid_names_no_side_and_a_whole_point_under_sold() {
    // The last price 100.0 is written to one digit, so half a point is 0.05 of the quote.
    let half_a_point_under = MarketTick {
        bid: "100.0".to_string(),
        ask: "100.1".to_string(),
        ..quoted_tick("100.0")
    };
    assert_eq!(
        footprint_trade(&half_a_point_under, bid_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.side),
        Some(TickSide::Unknown),
        "a last exactly half a point under the mid names no side"
    );

    let a_whole_point_under = MarketTick {
        bid: "100.0".to_string(),
        ask: "100.2".to_string(),
        ..quoted_tick("100.0")
    };
    assert_eq!(
        footprint_trade(&a_whole_point_under, bid_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.side),
        Some(TickSide::Sell),
        "a last a whole point under the mid sold"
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
        footprint_trade(&tick, last_rule(TradeWeighting::TradeCount)).map(|trade| trade.volume),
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
        footprint_trade(&ask_only, bid_rule(TradeWeighting::TradeCount)).is_none(),
        "a quote that moved nothing but the ask is no trade of a bid-built symbol"
    );

    let counted = MarketTick {
        volume: 7,
        ..quoted_tick("26632.2")
    };
    assert_eq!(
        footprint_trade(&counted, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.volume),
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
        footprint_trade(&real, bid_rule(TradeWeighting::RealVolume)).map(|trade| trade.volume),
        Some(dec("2.5")),
        "the real volume the broker reports is the weight"
    );

    let counted = MarketTick {
        volume: 3,
        ..quoted_tick("26632.2")
    };
    assert_eq!(
        footprint_trade(&counted, bid_rule(TradeWeighting::RealVolume)).map(|trade| trade.volume),
        Some(dec("3")),
        "a symbol that reports no real volume weighs the tick count it reports"
    );

    let moved_nothing = MarketTick {
        volume: 0,
        ..quoted_tick("26632.2")
    };
    assert!(
        footprint_trade(&moved_nothing, bid_rule(TradeWeighting::RealVolume)).is_none(),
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
        footprint_trade(&buy_flagged, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.side),
        Some(TickSide::Buy),
        "a buy flag names the side even when the last sits below the mid"
    );

    let flagged_both = MarketTick {
        flags: TICK_FLAG_BUY | TICK_FLAG_SELL,
        ..quoted_tick(ASK)
    };
    assert_eq!(
        footprint_trade(&flagged_both, bid_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.side),
        Some(TickSide::Buy),
        "flags naming both sides leave the quote rule to decide"
    );
}

#[test]
fn a_last_built_symbol_trades_only_the_record_that_reports_the_last_trade() {
    assert_eq!(
        footprint_trade(&quote_record(), last_rule(TradeWeighting::TradeCount)),
        None,
        "the quote record carries the previous, stale last and moved no trade"
    );
    assert_eq!(
        footprint_trade(&last_record(), last_rule(TradeWeighting::TradeCount)),
        Some(FootprintTick {
            time_ms: TICK_TIME_MS,
            price: dec(TRADED_LAST),
            volume: Decimal::ZERO,
            side: TickSide::Unknown,
        }),
        "the record reporting the last trade trades at its last price, on its mid and so no side"
    );
}

#[test]
fn a_bid_built_symbol_trades_its_quote_record_at_the_bid() {
    assert_eq!(
        footprint_trade(&quote_record(), bid_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.price),
        Some(dec(PAIRED_BID)),
        "the quote that moved the bid is the trade, and it trades at the bid MT5's bars use"
    );
    assert_eq!(
        footprint_trade(&last_record(), bid_rule(TradeWeighting::TradeCount)),
        None,
        "the last record moved neither a volume nor the bid, so it is no trade of those bars"
    );
}

#[test]
fn a_last_built_exchange_trade_weighs_the_volume_it_moved() {
    let trade = MarketTick {
        time_ms: TICK_TIME_MS,
        bid: "0".to_string(),
        ask: "0".to_string(),
        last: "100.25".to_string(),
        volume: 3,
        volume_real: "3".to_string(),
        flags: TICK_FLAG_LAST | TICK_FLAG_VOLUME | TICK_FLAG_BUY,
    };

    assert!(reports_last_trade(&trade));
    assert_eq!(
        footprint_trade(&trade, last_rule(TradeWeighting::RealVolume)),
        Some(FootprintTick {
            time_ms: TICK_TIME_MS,
            price: dec("100.25"),
            volume: dec("3"),
            side: TickSide::Buy,
        }),
        "an exchange's trade records its volume and its side, and weighs the volume it moved"
    );
}

#[test]
fn a_buy_or_sell_flag_reports_a_last_trade_whatever_volume_the_tick_moved() {
    let buy_flagged = MarketTick {
        volume: 0,
        flags: TICK_FLAG_BUY,
        ..quoted_tick("100.0")
    };
    assert!(
        reports_last_trade(&buy_flagged),
        "a buy flag reports the last trade of a tick that moved no volume"
    );

    let sell_flagged = MarketTick {
        volume: 0,
        flags: TICK_FLAG_SELL,
        ..quoted_tick("100.0")
    };
    assert!(
        reports_last_trade(&sell_flagged),
        "a sell flag reports the last trade of a tick that moved no volume"
    );

    let unflagged = MarketTick {
        volume: 0,
        flags: 0,
        ..quoted_tick("100.0")
    };
    assert!(
        !reports_last_trade(&unflagged),
        "a tick naming no side and moving no volume reports no last trade"
    );
}

#[test]
fn a_combined_record_trades_at_the_last_price_it_carries() {
    let combined = MarketTick {
        flags: QUOTE_RECORD_FLAGS | TICK_FLAG_LAST,
        ..quote_record()
    };

    assert_eq!(
        footprint_trade(&combined, last_rule(TradeWeighting::TradeCount))
            .map(|trade| trade.price),
        Some(dec(STALE_LAST)),
        "a record carrying bid, ask and last in one moves the last price, so it trades at that last"
    );
}

/// The decoded tick a wire tick reads as, every price and volume its decimal.
fn decoded(tick: &MarketTick) -> DecimalTick {
    DecimalTick {
        time_ms: tick.time_ms,
        bid: dec(&tick.bid),
        ask: dec(&tick.ask),
        last: dec(&tick.last),
        volume: tick.volume,
        volume_real: dec(&tick.volume_real),
        flags: tick.flags,
    }
}

/// Asserts `tick`'s footprint trade under `rule` is the very trade whether read from wire text or from
/// decoded decimals, the scale of every decimal included.
fn assert_decimals_trade_as_wire(tick: &MarketTick, rule: TradeRule) {
    let wire = footprint_trade(tick, rule);
    let decimals = footprint_trade_decimals(&decoded(tick), rule);

    assert_eq!(
        decimals, wire,
        "the decoded tick trades as the wire tick under {rule:?}"
    );
    if let (Some(wire), Some(decimals)) = (wire, decimals) {
        assert_eq!(
            (wire.price, wire.price.scale()),
            (decimals.price, decimals.price.scale()),
            "the price keeps the very scale the wire price carries"
        );
        assert_eq!(
            (wire.volume, wire.volume.scale()),
            (decimals.volume, decimals.volume.scale()),
            "the volume keeps the very scale the wire volume carries"
        );
    }
}

/// The flags a footprint rule may see: the flags MT5 sets on a tick.
const RULE_FLAG_BITS: [u32; 6] = [
    TICK_FLAG_LAST,
    TICK_FLAG_BUY,
    TICK_FLAG_SELL,
    TICK_FLAG_BID,
    TICK_FLAG_ASK,
    TICK_FLAG_VOLUME,
];

/// Every combination of [`RULE_FLAG_BITS`].
fn all_flag_combinations() -> Vec<u32> {
    let mut combinations = vec![0u32];
    for bit in RULE_FLAG_BITS {
        let with_bit: Vec<u32> = combinations.iter().map(|flags| *flags | bit).collect();
        combinations.extend(with_bit);
    }
    combinations
}

/// The price shapes the comparison covers: quotes on either side of the mid, a missing or
/// non-positive bid with a last price to fall back to, a missing or non-positive last against a
/// positive quote, and zero and negative prices at wider scales.
const RULE_PRICE_SHAPES: [(&str, &str, &str); 8] = [
    ("26630.8", "26633.5", "26632.2"),
    ("26630.8", "26633.5", "26633.5"),
    ("0", "26633.5", "26632.20"),
    ("-1.0", "26633.5", "26632.2"),
    ("26630.8", "26633.5", "0"),
    ("26630.8", "26633.5", "-26632.20"),
    ("0", "0", "0"),
    ("-12.3400", "-12.3300", "-12.3450"),
];

/// The volume shapes the comparison covers: no volume, a tick count only, a real volume only, and
/// both, at the scale each reports.
const RULE_VOLUME_SHAPES: [(u64, &str); 4] = [(0, "0"), (7, "0"), (0, "2.50"), (7, "2.50")];

#[test]
fn footprint_trade_decimals_matches_footprint_trade_across_every_rule_flag_and_price() {
    for basis in [PriceBasis::Bid, PriceBasis::Last] {
        for weighting in [TradeWeighting::RealVolume, TradeWeighting::TradeCount] {
            let rule = TradeRule { weighting, basis };
            for flags in all_flag_combinations() {
                for (bid, ask, last) in RULE_PRICE_SHAPES {
                    for (volume, volume_real) in RULE_VOLUME_SHAPES {
                        let tick = MarketTick {
                            time_ms: TICK_TIME_MS,
                            bid: bid.to_owned(),
                            ask: ask.to_owned(),
                            last: last.to_owned(),
                            volume,
                            volume_real: volume_real.to_owned(),
                            flags,
                        };
                        assert_decimals_trade_as_wire(&tick, rule);
                    }
                }
            }
        }
    }
}

#[test]
fn a_bid_built_forex_quote_trades_at_its_bid_and_names_no_side() {
    let quote = MarketTick {
        time_ms: TICK_TIME_MS,
        bid: "1.08500".to_string(),
        ask: "1.08502".to_string(),
        last: "0".to_string(),
        volume: 0,
        volume_real: "0".to_string(),
        flags: TICK_FLAG_BID,
    };

    assert_eq!(
        footprint_trade(&quote, bid_rule(TradeWeighting::TradeCount)),
        Some(FootprintTick {
            time_ms: TICK_TIME_MS,
            price: dec("1.08500"),
            volume: Decimal::ZERO,
            side: TickSide::Unknown,
        }),
        "a forex quote trades at the bid MT5 builds its bars from, and its last names no side"
    );
}
