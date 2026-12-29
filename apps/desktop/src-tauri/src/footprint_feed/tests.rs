use super::{
    footprint_window, forming_bars, group_ticks, BarSpan, FootprintFeed, FootprintTicks,
    FormingBars, PageAnswer, PageOutcome, TickPage, FORMING_REREAD_INTERVAL,
};
use rust_decimal::Decimal;
use std::time::{Duration, Instant};
use trading_core::footprint::{
    footprint_trade, FootprintTick, TickSide, TradeRule, TradeWeighting, TICK_FLAG_BUY,
    TICK_FLAG_LAST, TICK_FLAG_SELL,
};
use trading_core::protocol::{MarketCandle, MarketTick, PriceBasis};
use trading_core::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

const MINUTE_MS: i64 = 60_000;
/// Ticks the read budget of these tests allows, so a handful of pages reach it.
const SMALL_BUDGET: u32 = 4;
/// The largest page the tests' EA answers with.
const PAGE_BOUND: u32 = 2;
/// A page of twenty-five ticks, which the page-sizing tests fill with the candles' own tick counts.
const PAGE_TICKS: u32 = 25;
/// The ticks two of the page-sizing test's bars report together.
const TEN_TICKS: u64 = 10;
/// A budget no test read can spend.
const WIDE_BUDGET: usize = 100;
/// The ticks a frame of a page-sizing test carries back, fewer than the page's own bound.
const FRAME_TICKS: u32 = 25;
/// The ticks each bar of a page-sizing test reports to its candle.
const COUNTED_TICKS: u64 = 8;
/// A page bound wide enough that the EA's frame, not the bound, ends a page.
const WIDE_PAGE: u32 = 100;

/// The decimal `value` names.
fn dec(value: &str) -> Decimal {
    value.parse().expect("a decimal")
}

/// The rule these tests read a wire tick by: the bid MT5 builds the chart symbol's bars from, weighed
/// `weighting`.
fn bid_rule(weighting: TradeWeighting) -> TradeRule {
    TradeRule {
        weighting,
        basis: PriceBasis::Bid,
    }
}

/// The read these tests take of `bars`, whose ticks trade at the bid, allowing `tick_budget` ticks.
fn bid_read(bars: Vec<BarSpan>, tick_budget: usize) -> Option<FootprintTicks> {
    FootprintTicks::new(bars, PriceBasis::Bid, tick_budget)
}

/// A bar closing at `close`, as the bridge accepted it, whose candle reported no tick count: the read
/// sizes its pages from bars.
fn candle(time_ms: i64, close: &str) -> MarketCandle {
    candle_with_ticks(time_ms, close, 0)
}

/// A bar closing at `close` whose candle counted `tick_volume` ticks, as MT5 reports them.
fn candle_with_ticks(time_ms: i64, close: &str, tick_volume: u64) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: close.to_string(),
        high: close.to_string(),
        low: close.to_string(),
        close: close.to_string(),
        tick_volume,
        spread: 0,
        real_volume: 0,
    }
}

/// One wire tick whose every price field is `price`.
fn wire_tick(time_ms: i64, price: &str, volume_real: &str, flags: u32) -> MarketTick {
    MarketTick {
        time_ms,
        bid: price.to_string(),
        ask: price.to_string(),
        last: price.to_string(),
        volume: 1,
        volume_real: volume_real.to_string(),
        flags,
    }
}

/// One wire tick that carries no volume at all, as a quote-only feed reports its ticks.
fn volume_less_tick(time_ms: i64, flags: u32) -> MarketTick {
    MarketTick {
        volume: 0,
        ..wire_tick(time_ms, "100", "0", flags)
    }
}

/// The `count` wire ticks an answer of these tests carries, a millisecond apart from `from_ms`.
fn answer_ticks(from_ms: i64, count: u32) -> Vec<MarketTick> {
    (from_ms..)
        .take(usize::try_from(count).expect("a test's tick count fits usize"))
        .map(|time_ms| wire_tick(time_ms, "100", "1", TICK_FLAG_BID))
        .collect()
}

/// The bid of the ticks the quote-rule tests trade between, and its ask: a mid of 100.5.
const MID_BID: &str = "100.0";
const MID_ASK: &str = "101.0";

/// One wire tick trading `last` between [`MID_BID`] and [`MID_ASK`].
fn quoted_tick(last: &str, flags: u32) -> MarketTick {
    MarketTick {
        last: last.to_string(),
        bid: MID_BID.to_string(),
        ask: MID_ASK.to_string(),
        ..wire_tick(1_000, MID_BID, "1", flags)
    }
}

/// The side `footprint_trade` gives a tick trading `last` between [`MID_BID`] and [`MID_ASK`], on a
/// feed whose ticks count as whole trades.
fn side_between(last: &str, flags: u32) -> Option<TickSide> {
    footprint_trade(
        &quoted_tick(last, flags),
        bid_rule(TradeWeighting::TradeCount),
    )
    .map(|trade| trade.side)
}

/// Three M1 bars opening every minute from 0; the newest reaches `read_end_ms`.
fn three_minutes(read_end_ms: i64) -> Vec<BarSpan> {
    footprint_window(
        &[
            candle(0, "100"),
            candle(MINUTE_MS, "100"),
            candle(2 * MINUTE_MS, "100"),
        ],
        read_end_ms,
    )
}

/// The page the EA answered with `ticks`, and whether it held its whole range.
fn answered(ticks: &[MarketTick], complete: bool) -> PageAnswer<'_> {
    PageAnswer { ticks, complete }
}

/// A one-bar window opening at `open_ms` and ending a minute later, whose candle counted no tick.
fn one_minute(open_ms: i64) -> Vec<BarSpan> {
    vec![BarSpan {
        open_ms,
        end_ms: open_ms + MINUTE_MS,
        tick_volume: 0,
        real_volume: false,
    }]
}

/// The chart's forming bar opening at `open_ms`, with the bar before it.
fn forming(open_ms: i64) -> FormingBars {
    FormingBars {
        forming: BarSpan {
            open_ms,
            end_ms: open_ms + MINUTE_MS,
            tick_volume: 0,
            real_volume: false,
        },
        closed: Some(BarSpan {
            open_ms: open_ms - MINUTE_MS,
            end_ms: open_ms,
            tick_volume: 0,
            real_volume: false,
        }),
    }
}

