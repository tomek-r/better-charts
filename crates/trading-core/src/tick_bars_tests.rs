use super::*;
use crate::footprint::{TickSide, TICK_FLAG_LAST};
use crate::protocol::PriceBasis;
use crate::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

/// Ten o'clock UTC on 14 May 2024, on a whole second, so every bar time of these
/// cases is exact.
const FIRST_TICK_S: i64 = 1_715_680_800;
const FIRST_TICK_MS: i64 = FIRST_TICK_S * MILLISECONDS_PER_SECOND;

/// The midnight before it: the start of the day a seconds block grid counts from,
/// and the midnight that follows it.
const DAY_START_S: i64 = 1_715_644_800;
const NEXT_DAY_START_S: i64 = DAY_START_S + SECONDS_PER_DAY;

/// The price these cases rise from, and the ticks or seconds one bar groups.
const FIRST_PRICE: &str = "1.0850";
const TICKS_PER_BAR: u32 = 10;
const SECONDS_PER_BAR: u32 = 5;

/// The flags of the quote record a last-built feed opens each price update with: the bid and the ask
/// moved, while its last price still carries the previous one.
const QUOTE_RECORD_FLAGS: u32 = TICK_FLAG_BID | TICK_FLAG_ASK;

/// A decimal read from the text a case hand-computes it as.
fn dec(text: &str) -> Decimal {
    text.parse().expect("a decimal price")
}

/// A market tick at `time_ms` quoting `bid` and `last`, as the wire sends them.
fn quoted_tick(time_ms: i64, bid: &str, last: &str) -> MarketTick {
    MarketTick {
        time_ms,
        bid: bid.to_owned(),
        ask: bid.to_owned(),
        last: last.to_owned(),
        volume: 1,
        volume_real: "1".to_owned(),
        flags: 0,
    }
}

/// A market tick quoting `price` on both sides, so the bar it builds carries that
/// price.
fn tick(time_ms: i64, price: &str) -> MarketTick {
    quoted_tick(time_ms, price, price)
}

/// A market tick at `time_ms` quoting `bid` and `last` with `flags`, carrying no volume: the record a
/// last-built feed reports its price update with, whose own last report is its flags' business.
fn flagged_tick(time_ms: i64, bid: &str, last: &str, flags: u32) -> MarketTick {
    MarketTick {
        volume: 0,
        volume_real: "0".to_owned(),
        flags,
        ..quoted_tick(time_ms, bid, last)
    }
}

fn no_trade(_tick: &MarketTick) -> Option<FootprintTick> {
    None
}

/// The ticks `wire` prices as a bid-built symbol's bars read them, none of them a trade: the basis MT5
/// reports for most symbols.
fn bid_priced(wire: &[MarketTick]) -> Vec<PricedTick> {
    priced_ticks(wire, PriceBasis::Bid, no_trade)
}

/// The priced tick `time_ms` carries when it quotes `price`.
fn priced_tick(time_ms: i64, price: &str) -> PricedTick {
    PricedTick {
        time_ms,
        price: dec(price),
        trade: None,
    }
}

/// The trade a footprint counts for a tick that traded at `price`.
fn trade_at(time_ms: i64, price: &str) -> FootprintTick {
    FootprintTick {
        time_ms,
        price: dec(price),
        volume: Decimal::ONE,
        side: TickSide::Buy,
    }
}

/// The priced tick `time_ms` carries when it quotes `price` and is a trade.
fn traded_tick(time_ms: i64, price: &str) -> PricedTick {
    PricedTick {
        time_ms,
        price: dec(price),
        trade: Some(trade_at(time_ms, price)),
    }
}

/// The millisecond `k` seconds from the cases' first tick.
fn second_ms(k: i64) -> i64 {
    FIRST_TICK_MS + k * MILLISECONDS_PER_SECOND
}

/// The four prices `text` writes as comma-separated decimal strings.
fn four_prices(text: &str) -> [Decimal; 4] {
    let prices: Vec<Decimal> = text.split(',').map(dec).collect();
    prices
        .try_into()
        .expect("an open, a high, a low and a close")
}

/// The bar `time_s` opens, with its open, high, low and close as the four
/// comma-separated prices a case hand-computes.
fn bar(time_s: i64, prices: &str, volume: u64) -> TickBar {
    let [open, high, low, close] = four_prices(prices);
    TickBar {
        time_s,
        open,
        high,
        low,
        close,
        volume,
    }
}

/// `count` ticks `step_ms` apart from the cases' first tick, all quoting `price`.
fn ticks_apart(count: i64, step_ms: i64, price: &str) -> Vec<MarketTick> {
    (0..count)
        .map(|index| tick(FIRST_TICK_MS + index * step_ms, price))
        .collect()
}

/// `count` ticks a second apart from `first_ms`, each a thousandth above the one
/// before.
fn rising_ticks(first_ms: i64, count: i64, first_price: &str) -> Vec<MarketTick> {
    let first_price = dec(first_price);
    let step = dec("0.0010");
    (0..count)
        .map(|index| {
            let price = first_price + step * Decimal::from(index);
            tick(
                first_ms + index * MILLISECONDS_PER_SECOND,
                &price.to_string(),
            )
        })
        .collect()
}

