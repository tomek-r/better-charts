//! The trades of every bar a chart tick read draws, the closed bars' kept encoded and the forming
//! bar's kept raw, and the footprints computed from them.

use super::super::events::FootprintChart;
use super::super::BarRange;
use super::{ClosedBarsChange, TickBarFootprintEvents, TickBarFootprints};
use crate::chart_tick_read::{open_ms_of, BarTrades, DrawPhase, TickBarsDraw};
use rust_decimal::Decimal;
use std::collections::BTreeMap;
use trading_core::footprint::{
    bar_footprint, BarFootprint, FootprintSettings, FootprintTick, TickSide,
};
use trading_core::tick_bars::TickBar;

/// The decimal `value` names.
fn dec(value: &str) -> Decimal {
    value.parse().expect("a decimal")
}

/// A tenth of a point, the tick size the footprints row with.
const MINTICK: &str = "0.1";

/// The tick size the footprints row with.
fn mintick() -> Decimal {
    dec(MINTICK)
}

/// The open chart the footprint events of these cases belong to.
const CHART_ID: &str = "chart-1";

/// The symbol the chart of these cases shows.
const SYMBOL: &str = "NAS100";

/// The interval the chart of these cases shows.
const TIMEFRAME: &str = "tick";

/// One buy trade of one at `price`, at `time_ms`.
fn trade(time_ms: i64, price: &str) -> FootprintTick {
    FootprintTick {
        time_ms,
        price: dec(price),
        volume: Decimal::ONE,
        side: TickSide::Buy,
    }
}

/// A bar at `time_s` whose four prices are `price`, of one tick's volume.
fn bar(time_s: i64, price: &str) -> TickBar {
    let price = dec(price);
    TickBar {
        time_s,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1,
    }
}

/// A draw of `phase` holding `bar_trades` under `bars`, every bar's raw trades encoded as the read
/// carries them.
fn draw(phase: DrawPhase, bars: Vec<TickBar>, bar_trades: Vec<Vec<FootprintTick>>) -> TickBarsDraw {
    TickBarsDraw {
        phase,
        bars,
        bar_trades: bar_trades
            .iter()
            .map(|trades| BarTrades::from(trades.as_slice()))
            .collect(),
        more: true,
    }
}

/// The settings the footprints are computed with: one tick per row.
fn settings() -> FootprintSettings {
    FootprintSettings {
        ticks_per_row: 1,
        va_percent: dec("70"),
        imbalance_percent: dec("300"),
    }
}

/// The opening draw of the three bars at 100, 101 and 102 seconds the cases build on: trades at
/// "1.0" and "1.1", one in the first bar, two in the second, one in the forming third.
fn opening() -> TickBarsDraw {
    draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0"), bar(101, "1.0"), bar(102, "1.0")],
        vec![
            vec![trade(100_000, "1.0")],
            vec![trade(101_000, "1.0"), trade(101_001, "1.1")],
            vec![trade(102_000, "1.0")],
        ],
    )
}

/// The footprints [`opening`] stores, which every later draw of the chart extends.
fn footprints_with_opening() -> TickBarFootprints {
    let mut footprints = TickBarFootprints::default();
    footprints.apply_draw(&mut opening());
    footprints
}

/// The draw of a live read that extends the forming bar at 102 and opens the bar at 103.
fn live_draw() -> TickBarsDraw {
    draw(
        DrawPhase::Live,
        vec![bar(102, "1.0"), bar(103, "1.0")],
        vec![vec![trade(102_001, "1.1")], vec![trade(103_000, "1.0")]],
    )
}

/// The draw of an older read that puts the bars at 98 and 99 in front of the closed ones.
fn older_draw() -> TickBarsDraw {
    draw(
        DrawPhase::Older,
        vec![bar(98, "1.0"), bar(99, "1.0")],
        vec![vec![trade(98_000, "1.0")], vec![trade(99_000, "1.0")]],
    )
}

/// The draw of a live read that extends the forming bar at 103 and closes nothing.
fn live_draw_of_103_alone() -> TickBarsDraw {
    draw(
        DrawPhase::Live,
        vec![bar(103, "1.0")],
        vec![vec![trade(103_001, "1.1")]],
    )
}