#[test]
fn a_tick_belongs_to_the_bar_whose_span_holds_it() {
    let bars = three_minutes(3 * MINUTE_MS);
    let ticks = [
        wire_tick(0, "100", "1", TICK_FLAG_BUY),
        wire_tick(MINUTE_MS - 1, "100", "1", TICK_FLAG_BUY),
        wire_tick(MINUTE_MS, "100", "1", TICK_FLAG_SELL),
        wire_tick(4 * MINUTE_MS, "100", "1", TICK_FLAG_SELL),
    ];

    let by_bar = group_ticks(&ticks, &bars, PriceBasis::Bid);

    assert_eq!(
        by_bar.keys().copied().collect::<Vec<_>>(),
        vec![0, MINUTE_MS, 2 * MINUTE_MS]
    );
    assert_eq!(
        by_bar[&0].len(),
        2,
        "the first bar holds up to its next open"
    );
    assert_eq!(
        by_bar[&MINUTE_MS].len(),
        1,
        "a tick at a bar's open starts that bar"
    );
    assert_eq!(
        by_bar[&(2 * MINUTE_MS)][0].time_ms,
        4 * MINUTE_MS,
        "the newest bar is open-ended"
    );
}

#[test]
fn a_tick_before_the_window_belongs_to_no_bar() {
    let bars = three_minutes(3 * MINUTE_MS);
    let ticks = [wire_tick(-1, "100", "1", TICK_FLAG_BUY)];

    assert!(group_ticks(&ticks, &bars, PriceBasis::Bid).is_empty());
}

#[test]
fn the_newest_bar_ends_at_the_read_end() {
    let bars = three_minutes(5 * MINUTE_MS);

    assert_eq!(
        bars,
        vec![
            BarSpan {
                open_ms: 0,
                end_ms: MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
            BarSpan {
                open_ms: MINUTE_MS,
                end_ms: 2 * MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
            BarSpan {
                open_ms: 2 * MINUTE_MS,
                end_ms: 5 * MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
        ]
    );
}

#[test]
fn a_read_end_before_the_newest_bar_keeps_its_own_span() {
    let bars = three_minutes(0);

    assert_eq!(bars[2].end_ms, 2 * MINUTE_MS + 1);
    assert_eq!(bars[1].end_ms, 2 * MINUTE_MS);
}

#[test]
fn the_forming_bar_and_the_one_before_it_end_where_the_chart_says() {
    let bars = forming_bars(
        &[
            candle(0, "100"),
            candle(MINUTE_MS, "100"),
            candle(2 * MINUTE_MS, "100"),
        ],
        3 * MINUTE_MS,
    )
    .expect("three bars hold a forming one");

    assert_eq!(
        bars,
        FormingBars {
            forming: BarSpan {
                open_ms: 2 * MINUTE_MS,
                end_ms: 3 * MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
            closed: Some(BarSpan {
                open_ms: MINUTE_MS,
                end_ms: 2 * MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            }),
        }
    );
    assert!(
        forming_bars(&[candle(0, "100")], 0)
            .expect("one bar is a forming one")
            .closed
            .is_none(),
        "a lone bar has nothing before it"
    );
    assert!(forming_bars(&[], 0).is_none());
}

#[test]
fn a_bid_built_tick_trades_at_its_bid_and_the_last_stands_in_without_one() {
    // The price rule of a bid-built symbol, whose bars MT5 builds from the bid.
    let mut tick = wire_tick(1_000, "1.5", "1", TICK_FLAG_BUY);
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("1.5")),
        "the bid is the price MT5 builds the bars from"
    );

    tick.last = "1.6".to_string();
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("1.5")),
        "a last price of its own does not price a bid-built bar"
    );

    tick.bid = "0".to_string();
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("1.6")),
        "a feed quoting no bid carries the price on the last price"
    );

    tick.last = "0".to_string();
    assert!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).is_none(),
        "a tick with no positive price names no trade"
    );
}

#[test]
fn the_real_volume_is_the_traded_volume_and_the_tick_count_stands_in_for_it() {
    // The real-volume weighting: the volume the tick moved, or its tick count when the broker reports
    // no real volume.
    let mut tick = wire_tick(1_000, "1.5", "2.75", TICK_FLAG_BUY);
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::RealVolume)).map(|trade| trade.volume),
        Some(dec("2.75")),
        "the real volume wins"
    );

    tick.volume_real = "0".to_string();
    tick.volume = 7;
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::RealVolume)).map(|trade| trade.volume),
        Some(dec("7")),
        "a tick that reports no real volume weighs its tick count"
    );
}

#[test]
fn a_tick_that_moved_no_volume_counts_only_when_it_moved_the_bid() {
    // The trade-count weighting: a tick that moved no volume is a trade only when it moved the bid,
    // and it then counts as one trade of no volume of its own, like every other counted trade.
    assert!(
        footprint_trade(
            &volume_less_tick(1_000, TICK_FLAG_ASK),
            bid_rule(TradeWeighting::TradeCount)
        )
        .is_none(),
        "an ask-only quote is no trade: MT5's Tick Volume does not count it"
    );
    assert!(
        footprint_trade(
            &volume_less_tick(1_000, TICK_FLAG_LAST),
            bid_rule(TradeWeighting::TradeCount)
        )
        .is_none(),
        "nor is a quote that only moved the last price"
    );
    assert_eq!(
        footprint_trade(
            &volume_less_tick(1_000, TICK_FLAG_BID),
            bid_rule(TradeWeighting::TradeCount)
        )
        .map(|trade| trade.volume),
        Some(Decimal::ZERO),
        "a bid change is a trade, and the bar counts it as one trade of no volume"
    );
}

#[test]
fn a_tick_that_moved_a_volume_is_a_trade_whatever_its_flags() {
    assert_eq!(
        footprint_trade(
            &wire_tick(1_000, "100", "2.5", TICK_FLAG_ASK),
            bid_rule(TradeWeighting::RealVolume)
        )
        .map(|trade| trade.volume),
        Some(dec("2.5")),
        "a tick of real volume is a trade without a bid change, and weighs the volume it moved"
    );
}

#[test]
fn a_bar_without_volumes_counts_only_the_ticks_that_moved_the_bid() {
    let ticks = [
        volume_less_tick(1, TICK_FLAG_BID),
        volume_less_tick(2, TICK_FLAG_ASK),
        volume_less_tick(3, TICK_FLAG_BID | TICK_FLAG_ASK),
    ];

    let by_bar = group_ticks(&ticks, &one_minute(0), PriceBasis::Bid);

    assert_eq!(
        by_bar[&0].len(),
        2,
        "the ticks that moved the bid are the quote-only bar's trades"
    );
}

#[test]
fn the_flags_name_the_side_and_time_of_the_trade() {
    let tick = wire_tick(1_234, "1.5", "0", TICK_FLAG_SELL);

    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)),
        Some(FootprintTick {
            time_ms: 1_234,
            price: dec("1.5"),
            volume: Decimal::ZERO,
            side: TickSide::Sell,
        }),
        "a tick whose flags name a sell counts one sell trade, weighing no volume of its own"
    );
    assert_eq!(
        footprint_trade(
            &wire_tick(1, "1.5", "1", 0),
            bid_rule(TradeWeighting::TradeCount)
        )
        .map(|trade| trade.side),
        Some(TickSide::Unknown),
        "an unflagged tick converts, with no side of its own"
    );
}