/// A read that starts two seconds into a block of five, so its oldest block is
/// short of ticks.
fn mid_block_ticks() -> [MarketTick; 4] {
    [
        tick(FIRST_TICK_MS + 2 * MILLISECONDS_PER_SECOND, "1.0850"),
        tick(FIRST_TICK_MS + 3 * MILLISECONDS_PER_SECOND, "1.0851"),
        tick(FIRST_TICK_MS + 6 * MILLISECONDS_PER_SECOND, "1.0852"),
        tick(FIRST_TICK_MS + 11 * MILLISECONDS_PER_SECOND, "1.0853"),
    ]
}

/// Every seconds bar `ticks` build on the grid, as a read that starts before
/// their oldest block draws them.
fn whole_read_second_bars(ticks: &[MarketTick], seconds_per_bar: u32) -> Vec<TickBar> {
    fold_second_group_bars(None, &bid_priced(ticks), i64::from(seconds_per_bar)).bars
}

#[test]
fn tick_price_reads_the_bid_a_tick_quotes() {
    let quoted = quoted_tick(FIRST_TICK_MS, "1.0850", "1.0852");

    assert_eq!(tick_price(&quoted, PriceBasis::Bid), Some(dec("1.0850")));
}

#[test]
fn tick_price_falls_back_to_the_last_when_the_bid_is_zero() {
    // An exchange feed quotes no bid: its trades carry the price on the last
    // price instead.
    let quoted = quoted_tick(FIRST_TICK_MS, "0.0000", "1.0852");

    assert_eq!(tick_price(&quoted, PriceBasis::Bid), Some(dec("1.0852")));
}

#[test]
fn tick_price_is_none_when_no_price_reads_as_one() {
    let unreadable = quoted_tick(FIRST_TICK_MS, "n/a", "");
    let zero = quoted_tick(FIRST_TICK_MS, "0", "0.0000");

    assert_eq!(tick_price(&unreadable, PriceBasis::Bid), None);
    assert_eq!(tick_price(&zero, PriceBasis::Bid), None);
}

#[test]
fn tick_price_of_a_last_built_symbol_reads_only_the_record_that_reports_the_last_trade() {
    let quote_record = flagged_tick(FIRST_TICK_MS, "1.0850", "1.0852", QUOTE_RECORD_FLAGS);
    let last_record = flagged_tick(FIRST_TICK_MS, "1.0850", "1.0853", TICK_FLAG_LAST);

    assert_eq!(
        tick_price(&quote_record, PriceBasis::Last),
        None,
        "the quote record carries the previous, stale last and prices no bar"
    );
    assert_eq!(
        tick_price(&last_record, PriceBasis::Last),
        Some(dec("1.0853")),
        "the record that moved the last price prices the bar"
    );
}

#[test]
fn tick_price_of_a_bid_built_symbol_reads_no_last_only_record() {
    let last_record = flagged_tick(FIRST_TICK_MS, "1.0850", "1.0852", TICK_FLAG_LAST);

    assert_eq!(
        tick_price(&last_record, PriceBasis::Bid),
        None,
        "the last record a last-reporting feed pairs with its quote record carries the unchanged bid"
    );
}

#[test]
fn tick_price_of_a_bid_built_symbol_reads_a_record_that_names_no_change() {
    let unnamed = flagged_tick(FIRST_TICK_MS, "1.0850", "1.0852", 0);

    assert_eq!(
        tick_price(&unnamed, PriceBasis::Bid),
        Some(dec("1.0850")),
        "a record whose flags name no change prices a bar at its bid as it always has"
    );
}

#[test]
fn tick_price_of_a_bid_built_symbol_reads_no_ask_only_quote() {
    let ask_only = flagged_tick(FIRST_TICK_MS, "1.0850", "1.0852", TICK_FLAG_ASK);

    assert_eq!(
        tick_price(&ask_only, PriceBasis::Bid),
        None,
        "a quote that moved only the ask moved no bid, so it prices no bar"
    );
}

#[test]
fn tick_price_of_a_bid_built_symbol_reads_a_last_record_that_moved_a_volume() {
    let traded_last = MarketTick {
        flags: TICK_FLAG_LAST,
        ..quoted_tick(FIRST_TICK_MS, "1.0850", "1.0852")
    };

    assert_eq!(
        tick_price(&traded_last, PriceBasis::Bid),
        Some(dec("1.0850")),
        "a record that moved a volume is one of the bid-built feed's ticks"
    );
}