/// The draw of a live read that extends the forming bar at 103 and opens the bar at 104.
fn live_draw_closing_103() -> TickBarsDraw {
    draw(
        DrawPhase::Live,
        vec![bar(103, "1.0"), bar(104, "1.0")],
        vec![vec![trade(103_001, "1.1")], vec![trade(104_000, "1.0")]],
    )
}

/// The chart the footprint events of these cases name, its bars rowed with `mintick`.
fn chart_with(mintick: Decimal) -> FootprintChart {
    FootprintChart {
        chart_id: CHART_ID.to_owned(),
        symbol: SYMBOL.to_owned(),
        timeframe: TIMEFRAME.to_owned(),
        mintick,
    }
}

/// The chart the footprint events of these cases name, its bars rowed with [`mintick`].
fn chart() -> FootprintChart {
    chart_with(mintick())
}

/// The settings the footprints are computed with, `ticks_per_row` ticks to a row.
fn settings_with(ticks_per_row: u32) -> FootprintSettings {
    let mut rowed = settings();
    rowed.ticks_per_row = ticks_per_row;
    rowed
}

/// The footprint events the chart publishes for `draw`, as its tick read publishes them: the window or
/// the bars the draw finished. The forming bar, which the read adds with the bars of its draw, is left
/// out.
fn publish_draw(footprints: &mut TickBarFootprints, draw: TickBarsDraw) -> TickBarFootprintEvents {
    publish_draw_for(footprints, draw, &chart(), &settings())
}

/// The footprint events the chart named `chart` publishes for `draw`, its bars rowed with `settings`.
fn publish_draw_for(
    footprints: &mut TickBarFootprints,
    mut draw: TickBarsDraw,
    chart: &FootprintChart,
    settings: &FootprintSettings,
) -> TickBarFootprintEvents {
    let change = footprints.apply_draw(&mut draw);
    footprints.closed_bars_events(&change, chart, settings)
}

/// The footprints of a chart that has drawn [`opening`] and published its window, which the bars of a
/// later draw merge into.
fn footprints_holding_window() -> TickBarFootprints {
    let mut footprints = TickBarFootprints::default();
    let events = publish_draw(&mut footprints, opening());
    assert!(
        events.window.is_some(),
        "an opening draw publishes the whole window, never the bars it finished"
    );
    footprints
}

/// The open times of `bars`, in the order the bars hold them.
fn open_times(bars: &[BarFootprint]) -> Vec<i64> {
    bars.iter().map(|bar| bar.open_ms).collect()
}

/// Merges `bars` into `held` by open time, as the chart merges a closed-bars event into the window it
/// holds.
fn merge_bars(held: &mut BTreeMap<i64, BarFootprint>, bars: Vec<BarFootprint>) {
    for bar in bars {
        held.insert(bar.open_ms, bar);
    }
}

/// The open time of every closed footprint, in the order the footprints hold them.
fn closed_open_ms(footprints: &TickBarFootprints) -> Vec<i64> {
    footprints
        .closed_footprints(mintick(), &settings())
        .iter()
        .map(|bar| bar.open_ms)
        .collect()
}

/// The row basis of the bars at `prices`, in that order: each bar's high, low and close are its
/// own price.
fn flat_basis(prices: &[&str]) -> Vec<BarRange> {
    prices
        .iter()
        .map(|price| {
            let price = dec(price);
            BarRange {
                high: price,
                low: price,
                close: price,
            }
        })
        .collect()
}

#[test]
fn an_opening_draws_the_closed_footprints_and_the_forming_one() {
    let mut footprints = TickBarFootprints::default();
    assert!(footprints.is_empty(), "no draw has stored a bar yet");

    let change = footprints.apply_draw(&mut opening());

    assert_eq!(change, ClosedBarsChange::Replaced);
    assert!(!footprints.is_empty());
    let closed = footprints.closed_footprints(mintick(), &settings());
    assert_eq!(
        closed.iter().map(|bar| bar.open_ms).collect::<Vec<_>>(),
        [100_000, 101_000]
    );
    assert_eq!(
        closed.iter().map(|bar| bar.buy_trades).collect::<Vec<_>>(),
        [1, 2]
    );
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the newest bar still forms");
    assert_eq!(forming.open_ms, 102_000);
    assert_eq!(forming.buy_trades, 1);
}