#[test]
fn an_unreadable_price_names_no_trade() {
    let tick = MarketTick {
        last: "not a price".to_string(),
        bid: "1.5".to_string(),
        ..wire_tick(1, "1.5", "1", TICK_FLAG_BUY)
    };

    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("1.5")),
        "the bid still names a price"
    );
    let unreadable = MarketTick {
        bid: "also not a price".to_string(),
        ..tick
    };
    assert!(footprint_trade(&unreadable, bid_rule(TradeWeighting::TradeCount)).is_none());
}

#[test]
fn a_tick_flagged_both_ways_takes_the_side_its_last_price_gives_against_its_mid() {
    // A tick whose flags name both sides falls to the quote rule, read with the half point a last
    // rounded to the price's digits may sit off its mid.
    let both = TICK_FLAG_BUY | TICK_FLAG_SELL;

    assert_eq!(
        footprint_trade(
            &quoted_tick("100.6", both),
            bid_rule(TradeWeighting::TradeCount)
        ),
        Some(FootprintTick {
            time_ms: 1_000,
            price: dec(MID_BID),
            volume: Decimal::ZERO,
            side: TickSide::Buy,
        }),
        "a last above the mid took the ask, and the trade keeps the bid its bar is built from"
    );
    assert_eq!(
        side_between("100.2", both),
        Some(TickSide::Sell),
        "a last below the mid took the bid"
    );
    assert_eq!(
        side_between("100.5", both),
        Some(TickSide::Unknown),
        "a last at the mid names no side, so the tick rule decides it"
    );
}

#[test]
fn an_unflagged_tick_takes_the_side_its_last_price_gives_against_its_mid() {
    assert_eq!(side_between("100.6", 0), Some(TickSide::Buy));
    assert_eq!(side_between("100.2", 0), Some(TickSide::Sell));
    assert_eq!(
        side_between("100.5", 0),
        Some(TickSide::Unknown),
        "the tick rule decides a last at the mid"
    );
}

#[test]
fn a_single_tick_flag_wins_over_the_quote_rule() {
    assert_eq!(
        side_between("100.6", TICK_FLAG_SELL),
        Some(TickSide::Sell),
        "the flag names the side even when the last price sits above the mid"
    );
    assert_eq!(
        side_between("100.2", TICK_FLAG_BUY),
        Some(TickSide::Buy),
        "and when it sits below the mid"
    );
}

#[test]
fn a_tick_without_a_last_price_keeps_no_side_of_its_own() {
    let both = TICK_FLAG_BUY | TICK_FLAG_SELL;

    assert_eq!(
        side_between("0", both),
        Some(TickSide::Unknown),
        "a quote without a last price names no side"
    );
    assert_eq!(
        side_between("0", 0),
        Some(TickSide::Unknown),
        "a quote without flags names no side either"
    );
    let no_ask = MarketTick {
        ask: "0".to_string(),
        ..quoted_tick("100.6", both)
    };
    assert_eq!(
        footprint_trade(&no_ask, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.side),
        Some(TickSide::Unknown),
        "without an ask there is no mid to compare a last price with"
    );
}

#[test]
fn a_read_covers_the_newest_bars_and_stops_at_the_budget() {
    let budget = usize::try_from(SMALL_BUDGET).expect("a small budget fits a usize");
    let mut read = bid_read(three_minutes(3 * MINUTE_MS), budget).expect("a window of bars");

    let newest = read.next_page(PAGE_BOUND).expect("the newest bar first");
    assert_eq!(
        (newest.first_bar, newest.from_ms, newest.to_ms),
        (2, 2 * MINUTE_MS, 3 * MINUTE_MS)
    );
    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
            wire_tick(2 * MINUTE_MS + 2, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));

    let older = read.next_page(PAGE_BOUND).expect("the bars under it next");
    assert_eq!(older.first_bar, 0, "a page that fitted asks for more bars");
    assert_eq!(
        older.max_ticks,
        SMALL_BUDGET - PAGE_BOUND,
        "only the ticks the budget has left"
    );
    read.accept(answered(
        &[
            wire_tick(0, "100", "1", TICK_FLAG_BUY),
            wire_tick(MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
        ],
        false,
    ));

    let middle = read
        .next_page(PAGE_BOUND)
        .expect("half the bars, after a page held too many");
    assert_eq!(middle.first_bar, 1);
    assert_eq!((middle.from_ms, middle.to_ms), (MINUTE_MS, 2 * MINUTE_MS));
    read.accept(answered(
        &[
            wire_tick(MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
            wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));

    assert!(
        read.next_page(PAGE_BOUND).is_none(),
        "the budget is spent, so the oldest bar reads na"
    );
    let kept = read.finish();
    assert!(
        kept.incomplete.is_none(),
        "a budget spent between bars leaves no bar partial"
    );
    assert_eq!(kept.ticks.len(), 2);
    assert!(
        !kept.ticks.contains_key(&0),
        "a bar older than the budget reaches has no trades"
    );
    assert_eq!(kept.ticks[&MINUTE_MS].len(), 2);
    assert_eq!(kept.ticks[&(2 * MINUTE_MS)].len(), 2);
}

#[test]
fn a_bar_holding_more_ticks_than_one_page_is_paged_through() {
    let mut read =
        bid_read(three_minutes(3 * MINUTE_MS), WIDE_BUDGET).expect("three bars are a window");

    read.next_page(PAGE_BOUND).expect("the newest bar first");
    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
            wire_tick(2 * MINUTE_MS + 2, "100", "1", TICK_FLAG_BUY),
        ],
        false,
    ));

    let within = read.next_page(PAGE_BOUND).expect("the same bar again");
    assert_eq!(within.first_bar, 2);
    assert_eq!(
        within.from_ms,
        2 * MINUTE_MS + 2,
        "the millisecond the page stopped in is asked for again"
    );

    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS + 2, "100", "1", TICK_FLAG_BUY),
            wire_tick(2 * MINUTE_MS + 3, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));
    let next = read.next_page(PAGE_BOUND).expect("the bars under it");
    assert_eq!(
        (next.first_bar, next.to_ms),
        (0, 2 * MINUTE_MS),
        "the bar that did not fit is read once, and the older bars follow"
    );
}