#[test]
fn priced_ticks_of_a_last_built_symbol_keep_only_the_last_records() {
    let ticks = [
        flagged_tick(second_ms(0), "1.0850", "1.0852", QUOTE_RECORD_FLAGS),
        flagged_tick(second_ms(0), "1.0850", "1.0853", TICK_FLAG_LAST),
        flagged_tick(second_ms(1), "1.0850", "1.0854", QUOTE_RECORD_FLAGS),
        flagged_tick(second_ms(1), "1.0850", "1.0855", TICK_FLAG_LAST),
    ];

    let priced = priced_ticks(&ticks, PriceBasis::Last, no_trade);

    assert_eq!(
        priced,
        vec![
            priced_tick(second_ms(0), "1.0853"),
            priced_tick(second_ms(1), "1.0855")
        ],
        "the two records of each update price one bar tick between them"
    );
}

#[test]
fn priced_ticks_drop_the_ticks_carrying_no_price_and_keep_the_order() {
    let ticks = [
        tick(FIRST_TICK_MS, "1.0850"),
        tick(FIRST_TICK_MS + MILLISECONDS_PER_SECOND, "0"),
        tick(FIRST_TICK_MS + 2 * MILLISECONDS_PER_SECOND, "1.0860"),
    ];

    let expected = vec![
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS + 2 * MILLISECONDS_PER_SECOND, "1.0860"),
    ];
    assert_eq!(bid_priced(&ticks), expected);
}

#[test]
fn n_tick_bars_of_ticks_inside_one_second_are_a_second_apart() {
    // Twenty ticks a tenth of a second apart: every group of two opens inside the
    // second the group before it opened in.
    let ticks = ticks_apart(20, MILLISECONDS_PER_SECOND / 10, "1.0850");

    let hold = held_tick_bars(&bid_priced(&ticks), TickGrouping::Ticks(2));

    let times: Vec<i64> = hold.bars.iter().map(|bar| bar.time_s).collect();
    let expected: Vec<i64> = (0..10).map(|index| FIRST_TICK_S + index).collect();
    assert_eq!(times, expected);
    assert!(hold.bars.iter().all(|bar| bar.volume == 2));
    assert!(hold.oldest_ticks.is_empty());
}

#[test]
fn n_tick_bars_keep_the_second_their_first_tick_arrived_in() {
    let ticks = rising_ticks(FIRST_TICK_MS, 4, FIRST_PRICE);

    let hold = held_tick_bars(&bid_priced(&ticks), TickGrouping::Ticks(2));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0860", 2),
        bar(FIRST_TICK_S + 2, "1.0870,1.0880,1.0870,1.0880", 2),
    ];
    assert_eq!(hold.bars, expected);
}

#[test]
fn a_read_short_of_a_bar_holds_its_oldest_ticks_back() {
    // Twenty-three ticks a second apart: two whole bars of ten, and three ticks
    // short of a third at the old end.
    let priced = bid_priced(&rising_ticks(FIRST_TICK_MS, 23, FIRST_PRICE));

    let hold = held_tick_bars(&priced, TickGrouping::Ticks(TICKS_PER_BAR));

    let times: Vec<i64> = hold.bars.iter().map(|bar| bar.time_s).collect();
    assert_eq!(times, vec![FIRST_TICK_S + 3, FIRST_TICK_S + 13]);
    let whole_bar_ticks = u64::from(TICKS_PER_BAR);
    assert!(hold.bars.iter().all(|bar| bar.volume == whole_bar_ticks));
    assert_eq!(hold.oldest_ticks.as_slice(), &priced[..3]);
}

#[test]
fn the_page_before_completes_the_held_bar_and_holds_its_own_short_start() {
    let read = bid_priced(&rising_ticks(FIRST_TICK_MS, 23, FIRST_PRICE));
    let hold = held_tick_bars(&read, TickGrouping::Ticks(TICKS_PER_BAR));
    let older_start_ms = FIRST_TICK_MS - 15 * MILLISECONDS_PER_SECOND;
    let older = bid_priced(&rising_ticks(older_start_ms, 15, "1.2000"));

    let joined = joined_tick_bars(
        &older,
        &hold.oldest_ticks,
        TickGrouping::Ticks(TICKS_PER_BAR),
        hold.bars[0].time_s,
    );

    // Fifteen older ticks and the three held back make one whole bar of ten, and
    // the eight before them wait for the page before this one.
    assert_eq!(joined.oldest_ticks.as_slice(), &older[..8]);
    let whole_bar = bar(FIRST_TICK_S - 7, "1.2080,1.2140,1.0850,1.0870", 10);
    assert_eq!(joined.bars, vec![whole_bar]);
}

#[test]
fn a_page_of_ticks_the_chart_also_draws_is_moved_just_before_it() {
    // Twenty ticks all inside the chart's own second build two N-tick bars, each
    // of which the chart would draw at or after the first bar it draws.
    let ticks = bid_priced(&ticks_apart(20, MILLISECONDS_PER_SECOND / 20, "1.2000"));
    let grouping = TickGrouping::Ticks(TICKS_PER_BAR);

    let joined = joined_tick_bars(&ticks, &[], grouping, FIRST_TICK_S);

    let times: Vec<i64> = joined.bars.iter().map(|bar| bar.time_s).collect();
    assert_eq!(times, vec![FIRST_TICK_S - 2, FIRST_TICK_S - 1]);
    assert!(joined.oldest_ticks.is_empty());
}