#[test]
fn a_live_draw_extends_the_forming_bar_and_closes_it() {
    let mut footprints = footprints_with_opening();

    let change = footprints.apply_draw(&mut live_draw());

    assert_eq!(
        change,
        ClosedBarsChange::Finished(vec![102_000]),
        "the bar at 102 closed"
    );
    let closed = footprints.closed_footprints(mintick(), &settings());
    assert_eq!(
        closed.iter().map(|bar| bar.open_ms).collect::<Vec<_>>(),
        [100_000, 101_000, 102_000]
    );
    assert_eq!(
        closed.last().expect("the bar at 102 closed").buy_trades,
        2,
        "the trade it held is kept and the live one appended"
    );
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the newest bar still forms");
    assert_eq!(forming.open_ms, 103_000);
    assert_eq!(forming.buy_trades, 1);
}

#[test]
fn a_live_draw_of_the_forming_bar_alone_closes_nothing() {
    let mut footprints = footprints_with_opening();
    footprints.apply_draw(&mut live_draw());

    let change = footprints.apply_draw(&mut draw(
        DrawPhase::Live,
        vec![bar(103, "1.0")],
        vec![vec![trade(103_001, "1.1")]],
    ));

    assert_eq!(change, ClosedBarsChange::Unchanged, "no bar closed");
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the bar at 103 still forms");
    assert_eq!(forming.buy_trades, 2, "the live trade was appended");
    assert_eq!(
        footprints.closed_footprints(mintick(), &settings()).len(),
        3,
        "the closed bars are unchanged"
    );
}

#[test]
fn an_older_draw_puts_its_bars_in_front_of_the_closed_ones() {
    let mut footprints = footprints_with_opening();

    let change = footprints.apply_draw(&mut older_draw());

    assert_eq!(
        change,
        ClosedBarsChange::Finished(vec![98_000, 99_000]),
        "every bar of an older draw is closed"
    );
    assert_eq!(
        closed_open_ms(&footprints),
        [98_000, 99_000, 100_000, 101_000]
    );
}

#[test]
fn a_rebuilt_draw_replaces_every_bar() {
    let mut footprints = footprints_with_opening();

    let change = footprints.apply_draw(&mut draw(
        DrawPhase::Rebuilt,
        vec![bar(200, "1.0"), bar(201, "1.0")],
        vec![vec![trade(200_000, "1.0")], vec![trade(201_000, "1.0")]],
    ));

    assert_eq!(change, ClosedBarsChange::Replaced);
    assert_eq!(
        closed_open_ms(&footprints),
        [200_000],
        "only the rebuilt closed bar stands"
    );
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the newest bar still forms");
    assert_eq!(forming.open_ms, 201_000);
}

#[test]
fn a_bar_without_trades_is_left_out_of_the_closed_footprints() {
    let mut footprints = TickBarFootprints::default();
    footprints.apply_draw(&mut draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0"), bar(101, "1.0"), bar(102, "1.0")],
        vec![
            vec![trade(100_000, "1.0")],
            Vec::new(),
            vec![trade(102_000, "1.0")],
        ],
    ));

    assert_eq!(
        closed_open_ms(&footprints),
        [100_000],
        "the bar at 101 without trades names no footprint"
    );
}

#[test]
fn the_row_basis_holds_the_finished_opening_bars_until_a_rebuilt_draw_replaces_them() {
    let mut footprints = footprints_with_opening();
    let opening_basis = flat_basis(&["1.0", "1.0"]);

    assert_eq!(footprints.row_basis(), opening_basis);

    footprints.apply_draw(&mut live_draw());
    assert_eq!(
        footprints.row_basis(),
        opening_basis,
        "a live draw moves no row"
    );

    footprints.apply_draw(&mut older_draw());
    assert_eq!(
        footprints.row_basis(),
        opening_basis,
        "an older draw moves no row"
    );

    footprints.apply_draw(&mut draw(
        DrawPhase::Rebuilt,
        vec![bar(200, "2.0"), bar(201, "2.1")],
        vec![vec![trade(200_000, "2.0")], vec![trade(201_000, "2.1")]],
    ));
    assert_eq!(
        footprints.row_basis(),
        flat_basis(&["2.0", "2.1"]),
        "a rebuilt draw is the new basis the rows are measured over"
    );
}