#[test]
fn a_page_is_sized_from_the_candles_tick_counts() {
    // Four bars of ten ticks each and a page of twenty-five ticks: two bars are 2 × 10 × 1.25 = 25
    // ticks and a third would not fit, so the window reads in the fewest pages the bound allows.
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", TEN_TICKS),
            candle_with_ticks(MINUTE_MS, "100", TEN_TICKS),
            candle_with_ticks(2 * MINUTE_MS, "100", TEN_TICKS),
            candle_with_ticks(3 * MINUTE_MS, "100", TEN_TICKS),
        ],
        4 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("four bars are a window");

    let newest = read.next_page(PAGE_TICKS).expect("the newest bars first");
    assert_eq!(
        (newest.first_bar, newest.bars, newest.to_ms),
        (2, 2, 4 * MINUTE_MS),
        "two counted bars fill the page and a third would overflow it"
    );
    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
            wire_tick(3 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));

    let older = read.next_page(PAGE_TICKS).expect("the bars under them");
    assert_eq!(
        (older.first_bar, older.bars, older.to_ms),
        (0, 2, 2 * MINUTE_MS),
        "the two bars left are one page too, so the window costs two"
    );
    read.accept(answered(
        &[
            wire_tick(1, "100", "1", TICK_FLAG_BUY),
            wire_tick(MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));

    assert!(
        read.next_page(PAGE_TICKS).is_none(),
        "the window is covered"
    );
    assert_eq!(
        read.finish().ticks.keys().copied().collect::<Vec<_>>(),
        vec![0, MINUTE_MS, 2 * MINUTE_MS, 3 * MINUTE_MS]
    );
}

#[test]
fn a_page_whose_tick_estimate_was_too_low_is_read_bar_by_bar() {
    // Three bars whose candles counted one tick each: the estimate fits two bars in a two-tick page,
    // but each bar really holds two ticks, so the page overflows and the read asks for fewer bars.
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", 1),
            candle_with_ticks(MINUTE_MS, "100", 1),
            candle_with_ticks(2 * MINUTE_MS, "100", 1),
        ],
        3 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("three bars are a window");

    let estimated = read.next_page(PAGE_BOUND).expect("the newest bars first");
    assert_eq!(
        (estimated.first_bar, estimated.bars),
        (1, 2),
        "the candles' counts fit two bars in the page"
    );
    read.accept(answered(
        &[
            wire_tick(MINUTE_MS, "100", "1", TICK_FLAG_BUY),
            wire_tick(MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
        ],
        false,
    ));

    let shrunk = read
        .next_page(PAGE_BOUND)
        .expect("the newest bar alone, after the overflow");
    assert_eq!(
        (shrunk.first_bar, shrunk.bars),
        (2, 1),
        "a page that held more ticks than its estimate asks for fewer bars"
    );
    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS, "100", "1", TICK_FLAG_BUY),
            wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY),
        ],
        true,
    ));

    while let Some(page) = read.next_page(PAGE_BOUND) {
        assert_eq!(
            page.bars, 1,
            "the estimate stays distrusted for the rest of the read"
        );
        let ticks = [
            wire_tick(page.from_ms, "100", "1", TICK_FLAG_BUY),
            wire_tick(page.from_ms + 1, "100", "1", TICK_FLAG_BUY),
        ];
        read.accept(answered(&ticks, true));
    }

    let kept = read.finish();
    assert_eq!(
        kept.ticks.keys().copied().collect::<Vec<_>>(),
        vec![0, MINUTE_MS, 2 * MINUTE_MS],
        "an estimate that was too low still reads every bar whole"
    );
    assert!(kept.incomplete.is_none());
}

#[test]
fn bars_whose_candles_counted_no_tick_keep_the_widening_page() {
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", 0),
            candle_with_ticks(MINUTE_MS, "100", 0),
            candle_with_ticks(2 * MINUTE_MS, "100", 0),
        ],
        3 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("three bars are a window");

    let newest = read.next_page(PAGE_BOUND).expect("the newest bar first");
    assert_eq!((newest.first_bar, newest.bars), (2, 1));
    read.accept(answered(
        &[wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY)],
        true,
    ));

    let older = read
        .next_page(PAGE_BOUND)
        .expect("a page that fitted asks for twice the bars");
    assert_eq!(
        (older.first_bar, older.bars),
        (0, 2),
        "a bar whose candle reported no tick count leaves the page sizing from bars"
    );
}

#[test]
fn a_page_the_frame_cut_short_caps_the_pages_after_it_without_widening_the_estimate() {
    // Four bars of eight counted ticks each: a hundred-tick page fits all four (4 × 8 × 1.25 = 40).
    // The EA's frame carries twenty-five ticks back, so the page ends short of its own bound.
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", COUNTED_TICKS),
            candle_with_ticks(MINUTE_MS, "100", COUNTED_TICKS),
            candle_with_ticks(2 * MINUTE_MS, "100", COUNTED_TICKS),
            candle_with_ticks(3 * MINUTE_MS, "100", COUNTED_TICKS),
        ],
        4 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("four bars are a window");

    let first = read.next_page(WIDE_PAGE).expect("the newest bars first");
    assert_eq!(
        (first.first_bar, first.bars, first.max_ticks),
        (0, 4, WIDE_PAGE),
        "the four counted bars fit the page"
    );
    read.accept(answered(&answer_ticks(0, FRAME_TICKS), false));

    let capped = read
        .next_page(WIDE_PAGE)
        .expect("the bars under the cut page");
    assert_eq!(
        (capped.first_bar, capped.bars),
        (2, 2),
        "the frame's ticks fit two of the counted bars, not the four the bound planned"
    );
    assert_eq!(
        capped.max_ticks, WIDE_PAGE,
        "the page still asks the read's own bound for its ticks"
    );

    read.accept(answered(
        &[
            wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BID),
            wire_tick(3 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BID),
        ],
        true,
    ));

    let rest = read.next_page(WIDE_PAGE).expect("the bars under them");
    assert_eq!(
        (rest.first_bar, rest.bars),
        (0, 2),
        "the estimate was not widened: two counted bars still fit the capped page"
    );
}

#[test]
fn a_page_that_held_all_of_its_bound_still_widens_the_estimate() {
    // Two bars of ten counted ticks each and a twenty-five-tick page: the page covers both, and the
    // frame answers with every tick it was allowed, so the page, not the frame, was the short one.
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", TEN_TICKS),
            candle_with_ticks(MINUTE_MS, "100", TEN_TICKS),
        ],
        2 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("two bars are a window");

    let first = read.next_page(PAGE_TICKS).expect("the newest bars first");
    assert_eq!(
        (first.first_bar, first.bars, first.max_ticks),
        (0, 2, PAGE_TICKS)
    );
    read.accept(answered(&answer_ticks(0, PAGE_TICKS), false));

    let widened = read
        .next_page(PAGE_TICKS)
        .expect("the newest bar alone, after the overflow");
    assert_eq!(
        (widened.first_bar, widened.bars),
        (1, 1),
        "a page that held all of its bound widens the estimate and narrows the page"
    );
}