#[test]
fn five_second_bars_group_each_block_ticks_into_the_bar_its_block_starts() {
    // Ten o'clock and one, four, six and fourteen seconds on: three blocks of five.
    let ticks = [
        tick(FIRST_TICK_MS + MILLISECONDS_PER_SECOND, "1.0850"),
        tick(FIRST_TICK_MS + 4 * MILLISECONDS_PER_SECOND, "1.0855"),
        tick(FIRST_TICK_MS + 6 * MILLISECONDS_PER_SECOND, "1.0851"),
        tick(FIRST_TICK_MS + 14 * MILLISECONDS_PER_SECOND, "1.0860"),
    ];

    let bars = whole_read_second_bars(&ticks, SECONDS_PER_BAR);

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0855,1.0850,1.0855", 2),
        bar(FIRST_TICK_S + 5, "1.0851,1.0851,1.0851,1.0851", 1),
        bar(FIRST_TICK_S + 10, "1.0860,1.0860,1.0860,1.0860", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_block_grid_that_does_not_divide_the_day_restarts_at_midnight() {
    // Twelve blocks of 7000 seconds fit the day, so its last one opens at 23:20:00
    // and the next day starts a grid of its own at its midnight.
    let last_block_of_day_s = NEXT_DAY_START_S - 2_400;
    let ticks = [
        tick((NEXT_DAY_START_S - 1) * MILLISECONDS_PER_SECOND, "1.1000"),
        tick((NEXT_DAY_START_S + 1) * MILLISECONDS_PER_SECOND, "1.1001"),
    ];

    let bars = whole_read_second_bars(&ticks, 7_000);

    let expected = vec![
        bar(last_block_of_day_s, "1.1000,1.1000,1.1000,1.1000", 1),
        bar(NEXT_DAY_START_S, "1.1001,1.1001,1.1001,1.1001", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_read_starting_mid_block_holds_the_ticks_of_its_oldest_block() {
    let priced = bid_priced(&mid_block_ticks());

    let hold = held_tick_bars(&priced, TickGrouping::Seconds(SECONDS_PER_BAR));

    let expected = vec![
        bar(FIRST_TICK_S + 5, "1.0852,1.0852,1.0852,1.0852", 1),
        bar(FIRST_TICK_S + 10, "1.0853,1.0853,1.0853,1.0853", 1),
    ];
    assert_eq!(hold.oldest_ticks.as_slice(), &priced[..2]);
    assert_eq!(hold.bars, expected);
}

#[test]
fn the_page_before_completes_the_held_block_and_its_own_short_block_waits() {
    let hold = held_tick_bars(
        &bid_priced(&mid_block_ticks()),
        TickGrouping::Seconds(SECONDS_PER_BAR),
    );
    // Nine, eight and four seconds before ten o'clock: two in one block of five,
    // one in the block after it.
    let older = bid_priced(&[
        tick((FIRST_TICK_S - 9) * MILLISECONDS_PER_SECOND, "1.0840"),
        tick((FIRST_TICK_S - 8) * MILLISECONDS_PER_SECOND, "1.0841"),
        tick((FIRST_TICK_S - 4) * MILLISECONDS_PER_SECOND, "1.0842"),
    ]);

    let joined = joined_tick_bars(
        &older,
        &hold.oldest_ticks,
        TickGrouping::Seconds(SECONDS_PER_BAR),
        hold.bars[0].time_s,
    );

    // The page's own oldest block is short as well, so its two ticks wait for the
    // page before it, and the block they leave whole joins the chart's bars.
    assert_eq!(joined.oldest_ticks.as_slice(), &older[..2]);
    let expected = vec![
        bar(FIRST_TICK_S - 5, "1.0842,1.0842,1.0842,1.0842", 1),
        bar(FIRST_TICK_S, "1.0850,1.0851,1.0850,1.0851", 2),
    ];
    assert_eq!(joined.bars, expected);
}

#[test]
fn a_joined_block_the_chart_already_draws_from_is_dropped() {
    // One tick of the block before ten o'clock, and the two ticks a read held back
    // from the block that starts it.
    let only_tick = tick((FIRST_TICK_S - 4) * MILLISECONDS_PER_SECOND, "1.0842");
    let older = bid_priced(&[only_tick]);
    let held = bid_priced(&mid_block_ticks());

    let joined = joined_tick_bars(
        &older,
        &held[..2],
        TickGrouping::Seconds(SECONDS_PER_BAR),
        FIRST_TICK_S,
    );

    // A seconds block cannot be moved off its grid, so the bar at the chart's own
    // first block is dropped instead of stacked on it.
    assert!(joined.bars.is_empty());
    assert_eq!(joined.oldest_ticks.as_slice(), &older[..1]);
}

#[test]
fn a_whole_read_builds_the_bar_a_read_starting_mid_stream_holds_back() {
    // Twenty-three ticks a second apart: two whole bars of ten and three ticks
    // that make a third, which only a whole read draws.
    let priced = bid_priced(&rising_ticks(FIRST_TICK_MS, 23, FIRST_PRICE));

    let bars = whole_tick_bars(&priced, TickGrouping::Ticks(TICKS_PER_BAR));

    let times: Vec<i64> = bars.iter().map(|bar| bar.time_s).collect();
    assert_eq!(
        times,
        vec![FIRST_TICK_S, FIRST_TICK_S + 10, FIRST_TICK_S + 20]
    );
    assert_eq!(bars[2].volume, 3, "the last three ticks make a bar");
    assert_eq!(
        held_tick_bars(&priced, TickGrouping::Ticks(TICKS_PER_BAR))
            .oldest_ticks
            .len(),
        3,
        "the read that starts mid-stream holds those ticks back instead"
    );
}

#[test]
fn a_zero_bar_groups_nothing_and_holds_nothing() {
    let ticks = bid_priced(&rising_ticks(FIRST_TICK_MS, 4, FIRST_PRICE));
    let empty_hold = TickBarHold::default();

    assert_eq!(held_tick_bars(&ticks, TickGrouping::Ticks(0)), empty_hold);
    assert_eq!(held_tick_bars(&ticks, TickGrouping::Seconds(0)), empty_hold);
}

/// The symbol's tick size the range-bar cases measure a range in, and the ranges
/// they hold a bar to.
const RANGE_TICK_SIZE: &str = "0.0001";
const TEN_TICK_RANGE: u32 = 10;
const ONE_TICK_RANGE: u32 = 1;

/// The range of `ticks` symbol ticks of the cases' tick size.
fn range_size(ticks: u32) -> RangeSize {
    RangeSize::new(ticks, dec(RANGE_TICK_SIZE)).expect("a range wider than no price move")
}

#[test]
fn range_bars_keep_a_tick_exactly_a_range_away_in_the_bar() {
    // 1.0850 down to 1.0845 is exactly the ten-tick range, so all three ticks
    // stay in the one bar.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0855"),
        priced_tick(FIRST_TICK_MS, "1.0845"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![bar(FIRST_TICK_S, "1.0850,1.0855,1.0845,1.0845", 3)];
    assert_eq!(bars, expected);
}

#[test]
fn an_up_break_closes_the_bar_on_its_bound() {
    // 1.0861 is a tick past the range above 1.0850, so the bar closes on the
    // 1.0860 bound and the breaking tick opens the bar after it.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0861"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0860", 1),
        bar(FIRST_TICK_S + 1, "1.0860,1.0861,1.0860,1.0861", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_jump_over_several_ranges_leaves_a_gap_instead_of_filler_bars() {
    // 1.0885 is three ranges above 1.0850: the bar closes on its 1.0860 bound, the
    // two ranges the tick jumps over get no bar, and the tick opens its own bar on
    // the last bound it reached.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0885"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0860", 1),
        bar(FIRST_TICK_S + 1, "1.0880,1.0885,1.0880,1.0885", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_drop_over_several_ranges_leaves_a_gap_instead_of_filler_bars() {
    // 1.0815 is three ranges below 1.0850: the bar closes on its 1.0840 bound, the
    // two ranges the tick drops over get no bar, and the tick opens its own bar on
    // the last bound it reached.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0815"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0850,1.0840,1.0840", 1),
        bar(FIRST_TICK_S + 1, "1.0820,1.0820,1.0815,1.0815", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_down_break_closes_the_bar_on_its_low_bound() {
    // 1.0847 is a tick past the range below the bar's 1.0858 high, so the bar
    // closes on the 1.0848 bound and the breaking tick opens the bar after it.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0858"),
        priced_tick(FIRST_TICK_MS, "1.0847"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0858,1.0848,1.0848", 2),
        bar(FIRST_TICK_S + 1, "1.0848,1.0848,1.0847,1.0847", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_one_tick_range_steps_one_tick_per_bar() {
    // A one-tick range holds a single price, so 1.0852 breaks the bar opened at
    // 1.0850 and opens the bar on the 1.0851 bound.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0852"),
    ];

    let bars = range_bars(&ticks, range_size(ONE_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0851,1.0850,1.0851", 1),
        bar(FIRST_TICK_S + 1, "1.0851,1.0852,1.0851,1.0852", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn bars_keep_their_own_seconds_when_ticks_are_apart() {
    // The breaking tick arrives five seconds after the one that opened the bar,
    // and the bar it opens keeps that later second.
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS + 5 * MILLISECONDS_PER_SECOND, "1.0861"),
    ];

    let bars = range_bars(&ticks, range_size(TEN_TICK_RANGE));

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0860", 1),
        bar(FIRST_TICK_S + 5, "1.0860,1.0861,1.0860,1.0861", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn no_ticks_build_no_range_bars() {
    let bars = range_bars(&[], range_size(TEN_TICK_RANGE));

    assert!(bars.is_empty());
}

#[test]
fn a_range_read_holds_every_tick_back_and_builds_the_whole_series() {
    let priced = bid_priced(&rising_ticks(FIRST_TICK_MS, 4, FIRST_PRICE));

    let hold = held_tick_bars(&priced, TickGrouping::Range(range_size(TEN_TICK_RANGE)));

    assert_eq!(
        hold.oldest_ticks, priced,
        "an older page restarts the series, so no tick may be dropped"
    );
    // rising_ticks steps by 0.0010, a whole ten-tick range, so each tick after the second opens a bar.
    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0860", 2),
        bar(FIRST_TICK_S + 2, "1.0860,1.0870,1.0860,1.0870", 1),
        bar(FIRST_TICK_S + 3, "1.0870,1.0880,1.0870,1.0880", 1),
    ];
    assert_eq!(hold.bars, expected);
}

#[test]
fn a_range_page_rebuilds_the_series_from_its_older_first_tick() {
    // The read starts on 1.0861, a tick past the range above the older page's
    // 1.0850, so the rebuilt series opens on that older tick instead.
    let read = [priced_tick(FIRST_TICK_MS, "1.0861")];
    let grouping = TickGrouping::Range(range_size(TEN_TICK_RANGE));
    let hold = held_tick_bars(&read, grouping);
    let older = [priced_tick(
        FIRST_TICK_MS - MILLISECONDS_PER_SECOND,
        "1.0850",
    )];

    let joined = joined_tick_bars(&older, &hold.oldest_ticks, grouping, hold.bars[0].time_s);

    assert_eq!(hold.bars[0].open, dec("1.0861"));
    let expected = vec![
        bar(FIRST_TICK_S - 1, "1.0850,1.0860,1.0850,1.0860", 1),
        bar(FIRST_TICK_S, "1.0860,1.0861,1.0860,1.0861", 1),
    ];
    assert_eq!(
        joined.bars, expected,
        "the older tick opens the bar the chart's read opened elsewhere"
    );
    assert_eq!(joined.oldest_ticks, vec![older[0], read[0]]);
}

#[test]
fn range_size_refuses_zero_ticks_and_a_tick_size_not_above_zero() {
    assert_eq!(RangeSize::new(0, dec(RANGE_TICK_SIZE)), None);
    assert_eq!(RangeSize::new(TEN_TICK_RANGE, dec("0")), None);
}

/// Asserts that continuing the series every split of `walk` builds with the ticks
/// after it is the series the whole walk builds: the forming bar of the earlier
/// series takes the later ticks, so a host that reads on never rebuilds a bar.
fn assert_every_split_continues_the_whole_series(walk: &[PricedTick], grouping: TickGrouping) {
    let whole = whole_tick_bars(walk, grouping);
    for split in 0..=walk.len() {
        let mut continued = whole_tick_bars(&walk[..split], grouping);
        let forming = continued.pop();
        continued.extend(extend_tick_bar_fold(forming, &walk[split..], grouping).bars);

        assert_eq!(
            continued, whole,
            "continued from the split at tick {}",
            split
        );
    }
}

#[test]
fn an_n_tick_series_continued_from_its_forming_bar_is_the_whole_series() {
    // Twenty-three ticks a second apart: two whole bars and the three ticks of a
    // third, so the splits fall inside and on the end of a forming bar.
    let walk = bid_priced(&rising_ticks(FIRST_TICK_MS, 23, FIRST_PRICE));
    let grouping = TickGrouping::Ticks(TICKS_PER_BAR);

    assert_every_split_continues_the_whole_series(&walk, grouping);
}

#[test]
fn a_seconds_series_continued_from_its_forming_bar_is_the_whole_series() {
    // Thirteen ticks a second apart, on the blocks of five seconds the cases hold
    // a bar to.
    let walk = bid_priced(&rising_ticks(FIRST_TICK_MS, 13, FIRST_PRICE));
    let grouping = TickGrouping::Seconds(SECONDS_PER_BAR);

    assert_every_split_continues_the_whole_series(&walk, grouping);
}

#[test]
fn a_range_series_continued_from_its_forming_bar_is_the_whole_series() {
    // 1.0885 is three ranges above the bar opened at 1.0850, and 1.0850 is three
    // ranges below the 1.0886 high reached after it, so the walk leaves a gap on a
    // jump upwards and on a break downwards.
    let walk = [
        priced_tick(FIRST_TICK_MS, "1.0850"),
        priced_tick(FIRST_TICK_MS, "1.0885"),
        priced_tick(FIRST_TICK_MS, "1.0886"),
        priced_tick(FIRST_TICK_MS + MILLISECONDS_PER_SECOND, "1.0850"),
        priced_tick(FIRST_TICK_MS + 2 * MILLISECONDS_PER_SECOND, "1.0851"),
    ];
    let grouping = TickGrouping::Range(range_size(TEN_TICK_RANGE));

    assert_every_split_continues_the_whole_series(&walk, grouping);
}

#[test]
fn extending_a_series_with_no_ticks_leaves_its_forming_bar_alone() {
    let forming = bar(FIRST_TICK_S, "1.0850,1.0860,1.0850,1.0855", 4);
    let groupings = [
        TickGrouping::Ticks(TICKS_PER_BAR),
        TickGrouping::Seconds(SECONDS_PER_BAR),
        TickGrouping::Range(range_size(TEN_TICK_RANGE)),
    ];

    for grouping in groupings {
        assert_eq!(
            extend_tick_bar_fold(Some(forming), &[], grouping).bars,
            vec![forming]
        );
    }
}

#[test]
fn extending_no_forming_bar_builds_the_series_the_whole_walk_builds() {
    let walk = bid_priced(&rising_ticks(FIRST_TICK_MS, 13, FIRST_PRICE));
    let groupings = [
        TickGrouping::Ticks(TICKS_PER_BAR),
        TickGrouping::Seconds(SECONDS_PER_BAR),
        TickGrouping::Range(range_size(TEN_TICK_RANGE)),
    ];

    for grouping in groupings {
        assert_eq!(
            extend_tick_bar_fold(None, &walk, grouping).bars,
            whole_tick_bars(&walk, grouping)
        );
    }
}

#[test]
fn an_n_tick_forming_bar_takes_three_ticks_and_the_fourth_opens_a_bar_a_second_later() {
    // A forming bar three ticks short of ten, then four ticks all inside its own
    // second: the third makes the bar whole and the fourth opens the next one.
    let forming = bar(FIRST_TICK_S, "1.0850,1.0870,1.0850,1.0860", 7);
    let ticks = [
        priced_tick(FIRST_TICK_MS, "1.0861"),
        priced_tick(FIRST_TICK_MS, "1.0862"),
        priced_tick(FIRST_TICK_MS, "1.0863"),
        priced_tick(FIRST_TICK_MS, "1.0864"),
    ];

    let grouping = TickGrouping::Ticks(TICKS_PER_BAR);
    let bars = extend_tick_bar_fold(Some(forming), &ticks, grouping).bars;

    let expected = vec![
        bar(FIRST_TICK_S, "1.0850,1.0870,1.0850,1.0863", 10),
        bar(FIRST_TICK_S + 1, "1.0864,1.0864,1.0864,1.0864", 1),
    ];
    assert_eq!(bars, expected);
}

#[test]
fn a_seconds_tick_of_a_block_older_than_the_forming_bar_is_dropped() {
    // The forming bar is the block ten o'clock's first five seconds make, so a
    // tick of the block before it would rewrite history.
    let forming = bar(FIRST_TICK_S + 5, "1.0860,1.0862,1.0860,1.0861", 2);
    let older_tick = priced_tick(FIRST_TICK_MS, "1.0850");

    let bars = extend_tick_bar_fold(
        Some(forming),
        &[older_tick],
        TickGrouping::Seconds(SECONDS_PER_BAR),
    )
    .bars;

    assert_eq!(bars, vec![forming]);
}

#[test]
fn priced_ticks_keep_the_trade_the_reading_gives_them() {
    let priced = priced_ticks(&[tick(second_ms(0), "1.0850")], PriceBasis::Bid, |wire| {
        Some(trade_at(wire.time_ms, "1.0850"))
    });

    assert_eq!(priced, vec![traded_tick(second_ms(0), "1.0850")]);
}

#[test]
fn whole_tick_bar_fold_records_each_bar_s_trades() {
    let ticks = [
        traded_tick(second_ms(0), "1.0850"),
        traded_tick(second_ms(1), "1.0851"),
        traded_tick(second_ms(2), "1.0852"),
        traded_tick(second_ms(3), "1.0853"),
        traded_tick(second_ms(4), "1.0854"),
    ];
    let fold = whole_tick_bar_fold(&ticks, TickGrouping::Ticks(2));

    assert_eq!(fold.bars, whole_tick_bars(&ticks, TickGrouping::Ticks(2)));
    assert_eq!(
        fold.bar_trades,
        vec![
            vec![
                trade_at(second_ms(0), "1.0850"),
                trade_at(second_ms(1), "1.0851"),
            ],
            vec![
                trade_at(second_ms(2), "1.0852"),
                trade_at(second_ms(3), "1.0853"),
            ],
            vec![trade_at(second_ms(4), "1.0854")],
        ]
    );
}

#[test]
fn a_tick_with_no_trade_prices_its_bar_but_adds_no_trade() {
    let ticks = [
        traded_tick(second_ms(0), "1.0850"),
        priced_tick(second_ms(1), "1.0851"),
        traded_tick(second_ms(2), "1.0852"),
    ];
    let fold = whole_tick_bar_fold(&ticks, TickGrouping::Ticks(2));

    let volumes: Vec<u64> = fold.bars.iter().map(|bar| bar.volume).collect();
    assert_eq!(volumes, vec![2, 1]);
    assert_eq!(
        fold.bar_trades,
        vec![
            vec![trade_at(second_ms(0), "1.0850")],
            vec![trade_at(second_ms(2), "1.0852")],
        ]
    );
}

#[test]
fn a_seconds_fold_records_trades_on_the_bar_of_their_block() {
    let ticks = [
        traded_tick(second_ms(0), "1.0850"),
        traded_tick(second_ms(6), "1.0851"),
        traded_tick(second_ms(2), "1.0852"),
        traded_tick(second_ms(7), "1.0853"),
    ];
    let fold = whole_tick_bar_fold(&ticks, TickGrouping::Seconds(5));

    let times: Vec<i64> = fold.bars.iter().map(|bar| bar.time_s).collect();
    assert_eq!(times, vec![FIRST_TICK_S, FIRST_TICK_S + 5]);
    assert_eq!(
        fold.bar_trades,
        vec![
            vec![trade_at(second_ms(0), "1.0850")],
            vec![
                trade_at(second_ms(6), "1.0851"),
                trade_at(second_ms(7), "1.0853"),
            ],
        ]
    );
}

#[test]
fn a_range_fold_records_a_breaking_tick_on_the_bar_it_opens() {
    let ticks = [
        traded_tick(second_ms(0), "1.0850"),
        traded_tick(second_ms(1), "1.0851"),
        traded_tick(second_ms(2), "1.0857"),
    ];
    let range = RangeSize::new(2, dec("0.0001")).expect("a range");
    let fold = whole_tick_bar_fold(&ticks, TickGrouping::Range(range));

    assert_eq!(fold.bars.len(), 2);
    let volumes: Vec<u64> = fold.bars.iter().map(|bar| bar.volume).collect();
    assert_eq!(volumes, vec![2, 1]);
    assert_eq!(
        fold.bar_trades,
        vec![
            vec![
                trade_at(second_ms(0), "1.0850"),
                trade_at(second_ms(1), "1.0851"),
            ],
            vec![trade_at(second_ms(2), "1.0857")],
        ]
    );
}

#[test]
fn extending_a_forming_bar_records_only_the_trades_the_ticks_fold_in() {
    let forming = whole_tick_bars(
        &[traded_tick(second_ms(0), "1.0850")],
        TickGrouping::Ticks(2),
    )
    .last()
    .copied();
    let ticks = [
        traded_tick(second_ms(1), "1.0851"),
        traded_tick(second_ms(2), "1.0852"),
        traded_tick(second_ms(3), "1.0853"),
    ];
    let fold = extend_tick_bar_fold(forming, &ticks, TickGrouping::Ticks(2));

    assert_eq!(fold.bars.len(), 2);
    assert_eq!(
        fold.bar_trades,
        vec![
            vec![trade_at(second_ms(1), "1.0851")],
            vec![
                trade_at(second_ms(2), "1.0852"),
                trade_at(second_ms(3), "1.0853"),
            ],
        ]
    );
}

#[test]
fn a_held_read_trades_line_up_with_the_bars_it_draws() {
    let ticks = [
        traded_tick(second_ms(0), "1.0850"),
        traded_tick(second_ms(1), "1.0851"),
        traded_tick(second_ms(2), "1.0852"),
        traded_tick(second_ms(3), "1.0853"),
        traded_tick(second_ms(4), "1.0854"),
    ];
    let hold = held_tick_bars(&ticks, TickGrouping::Ticks(2));

    assert_eq!(hold.oldest_ticks, vec![ticks[0]]);
    assert_eq!(
        hold.bar_trades,
        vec![
            vec![
                trade_at(second_ms(1), "1.0851"),
                trade_at(second_ms(2), "1.0852"),
            ],
            vec![
                trade_at(second_ms(3), "1.0853"),
                trade_at(second_ms(4), "1.0854"),
            ],
        ]
    );
}

#[test]
fn a_joined_page_short_of_a_bar_holds_its_ticks_and_draws_nothing() {
    let older = [
        traded_tick(second_ms(0), "1.0850"),
        traded_tick(second_ms(1), "1.0851"),
    ];
    let held = [traded_tick(second_ms(6), "1.0852")];
    let joined = joined_tick_bars(&older, &held, TickGrouping::Seconds(5), FIRST_TICK_S + 5);

    assert!(joined.bars.is_empty());
    assert!(joined.bar_trades.is_empty());
    assert_eq!(joined.oldest_ticks, older.to_vec());
}

#[test]
fn a_zero_grouping_keeps_one_trade_entry_for_its_forming_bar() {
    let forming = whole_tick_bars(
        &[traded_tick(second_ms(0), "1.0850")],
        TickGrouping::Ticks(2),
    )
    .last()
    .copied();
    let ticks = [traded_tick(second_ms(1), "1.0851")];
    let fold = extend_tick_bar_fold(forming, &ticks, TickGrouping::Ticks(0));

    assert_eq!(fold.bars.len(), 1);
    assert_eq!(fold.bar_trades, vec![Vec::<FootprintTick>::new()]);
}