#[test]
fn a_draw_that_differs_only_in_its_unfinished_bar_bases_the_rows_the_same() {
    let mut first = TickBarFootprints::default();
    first.apply_draw(&mut opening());
    let mut second = TickBarFootprints::default();
    second.apply_draw(&mut draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0"), bar(101, "1.0"), bar(102, "9.9")],
        vec![
            vec![trade(100_000, "1.0")],
            vec![trade(101_000, "1.0"), trade(101_001, "1.1")],
            vec![trade(102_000, "9.9")],
        ],
    ));

    assert_eq!(first.row_basis(), flat_basis(&["1.0", "1.0"]));
    assert_eq!(
        first.row_basis(),
        second.row_basis(),
        "the newest, unfinished bar moves no row"
    );
}

#[test]
fn a_window_of_two_bars_bases_the_rows_on_its_whole_window() {
    let mut footprints = TickBarFootprints::default();

    footprints.apply_draw(&mut draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0"), bar(101, "2.0")],
        vec![vec![trade(100_000, "1.0")], vec![trade(101_000, "2.0")]],
    ));

    assert_eq!(footprints.row_basis(), flat_basis(&["1.0", "2.0"]));
}

#[test]
fn changing_the_settings_recomputes_the_closed_footprints() {
    let mut footprints = TickBarFootprints::default();
    footprints.apply_draw(&mut draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0"), bar(101, "1.0")],
        vec![
            vec![trade(100_000, "1.0"), trade(100_001, "1.1")],
            vec![trade(101_000, "1.0")],
        ],
    ));

    // The closed bar's trades span "1.0" and "1.1": at one tick per row they row apart, at two they
    // share a row.
    let closed = footprints.closed_footprints(mintick(), &settings());
    let first = closed.first().expect("the bar at 100 closed");
    assert_eq!(first.open_ms, 100_000);
    assert_eq!(first.rows.len(), 2, "one tick per row");

    let mut settings = settings();
    settings.ticks_per_row = 2;
    let closed = footprints.closed_footprints(mintick(), &settings);
    let first = closed.first().expect("the bar at 100 closed");
    assert_eq!(first.rows.len(), 1, "two ticks per row");
}

#[test]
fn opening_and_rebuilt_draws_reset_the_held_trades() {
    let mut footprints = footprints_with_opening();
    assert_eq!(closed_open_ms(&footprints), vec![100_000, 101_000]);

    footprints.apply_draw(&mut draw(
        DrawPhase::Rebuilt,
        vec![bar(200, "2.0"), bar(201, "2.0")],
        vec![vec![trade(200_000, "2.0")], vec![trade(201_000, "2.0")]],
    ));

    assert_eq!(footprints.total_trades(), 2);
    assert_eq!(closed_open_ms(&footprints), vec![200_000]);
}

/// The trades each large closed bar holds: the case proves every closed bar keeps its trades,
/// however many the chart holds.
const LARGE_CLOSED_BAR_TRADES: usize = 100_000;
/// The closed bars the large-store opening draws before its forming bar.
const LARGE_CLOSED_BAR_COUNT: usize = 5;
/// The prices the large-store trades cycle through: few, so their encoding stays small.
const LARGE_PRICES: [&str; 2] = ["1.0", "1.1"];

/// `count` buy trades of one, a millisecond apart from `first_ms`, their price cycling through
/// `prices`.
fn trades_of_bar(first_ms: i64, prices: &[Decimal], count: usize) -> Vec<FootprintTick> {
    (0..count)
        .map(|index| {
            let offset = i64::try_from(index).expect("a trade index an i64 counts");
            FootprintTick {
                time_ms: first_ms + offset,
                price: prices[index % prices.len()],
                volume: Decimal::ONE,
                side: TickSide::Buy,
            }
        })
        .collect()
}