#[test]
fn a_page_under_the_learned_cap_that_comes_up_short_again_drops_the_cap() {
    let bars = footprint_window(
        &[
            candle_with_ticks(0, "100", COUNTED_TICKS),
            candle_with_ticks(MINUTE_MS, "100", COUNTED_TICKS),
            candle_with_ticks(2 * MINUTE_MS, "100", COUNTED_TICKS),
            candle_with_ticks(3 * MINUTE_MS, "100", COUNTED_TICKS),
        ],
        4 * MINUTE_MS,
    );
    let mut read = bid_read(bars, WIDE_BUDGET).expect("four bars are a window");

    read.next_page(WIDE_PAGE).expect("the newest bars first");
    read.accept(answered(&answer_ticks(0, FRAME_TICKS), false));

    let capped = read
        .next_page(WIDE_PAGE)
        .expect("the bars under the cut page");
    assert_eq!(
        (capped.first_bar, capped.bars),
        (2, 2),
        "the frame's first answer planned two counted bars"
    );
    read.accept(answered(&answer_ticks(0, 12), false));

    let narrower = read
        .next_page(WIDE_PAGE)
        .expect("the bars under the second cut");
    assert_eq!(
        (narrower.first_bar, narrower.bars),
        (3, 1),
        "a frame that carried fewer ticks than the plan drops the cap to its count"
    );
}

#[test]
fn a_bar_too_big_for_one_millisecond_is_incomplete_and_kept_out_of_the_readable_ticks() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the bar's page");

    let overflowed = feed.accept_page(
        answered(
            &[
                wire_tick(0, "100", "1", TICK_FLAG_BUY),
                wire_tick(0, "100", "1", TICK_FLAG_BUY),
            ],
            false,
        ),
        PAGE_BOUND,
    );

    assert_eq!(
        overflowed,
        PageOutcome::Finished,
        "a millisecond holding more ticks than a page ends the read"
    );
    assert!(
        feed.complete_ticks().is_empty(),
        "an incomplete bar's ticks never reach the observer"
    );
    assert_eq!(feed.incomplete_bars(), &[0]);
}

#[test]
fn a_budget_spent_inside_a_bar_leaves_it_incomplete() {
    let mut read = bid_read(one_minute(0), 2).expect("a bar and a budget");

    read.next_page(PAGE_BOUND).expect("the bar's page");
    read.accept(answered(
        &[
            wire_tick(1, "100", "1", TICK_FLAG_BUY),
            wire_tick(2, "100", "1", TICK_FLAG_BUY),
        ],
        false,
    ));

    assert!(
        read.next_page(PAGE_BOUND).is_none(),
        "the page's ticks spent the whole budget inside the bar"
    );
    let kept = read.finish();
    assert!(
        kept.ticks.is_empty(),
        "the bar is never kept half read, not even the pages it answered"
    );
    assert_eq!(kept.incomplete, Some(0));
}

