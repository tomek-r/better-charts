//! The trades of every bar a chart tick read draws, and the footprints computed from them.

use super::super::BarRange;
use super::TickBarFootprints;
use crate::chart_tick_read::{DrawPhase, TickBarsDraw};
use rust_decimal::Decimal;
use trading_core::footprint::{FootprintSettings, FootprintTick, TickSide};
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

/// A draw of `phase` holding `bar_trades` under `bars`.
fn draw(phase: DrawPhase, bars: Vec<TickBar>, bar_trades: Vec<Vec<FootprintTick>>) -> TickBarsDraw {
    TickBarsDraw {
        phase,
        bars,
        bar_trades,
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

/// The open time of every closed footprint, in the order the footprints hold them.
fn closed_open_ms(footprints: &mut TickBarFootprints) -> Vec<i64> {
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

    let changed = footprints.apply_draw(&mut opening());

    assert!(changed);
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

    let changed = footprints.apply_draw(&mut live_draw());

    assert!(changed, "the bar at 102 closed");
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

    let changed = footprints.apply_draw(&mut draw(
        DrawPhase::Live,
        vec![bar(103, "1.0")],
        vec![vec![trade(103_001, "1.1")]],
    ));

    assert!(!changed, "no bar closed");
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

    let changed = footprints.apply_draw(&mut older_draw());

    assert!(changed);
    assert_eq!(
        closed_open_ms(&mut footprints),
        [98_000, 99_000, 100_000, 101_000]
    );
}

#[test]
fn a_rebuilt_draw_replaces_every_bar() {
    let mut footprints = footprints_with_opening();

    let changed = footprints.apply_draw(&mut draw(
        DrawPhase::Rebuilt,
        vec![bar(200, "1.0"), bar(201, "1.0")],
        vec![vec![trade(200_000, "1.0")], vec![trade(201_000, "1.0")]],
    ));

    assert!(changed);
    assert_eq!(
        closed_open_ms(&mut footprints),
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
        closed_open_ms(&mut footprints),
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
fn trimming_to_budget_evicts_oldest_closed_bars_and_keeps_the_newest_bar() {
    let mut footprints = footprints_with_opening();
    assert_eq!(footprints.total_trades(), 4);

    footprints.trim_to_budget(2);

    assert_eq!(footprints.total_trades(), 1);
    assert!(
        closed_open_ms(&mut footprints).is_empty(),
        "both older closed bars were evicted to stay within the budget"
    );
    let forming = footprints
        .forming_footprint(mintick(), &settings())
        .expect("the newest forming bar stays");
    assert_eq!(forming.open_ms, 102_000);
}

#[test]
fn opening_and_rebuilt_draws_reset_total_trades_and_drop_stale_cache() {
    let mut footprints = footprints_with_opening();
    assert_eq!(closed_open_ms(&mut footprints), vec![100_000, 101_000]);

    footprints.apply_draw(&mut draw(
        DrawPhase::Rebuilt,
        vec![bar(200, "2.0"), bar(201, "2.0")],
        vec![vec![trade(200_000, "2.0")], vec![trade(201_000, "2.0")]],
    ));

    assert_eq!(footprints.total_trades(), 2);
    assert_eq!(closed_open_ms(&mut footprints), vec![200_000]);
}

#[test]
fn trimming_to_exact_total_trades_budget_evicts_nothing() {
    let mut footprints = footprints_with_opening();
    assert_eq!(footprints.total_trades(), 4);

    footprints.trim_to_budget(4);

    assert_eq!(
        footprints.total_trades(),
        4,
        "a bar is only evicted once the trades held exceed the budget"
    );
    assert_eq!(closed_open_ms(&mut footprints), vec![100_000, 101_000]);
}

#[test]
fn trimming_a_single_bar_to_a_budget_of_one_keeps_every_trade() {
    let mut footprints = TickBarFootprints::default();
    footprints.apply_draw(&mut draw(
        DrawPhase::Opening,
        vec![bar(100, "1.0")],
        vec![vec![
            trade(100_000, "1.0"),
            trade(100_001, "1.0"),
            trade(100_002, "1.0"),
        ]],
    ));
    assert_eq!(footprints.total_trades(), 3);

    footprints.trim_to_budget(1);

    assert_eq!(
        footprints.total_trades(),
        3,
        "the one bar the chart still forms holds more trades than the budget and stays whole"
    );
}