#[test]
fn a_store_past_five_hundred_thousand_trades_keeps_its_oldest_closed_bar() {
    let prices: Vec<Decimal> = LARGE_PRICES.iter().map(|price| dec(price)).collect();
    let mut bars: Vec<TickBar> = (0..LARGE_CLOSED_BAR_COUNT)
        .map(|index| {
            bar(
                100 + i64::try_from(index).expect("a bar index an i64 counts"),
                "1.0",
            )
        })
        .collect();
    let mut bar_trades: Vec<Vec<FootprintTick>> = bars
        .iter()
        .map(|bar| trades_of_bar(open_ms_of(bar), &prices, LARGE_CLOSED_BAR_TRADES))
        .collect();
    bars.push(bar(105, "1.0"));
    bar_trades.push(vec![trade(105_000, "1.0")]);
    let mut footprints = TickBarFootprints::default();
    footprints.apply_draw(&mut draw(DrawPhase::Opening, bars, bar_trades));

    footprints.apply_draw(&mut draw(
        DrawPhase::Live,
        vec![bar(105, "1.0"), bar(106, "1.0")],
        vec![vec![trade(105_001, "1.1")], vec![trade(106_000, "1.0")]],
    ));

    assert_eq!(
        footprints.total_trades(),
        LARGE_CLOSED_BAR_COUNT * LARGE_CLOSED_BAR_TRADES + 3
    );
    let closed = footprints.closed_footprints(mintick(), &settings());
    let oldest = closed.first().expect("the oldest closed bar stays");
    assert_eq!(oldest.open_ms, open_ms_of(&bar(100, "1.0")));
    assert_eq!(oldest.buy_trades, 100_000);
}

#[test]
fn the_footprints_equal_the_bar_footprints_of_every_bars_raw_trades() {
    let mut footprints = footprints_with_opening();
    footprints.apply_draw(&mut live_draw());
    footprints.apply_draw(&mut live_draw_of_103_alone());
    footprints.apply_draw(&mut older_draw());

    let raw_bars = [
        (98_000, vec![trade(98_000, "1.0")]),
        (99_000, vec![trade(99_000, "1.0")]),
        (100_000, vec![trade(100_000, "1.0")]),
        (101_000, vec![trade(101_000, "1.0"), trade(101_001, "1.1")]),
        (102_000, vec![trade(102_000, "1.0"), trade(102_001, "1.1")]),
        (103_000, vec![trade(103_000, "1.0"), trade(103_001, "1.1")]),
    ];
    let (forming, closed_bars) = raw_bars.split_last().expect("the newest bar still forms");

    for ticks_per_row in [1, 2, 5] {
        let row_settings = settings_with(ticks_per_row);
        let expected_closed: Vec<BarFootprint> = closed_bars
            .iter()
            .map(|(open_ms, trades)| {
                bar_footprint(*open_ms, trades, mintick(), &row_settings)
                    .expect("a bar of trades names a footprint")
            })
            .collect();
        assert_eq!(
            footprints.closed_footprints(mintick(), &row_settings),
            expected_closed,
            "every closed bar's footprint at {ticks_per_row} ticks per row"
        );
        let (forming_open_ms, forming_trades) = forming;
        assert_eq!(
            footprints.forming_footprint(mintick(), &row_settings),
            bar_footprint(*forming_open_ms, forming_trades, mintick(), &row_settings),
            "the forming bar's footprint at {ticks_per_row} ticks per row"
        );
    }
}

#[test]
fn an_older_draw_into_an_empty_store_forms_its_newest_bar() {
    let mut footprints = TickBarFootprints::default();

    let change = footprints.apply_draw(&mut older_draw());

    assert_eq!(
        change,
        ClosedBarsChange::Finished(vec![98_000, 99_000]),
        "every bar of an older draw is finished"
    );
    assert_eq!(closed_open_ms(&footprints), [98_000]);
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the newest older bar forms");
    assert_eq!(forming.open_ms, 99_000);
    assert_eq!(forming.buy_trades, 1);
}

#[test]
fn a_live_draw_that_closes_a_bar_publishes_only_that_bar() {
    let mut footprints = footprints_holding_window();

    let events = publish_draw(&mut footprints, live_draw());

    assert!(
        events.window.is_none(),
        "the chart keeps the window it holds"
    );
    let closed = events.closed.expect("the bar at 102 closed");
    assert_eq!(open_times(&closed.bars), [102_000]);
    let finished = closed.bars.first().expect("the bar at 102 closed");
    assert_eq!(finished.buy_trades, 2, "the bar holds both trades");
    assert_eq!(closed.chart_id, CHART_ID);
    assert_eq!(closed.symbol, SYMBOL);
    assert_eq!(closed.timeframe, TIMEFRAME);
    assert_eq!(closed.ticks_per_row, settings().ticks_per_row);
    assert!(
        events.forming.is_none(),
        "the forming bar goes out with the bars of the draw, not with the finished ones"
    );
}