#[test]
fn a_read_keeps_exactly_the_ticks_of_the_bars_it_took_whole() {
    let mut feed = FootprintFeed::default();
    feed.start(three_minutes(3 * MINUTE_MS), PriceBasis::Bid, PAGE_BOUND)
        .expect("the newest bar's page");
    feed.accept_page(
        answered(
            &[
                wire_tick(2 * MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(2 * MINUTE_MS + 7, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );
    let finished = feed.accept_page(
        answered(
            &[
                wire_tick(5, "100", "3", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS - 1, "100", "4", TICK_FLAG_BUY),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    assert_eq!(finished, PageOutcome::Finished);
    let ticks = feed.complete_ticks();
    assert_eq!(
        ticks.keys().copied().collect::<Vec<_>>(),
        vec![0, 2 * MINUTE_MS],
        "the bar no page reached has no trades"
    );
    assert_eq!(
        ticks[&0]
            .iter()
            .map(|trade| (trade.time_ms, trade.volume))
            .collect::<Vec<_>>(),
        vec![(5, Decimal::ZERO), (MINUTE_MS - 1, Decimal::ZERO)],
        "a window whose candles report no real volume counts every tick one trade of no volume"
    );
    assert_eq!(
        ticks[&(2 * MINUTE_MS)]
            .iter()
            .map(|trade| (trade.time_ms, trade.volume))
            .collect::<Vec<_>>(),
        vec![
            (2 * MINUTE_MS + 1, Decimal::ZERO),
            (2 * MINUTE_MS + 7, Decimal::ZERO),
        ]
    );
    assert!(feed.incomplete_bars().is_empty());
}

#[test]
fn a_bar_whose_candle_reported_a_real_volume_weighs_the_volume_each_tick_moved() {
    let bars = vec![BarSpan {
        open_ms: 0,
        end_ms: MINUTE_MS,
        tick_volume: 0,
        real_volume: true,
    }];
    let ticks = [
        wire_tick(1, "100", "2.5", TICK_FLAG_BUY),
        wire_tick(2, "100", "3", TICK_FLAG_SELL),
    ];

    let by_bar = group_ticks(&ticks, &bars, PriceBasis::Bid);

    assert_eq!(
        by_bar[&0]
            .iter()
            .map(|trade| trade.volume)
            .collect::<Vec<_>>(),
        vec![dec("2.5"), dec("3")],
        "the real-volume weighting weighs the real volume each tick moved"
    );
}

#[test]
fn a_page_hands_the_bars_it_took_whole_to_the_feed_before_the_read_ends() {
    let mut feed = FootprintFeed::default();
    feed.start(three_minutes(3 * MINUTE_MS), PriceBasis::Bid, PAGE_BOUND)
        .expect("the newest bar's page");
    let page_ticks = [wire_tick(2 * MINUTE_MS + 1, "100", "1", TICK_FLAG_BUY)];

    let next = feed.accept_page(answered(&page_ticks, true), PAGE_BOUND);

    assert!(
        matches!(next, PageOutcome::Next(_)),
        "the bars under the newest one are still to read"
    );
    let ticks = feed.complete_ticks();
    assert_eq!(
        ticks.keys().copied().collect::<Vec<_>>(),
        vec![2 * MINUTE_MS],
        "the page's bar is readable while the read is still going"
    );
    assert_eq!(ticks[&(2 * MINUTE_MS)].len(), 1);
    assert!(
        feed.incomplete_bars().is_empty(),
        "a bar no page has reached is not incomplete"
    );
}

#[test]
fn the_candles_tick_volume_sums_the_bars_opening_inside_the_range() {
    let mut feed = FootprintFeed::default();
    feed.start(
        footprint_window(
            &[
                candle_with_ticks(0, "100", 3),
                candle_with_ticks(MINUTE_MS, "100", 0),
                candle_with_ticks(2 * MINUTE_MS, "100", 5),
            ],
            3 * MINUTE_MS,
        ),
        PriceBasis::Bid,
        PAGE_BOUND,
    )
    .expect("the window's page");

    assert_eq!(
        feed.candle_tick_volume(0, 3 * MINUTE_MS),
        8,
        "every bar opening in the range counts, a bar without a count adding nothing"
    );
    assert_eq!(
        feed.candle_tick_volume(MINUTE_MS, 2 * MINUTE_MS),
        0,
        "a bar opening at the range's end lies outside it"
    );
    assert_eq!(
        feed.candle_tick_volume(2 * MINUTE_MS, 3 * MINUTE_MS),
        5,
        "only the bar opening inside the range counts"
    );
    assert_eq!(
        feed.candle_tick_volume(3 * MINUTE_MS, 4 * MINUTE_MS),
        0,
        "a range past the window sums nothing"
    );
}

#[test]
fn the_observer_reads_every_whole_bar_and_the_forming_bars_last_reread() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");
    feed.accept_page(
        answered(&[wire_tick(1, "100", "1", TICK_FLAG_BUY)], true),
        PAGE_BOUND,
    );

    feed.follow_forming_bar(forming(MINUTE_MS), Instant::now(), PAGE_BOUND)
        .page
        .expect("the forming bar's first read");
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let ticks = feed.complete_ticks();
    assert_eq!(
        ticks.keys().copied().collect::<Vec<_>>(),
        vec![0, MINUTE_MS],
        "the whole bar and the forming bar's whole re-read, each under its open"
    );
    assert_eq!(ticks[&0].len(), 1);
    assert_eq!(
        ticks[&MINUTE_MS]
            .iter()
            .map(|trade| (trade.time_ms, trade.side))
            .collect::<Vec<_>>(),
        vec![
            (MINUTE_MS + 1, TickSide::Buy),
            (MINUTE_MS + 2, TickSide::Sell),
        ]
    );
}

#[test]
fn the_forming_reread_replaces_the_forming_bar_ticks_and_is_throttled() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");
    feed.accept_page(
        answered(&[wire_tick(1, "100", "1", TICK_FLAG_BUY)], true),
        PAGE_BOUND,
    );

    let start = Instant::now();
    let step = feed.follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND);
    let first = step.page.expect("the forming bar's first read");
    assert_eq!(
        (first.first_bar, first.from_ms, first.to_ms),
        (0, MINUTE_MS, 2 * MINUTE_MS)
    );
    assert_eq!(
        feed.accept_live_page(
            answered(
                &[
                    wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                    wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                ],
                true,
            ),
            PAGE_BOUND,
        ),
        PageOutcome::Finished
    );
    assert_eq!(feed.complete_ticks()[&MINUTE_MS].len(), 2);

    let inside = start + FORMING_REREAD_INTERVAL / 2;
    let throttled = feed.follow_forming_bar(forming(MINUTE_MS), inside, PAGE_BOUND);
    assert_eq!(
        throttled.page, None,
        "a quote inside the interval reads nothing"
    );

    let after = start + FORMING_REREAD_INTERVAL;
    let next = feed.follow_forming_bar(forming(MINUTE_MS), after, PAGE_BOUND);
    let second = next.page.expect("the next re-read");
    assert_eq!(
        second.from_ms,
        MINUTE_MS + 2,
        "the re-read asks from the last millisecond the whole read reached"
    );
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                wire_tick(MINUTE_MS + 3, "100", "5", TICK_FLAG_BUY),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let ticks = feed.complete_ticks();
    assert_eq!(
        ticks[&MINUTE_MS].len(),
        3,
        "a whole re-read replaces the forming bar's ticks from the millisecond it asks from"
    );
    assert_eq!(ticks[&0].len(), 1, "other bars keep their ticks");
    assert!(feed.incomplete_bars().is_empty());
}

#[test]
fn the_incremental_reread_keeps_the_ticks_before_the_millisecond_it_asks_from() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    let first = feed
        .follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND)
        .page
        .expect("the forming bar's first read");
    assert_eq!(
        first.from_ms, MINUTE_MS,
        "the first read of the bar starts at its open"
    );
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let reread_at = start + FORMING_REREAD_INTERVAL;
    let second = feed
        .follow_forming_bar(forming(MINUTE_MS), reread_at, PAGE_BOUND)
        .page
        .expect("the next re-read");
    assert_eq!(
        (second.first_bar, second.from_ms, second.to_ms),
        (0, MINUTE_MS + 2, 2 * MINUTE_MS),
        "the re-read asks only from the last millisecond the whole read reached"
    );

    // MT5 added a tick to that millisecond: the page carries the millisecond again, whole.
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                wire_tick(MINUTE_MS + 2, "100", "3", TICK_FLAG_SELL),
                wire_tick(MINUTE_MS + 3, "100", "5", TICK_FLAG_BUY),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    assert_eq!(
        feed.complete_ticks()[&MINUTE_MS]
            .iter()
            .map(|trade| (trade.time_ms, trade.volume))
            .collect::<Vec<_>>(),
        vec![
            (MINUTE_MS + 1, Decimal::ZERO),
            (MINUTE_MS + 2, Decimal::ZERO),
            (MINUTE_MS + 2, Decimal::ZERO),
            (MINUTE_MS + 3, Decimal::ZERO),
        ],
        "the ticks before the asked millisecond are kept and the one asked for is counted once"
    );
    assert!(feed.incomplete_bars().is_empty());
}

#[test]
fn an_overflowing_reread_drops_the_forming_bar_and_the_next_one_starts_at_its_open() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    let first = feed
        .follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND)
        .page
        .expect("the forming bar's first read");
    assert_eq!(first.from_ms, MINUTE_MS);
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );
    assert_eq!(feed.complete_ticks()[&MINUTE_MS].len(), 2);

    let reread_at = start + FORMING_REREAD_INTERVAL;
    let resumed = feed
        .follow_forming_bar(forming(MINUTE_MS), reread_at, PAGE_BOUND)
        .page
        .expect("the next re-read");
    assert_eq!(resumed.from_ms, MINUTE_MS + 2);

    // The range from the resumed millisecond holds more ticks than a page: the incremental read has
    // no whole range to keep.
    assert_eq!(
        feed.accept_live_page(
            answered(
                &[
                    wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                    wire_tick(MINUTE_MS + 3, "100", "6", TICK_FLAG_BUY),
                ],
                false,
            ),
            PAGE_BOUND,
        ),
        PageOutcome::Finished
    );
    assert!(
        !feed.complete_ticks().contains_key(&MINUTE_MS),
        "the forming bar stopped being read whole, so it reads na"
    );

    let after_fallback = reread_at + FORMING_REREAD_INTERVAL;
    let following = feed
        .follow_forming_bar(forming(MINUTE_MS), after_fallback, PAGE_BOUND)
        .page
        .expect("the re-read after the fallback");
    assert_eq!(
        (following.first_bar, following.from_ms, following.to_ms),
        (0, MINUTE_MS, 2 * MINUTE_MS),
        "the fallback starts the re-read at the bar's open again"
    );
}

#[test]
fn a_reread_the_ea_cannot_answer_drops_the_forming_bar_and_the_next_one_starts_at_its_open() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    feed.follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND)
        .page
        .expect("the forming bar's first read");
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let reread_at = start + FORMING_REREAD_INTERVAL;
    let resumed = feed
        .follow_forming_bar(forming(MINUTE_MS), reread_at, PAGE_BOUND)
        .page
        .expect("the next re-read");
    assert_eq!(resumed.from_ms, MINUTE_MS + 2);

    assert!(
        feed.abandon_live_read(),
        "the forming bar lost its whole ticks"
    );
    assert!(!feed.complete_ticks().contains_key(&MINUTE_MS));

    let after_error = reread_at + FORMING_REREAD_INTERVAL;
    let next = feed
        .follow_forming_bar(forming(MINUTE_MS), after_error, PAGE_BOUND)
        .page
        .expect("the re-read after the error");
    assert_eq!(next.from_ms, MINUTE_MS, "it starts at the bar's open again");
}

#[test]
fn the_closing_read_resumes_from_the_last_millisecond_of_the_whole_reread() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    let opening = feed
        .follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND)
        .page
        .expect("the forming bar's read");
    assert_eq!(opening.from_ms, MINUTE_MS);
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let closed_at = start + Duration::from_millis(200);
    let closing = feed.follow_forming_bar(forming(2 * MINUTE_MS), closed_at, PAGE_BOUND);
    let closing_page = closing.page.expect("the closed bar's last read");
    assert_eq!(
        (
            closing_page.first_bar,
            closing_page.from_ms,
            closing_page.to_ms
        ),
        (0, MINUTE_MS + 2, 2 * MINUTE_MS),
        "the last read of the closed bar resumes where the whole re-read stopped"
    );

    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                wire_tick(MINUTE_MS + 5, "100", "4", TICK_FLAG_BUY),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    assert_eq!(
        feed.complete_ticks()[&MINUTE_MS]
            .iter()
            .map(|trade| (trade.time_ms, trade.volume))
            .collect::<Vec<_>>(),
        vec![
            (MINUTE_MS + 1, Decimal::ZERO),
            (MINUTE_MS + 2, Decimal::ZERO),
            (MINUTE_MS + 5, Decimal::ZERO),
        ],
        "the closed bar holds the ticks before the resumed millisecond and those from it on, one trade each"
    );
    assert!(feed.incomplete_bars().is_empty());
}

#[test]
fn a_closing_read_that_overflows_its_page_is_read_again_from_the_bar_open() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    feed.follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND)
        .page
        .expect("the forming bar's read");
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 1, "100", "2", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let closed_at = start + Duration::from_millis(200);
    feed.follow_forming_bar(forming(2 * MINUTE_MS), closed_at, PAGE_BOUND)
        .page
        .expect("the closed bar's last read");

    let restarted = feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 2, "100", "1", TICK_FLAG_SELL),
                wire_tick(MINUTE_MS + 3, "100", "6", TICK_FLAG_BUY),
            ],
            false,
        ),
        PAGE_BOUND,
    );
    assert_eq!(
        restarted,
        PageOutcome::Next(TickPage {
            first_bar: 0,
            bars: 1,
            from_ms: MINUTE_MS,
            to_ms: 2 * MINUTE_MS,
            max_ticks: PAGE_BOUND,
        }),
        "a closed bar has no later read to fall back on, so it is read from its open"
    );
    assert!(
        !feed.complete_ticks().contains_key(&MINUTE_MS),
        "the bar reads na until that whole read lands"
    );
}

#[test]
fn a_closed_bar_is_reread_to_its_end_and_becomes_complete() {
    let mut feed = FootprintFeed::default();
    feed.start(
        vec![
            BarSpan {
                open_ms: 0,
                end_ms: MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
            BarSpan {
                open_ms: MINUTE_MS,
                end_ms: 2 * MINUTE_MS,
                tick_volume: 0,
                real_volume: false,
            },
        ],
        PriceBasis::Bid,
        PAGE_BOUND,
    )
    .expect("the newest bar's page");
    feed.accept_page(
        answered(&[wire_tick(MINUTE_MS, "100", "1", TICK_FLAG_BUY)], true),
        PAGE_BOUND,
    );
    feed.accept_page(
        answered(&[wire_tick(1, "100", "3", TICK_FLAG_BUY)], true),
        PAGE_BOUND,
    );

    let start = Instant::now();
    let opening = feed.follow_forming_bar(forming(MINUTE_MS), start, PAGE_BOUND);
    assert!(opening.page.is_some(), "the forming bar's first read");
    assert!(
        opening.ticks_dropped,
        "the window's read of the forming bar stops before the broker's time"
    );
    feed.accept_live_page(
        answered(&[wire_tick(MINUTE_MS, "100", "2", TICK_FLAG_SELL)], true),
        PAGE_BOUND,
    );
    assert_eq!(feed.complete_ticks()[&MINUTE_MS].len(), 1);

    let closed_at = start + Duration::from_millis(200);
    let closing = feed.follow_forming_bar(forming(2 * MINUTE_MS), closed_at, PAGE_BOUND);
    assert!(
        closing.ticks_dropped,
        "the closed bar reads na until its last read lands"
    );
    let closing_page = closing.page.expect("the closed bar's last read");
    assert_eq!(
        (closing_page.from_ms, closing_page.to_ms),
        (MINUTE_MS, 2 * MINUTE_MS),
        "the bar is read to its own end"
    );
    assert!(
        !feed.complete_ticks().contains_key(&MINUTE_MS),
        "a closed bar without its last read yet has no footprint"
    );

    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 10, "100", "1", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 20, "100", "4", TICK_FLAG_SELL),
            ],
            true,
        ),
        PAGE_BOUND,
    );

    let ticks = feed.complete_ticks();
    assert_eq!(
        ticks[&MINUTE_MS].len(),
        2,
        "the last read makes the closed bar complete"
    );
    assert_eq!(ticks[&0].len(), 1);
    assert!(feed.incomplete_bars().is_empty());
}

#[test]
fn a_live_read_that_stops_inside_the_closed_bar_leaves_it_without_a_footprint() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let start = Instant::now();
    let opening = feed.follow_forming_bar(forming(0), start, PAGE_BOUND);
    assert!(opening.page.is_some(), "the forming bar's read");

    let closed_at = start + Duration::from_millis(200);
    let closing = feed.follow_forming_bar(forming(MINUTE_MS), closed_at, PAGE_BOUND);
    assert!(closing.page.is_some(), "the closed bar's last read");

    feed.accept_live_page(
        answered(
            &[
                wire_tick(0, "100", "1", TICK_FLAG_BUY),
                wire_tick(0, "100", "1", TICK_FLAG_BUY),
            ],
            false,
        ),
        PAGE_BOUND,
    );

    assert!(feed.complete_ticks().is_empty());
    assert_eq!(feed.incomplete_bars(), &[0]);
}