#[test]
fn an_older_draw_publishes_only_the_bars_it_added() {
    let mut footprints = footprints_holding_window();

    let events = publish_draw(&mut footprints, older_draw());

    assert!(
        events.window.is_none(),
        "the chart keeps the window it holds"
    );
    let closed = events.closed.expect("the older draw closed its bars");
    assert_eq!(open_times(&closed.bars), [98_000, 99_000]);
}

#[test]
fn a_live_draw_that_closes_nothing_publishes_no_footprint_bar() {
    let mut footprints = footprints_holding_window();
    publish_draw(&mut footprints, live_draw());

    let events = publish_draw(&mut footprints, live_draw_of_103_alone());

    assert!(
        events.window.is_none(),
        "the window the chart holds stands as it was"
    );
    assert!(events.closed.is_none(), "no bar closed");
}

#[test]
fn a_live_draw_after_other_settings_publishes_the_whole_window() {
    let mut footprints = footprints_holding_window();
    let row_settings = settings_with(2);

    let events = publish_draw_for(&mut footprints, live_draw(), &chart(), &row_settings);

    assert!(
        events.closed.is_none(),
        "a finished bar merges only into a window of the same settings"
    );
    let window = events.window.expect("the whole window again");
    assert_eq!(window.ticks_per_row, row_settings.ticks_per_row);
    assert_eq!(open_times(&window.bars), [100_000, 101_000, 102_000]);
}

#[test]
fn a_live_draw_of_another_tick_size_publishes_the_whole_window() {
    let mut footprints = footprints_holding_window();
    let finer_chart = chart_with(dec("0.01"));

    let events = publish_draw_for(&mut footprints, live_draw(), &finer_chart, &settings());

    assert!(
        events.closed.is_none(),
        "a finished bar merges only into a window rowed with the same tick size"
    );
    let window = events.window.expect("the whole window again");
    assert_eq!(open_times(&window.bars), [100_000, 101_000, 102_000]);
}

#[test]
fn a_closed_bars_event_follows_the_window_the_other_settings_published() {
    let mut footprints = footprints_holding_window();
    let row_settings = settings_with(2);
    publish_draw_for(&mut footprints, live_draw(), &chart(), &row_settings);
    let closing_draw = live_draw_closing_103();

    let events = publish_draw_for(&mut footprints, closing_draw, &chart(), &row_settings);

    assert!(
        events.window.is_none(),
        "the chart holds the window those settings row"
    );
    let closed = events.closed.expect("the bar at 103 closed");
    assert_eq!(open_times(&closed.bars), [103_000]);
}

#[test]
fn a_live_draw_before_any_window_was_published_publishes_the_whole_window() {
    let mut footprints = footprints_with_opening();

    let events = publish_draw(&mut footprints, live_draw());

    assert!(
        events.closed.is_none(),
        "no window reached the chart, so its bars merge into none"
    );
    let window = events.window.expect("no window reached the chart yet");
    assert_eq!(open_times(&window.bars), [100_000, 101_000, 102_000]);
}

#[test]
fn merging_the_opening_window_with_the_finished_bars_gives_the_closed_footprints() {
    let mut footprints = TickBarFootprints::default();
    let mut merged: BTreeMap<i64, BarFootprint> = BTreeMap::new();

    let opening_events = publish_draw(&mut footprints, opening());
    let window = opening_events.window.expect("the opening window");
    merge_bars(&mut merged, window.bars);
    let live_events = publish_draw(&mut footprints, live_draw());
    let live_closed = live_events.closed.expect("the bar at 102");
    merge_bars(&mut merged, live_closed.bars);
    let older_events = publish_draw(&mut footprints, older_draw());
    let older_closed = older_events.closed.expect("the bars at 98 and 99");
    merge_bars(&mut merged, older_closed.bars);

    assert_eq!(
        merged.into_values().collect::<Vec<_>>(),
        footprints.closed_footprints(mintick(), &settings()),
        "the bars the chart merges by open time are the closed footprints of the store"
    );
}