#[test]
fn a_page_of_a_dropped_read_is_idle() {
    let mut feed = FootprintFeed::default();

    assert_eq!(
        feed.accept_page(answered(&[], true), PAGE_BOUND),
        PageOutcome::Idle,
        "a feed told to forget its window ignores the answer"
    );
    assert_eq!(
        feed.accept_live_page(answered(&[], true), PAGE_BOUND),
        PageOutcome::Idle,
        "a feed with no live read ignores the answer"
    );
}

#[test]
fn a_chart_without_a_window_follows_no_forming_bar() {
    let mut feed = FootprintFeed::default();

    let step = feed.follow_forming_bar(forming(MINUTE_MS), Instant::now(), PAGE_BOUND);

    assert_eq!(step.page, None, "no window, no forming bar to read");
    assert!(!step.ticks_dropped);
}

#[test]
fn a_page_that_brings_no_tick_is_not_a_read_of_the_bar() {
    let mut read = bid_read(one_minute(0), WIDE_BUDGET).expect("a one-bar window");
    read.next_page(PAGE_BOUND).expect("the bar's page");

    read.accept(answered(&[], false));
    let kept = read.finish();

    assert!(kept.ticks.is_empty());
    assert_eq!(
        kept.incomplete, None,
        "an empty page leaves nothing half read"
    );
}

#[test]
fn a_live_read_costs_one_page_while_it_fits() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");

    let step = feed.follow_forming_bar(forming(MINUTE_MS), Instant::now(), PAGE_BOUND);
    let page = step.page.expect("the forming bar's read");

    assert_eq!(
        page,
        TickPage {
            first_bar: 0,
            bars: 1,
            from_ms: MINUTE_MS,
            to_ms: 2 * MINUTE_MS,
            max_ticks: PAGE_BOUND,
        },
        "the live read is a one-bar window"
    );
}

#[test]
fn a_quote_tick_trades_at_its_bid_whether_or_not_it_quotes_an_ask() {
    // The price of a bid-built symbol: the bid its quote moved, since a tick of such a feed carries no
    // last price of its own.
    let quote = MarketTick {
        bid: "25657.69".to_string(),
        ask: "25658.99".to_string(),
        last: "0".to_string(),
        ..wire_tick(1, "0", "0", 0)
    };
    assert_eq!(
        footprint_trade(&quote, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("25657.69")),
        "a tick without a last price trades at its bid"
    );
    let bid_only = MarketTick {
        ask: "0".to_string(),
        ..quote.clone()
    };
    assert_eq!(
        footprint_trade(&bid_only, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.price),
        Some(dec("25657.69")),
        "without an ask the bid still names the price"
    );
}

#[test]
fn a_tick_flagged_both_ways_converts_with_no_side_of_its_own() {
    let tick = wire_tick(1, "1.5", "0", 2 | 4 | TICK_FLAG_BUY | TICK_FLAG_SELL);
    assert_eq!(
        footprint_trade(&tick, bid_rule(TradeWeighting::TradeCount)).map(|trade| trade.side),
        Some(TickSide::Unknown)
    );
}

#[test]
fn live_edge_ms_advances_to_the_last_tick_of_a_whole_forming_reread() {
    let mut feed = FootprintFeed::default();
    feed.start(one_minute(0), PriceBasis::Bid, PAGE_BOUND)
        .expect("the window's page");
    feed.follow_forming_bar(forming(MINUTE_MS), Instant::now(), PAGE_BOUND)
        .page
        .expect("the forming bar's read");
    assert_eq!(
        feed.live_edge_ms(),
        Some(MINUTE_MS),
        "before the first forming re-read lands the edge is the forming bar's own open"
    );
    feed.accept_live_page(
        answered(
            &[
                wire_tick(MINUTE_MS + 10, "100", "1", TICK_FLAG_BUY),
                wire_tick(MINUTE_MS + 25, "100", "1", TICK_FLAG_BUY),
            ],
            true,
        ),
        PAGE_BOUND,
    );
    assert_eq!(feed.live_edge_ms(), Some(MINUTE_MS + 25));
}

#[test]
fn keep_complete_bar_evicts_oldest_closed_bars_past_budget() {
    let mut feed = FootprintFeed::default();
    let oldest = vec![
        FootprintTick {
            time_ms: 1,
            price: dec("100"),
            volume: Decimal::ONE,
            side: TickSide::Buy,
        },
        FootprintTick {
            time_ms: 2,
            price: dec("100"),
            volume: Decimal::ONE,
            side: TickSide::Sell,
        },
    ];
    let middle = vec![FootprintTick {
        time_ms: MINUTE_MS + 1,
        price: dec("100"),
        volume: Decimal::ONE,
        side: TickSide::Buy,
    }];
    let newest = vec![FootprintTick {
        time_ms: 2 * MINUTE_MS + 1,
        price: dec("100"),
        volume: Decimal::ONE,
        side: TickSide::Buy,
    }];
    feed.keep_complete_bar(0, oldest);
    feed.keep_complete_bar(MINUTE_MS, middle);
    feed.keep_complete_bar(2 * MINUTE_MS, newest);

    feed.trim_complete_bars_to_budget(2 * MINUTE_MS, 2);

    let kept = feed.complete_ticks();
    assert!(!kept.contains_key(&0), "the oldest closed bar was evicted");
    assert!(kept.contains_key(&MINUTE_MS), "the middle bar fits budget");
    assert!(kept.contains_key(&(2 * MINUTE_MS)), "the kept bar stays");
}

#[test]
fn keep_complete_bar_keeps_a_single_bar_whose_trades_outnumber_the_budget() {
    let mut feed = FootprintFeed::default();
    feed.keep_complete_bar(
        0,
        vec![
            FootprintTick {
                time_ms: 1,
                price: dec("100"),
                volume: Decimal::ONE,
                side: TickSide::Buy,
            },
            FootprintTick {
                time_ms: 2,
                price: dec("100"),
                volume: Decimal::ONE,
                side: TickSide::Sell,
            },
            FootprintTick {
                time_ms: 3,
                price: dec("100"),
                volume: Decimal::ONE,
                side: TickSide::Buy,
            },
        ],
    );

    feed.trim_complete_bars_to_budget(MINUTE_MS, 1);

    assert_eq!(
        feed.complete_ticks().len(),
        1,
        "one bar is the whole budget, so the trim evicts nothing"
    );
}
