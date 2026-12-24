//! Taking over the drawings and settings a closed chart saved for one account and symbol: the
//! chart that opens that account and symbol without any takes them over from the most recently
//! closed chart that still has some.

use super::{
    error::ChartGroupError,
    sqlite_group_store::SqliteGroupStore,
    store::{ChartGroup, ChartGroupStore, ChartGroupUpdate},
    tests::{database, scope, seeded_group, store_on, ACCOUNT_KEY},
};
use sqlite_store::{rusqlite::params, Outcome, SqliteDatabase};
use std::sync::Arc;

/// A second account the bridge reports.
const OTHER_ACCOUNT_KEY: &str = "50123457@Broker-Demo";
/// The symbol whose drawings and settings move.
const SYMBOL: &str = "EURUSD";
/// A symbol the donor keeps, so only the taken one moves.
const OTHER_SYMBOL: &str = "NAS100";
/// A chart id no row carries.
const UNKNOWN_CHART_ID: &str = "missing-chart";
/// The setting override a donor saved, so it can be recognised after moving.
const SETTINGS: &str = r#"{"chartType":"candles"}"#;

/// One drawing row as the table stores it, with every required column filled.
const INSERT_DRAWING: &str = "\
INSERT INTO chart_drawings
  (drawing_id, chart_id, account_key, symbol, position, tool_id, is_locked, is_visible, settings,
   is_below_bars, timeframe_visibility)
VALUES (?1, ?2, ?3, ?4, ?5, 'trend-line', 0, 1, '{}', 0, '{}')";

/// One point row of a drawing; points refer to a drawing through its id alone.
const INSERT_DRAWING_POINT: &str = "\
INSERT INTO chart_drawing_points (drawing_id, point_index, time_ms, price)
VALUES (?1, 0, 1700000000000, '1.08500')";

/// One setting override row for a chart, account and symbol.
const INSERT_SETTING_OVERRIDE: &str = "\
INSERT INTO chart_setting_overrides (chart_id, account_key, symbol, settings)
VALUES (?1, ?2, ?3, ?4)";

const SELECT_DRAWINGS: &str = "\
SELECT drawing_id, account_key, symbol, position
FROM chart_drawings
WHERE chart_id = ?1
ORDER BY account_key, symbol, position";

const SELECT_SETTING_OVERRIDES: &str = "\
SELECT account_key, symbol, settings
FROM chart_setting_overrides
WHERE chart_id = ?1
ORDER BY account_key, symbol";

const SELECT_POINT_COUNT: &str = "SELECT count(*) FROM chart_drawing_points WHERE drawing_id = ?1";

/// The test database, its store and the seeded open group.
fn setup() -> (Arc<SqliteDatabase>, SqliteGroupStore, ChartGroup) {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);
    (database, store, seeded)
}

/// One drawing row of `chart_id` for the scope at `position`, with one point of its own.
fn insert_drawing(
    database: &SqliteDatabase,
    chart_id: &str,
    account_key: &str,
    symbol: &str,
    position: i64,
) -> String {
    let drawing_id = format!("{chart_id}-{account_key}-{symbol}-{position}");
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                INSERT_DRAWING,
                params![drawing_id.as_str(), chart_id, account_key, symbol, position],
            )?;
            connection.execute(INSERT_DRAWING_POINT, params![drawing_id.as_str()])?;
            Ok(())
        })
        .expect("the drawing and its point are inserted");
    drawing_id
}

fn insert_setting_override(
    database: &SqliteDatabase,
    chart_id: &str,
    account_key: &str,
    symbol: &str,
) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                INSERT_SETTING_OVERRIDE,
                params![chart_id, account_key, symbol, SETTINGS],
            )?;
            Ok(())
        })
        .expect("the setting override is inserted");
}

fn drawing_rows(database: &SqliteDatabase, chart_id: &str) -> Vec<(String, String, String, i64)> {
    database
        .read(
            |connection| -> Outcome<Vec<(String, String, String, i64)>> {
                let mut statement = connection.prepare(SELECT_DRAWINGS)?;
                let mut rows = statement.query(params![chart_id])?;
                let mut drawings = Vec::new();
                while let Some(row) = rows.next()? {
                    drawings.push((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?));
                }
                Ok(drawings)
            },
        )
        .expect("the drawing rows read")
}

fn setting_override_rows(
    database: &SqliteDatabase,
    chart_id: &str,
) -> Vec<(String, String, String)> {
    database
        .read(|connection| -> Outcome<Vec<(String, String, String)>> {
            let mut statement = connection.prepare(SELECT_SETTING_OVERRIDES)?;
            let mut rows = statement.query(params![chart_id])?;
            let mut overrides = Vec::new();
            while let Some(row) = rows.next()? {
                overrides.push((row.get(0)?, row.get(1)?, row.get(2)?));
            }
            Ok(overrides)
        })
        .expect("the setting override rows read")
}

fn point_count(database: &SqliteDatabase, drawing_id: &str) -> i64 {
    database
        .read(|connection| -> Outcome<i64> {
            let count =
                connection.query_row(SELECT_POINT_COUNT, params![drawing_id], |row| row.get(0))?;
            Ok(count)
        })
        .expect("the point count reads")
}

fn drawing_row(
    drawing_id: &str,
    account_key: &str,
    symbol: &str,
    position: i64,
) -> (String, String, String, i64) {
    (
        drawing_id.to_owned(),
        account_key.to_owned(),
        symbol.to_owned(),
        position,
    )
}

fn override_row(account_key: &str, symbol: &str) -> (String, String, String) {
    (
        account_key.to_owned(),
        symbol.to_owned(),
        SETTINGS.to_owned(),
    )
}

/// A closed tab holding one chart, closed after every tab closed before it.
fn closed_tab_chart(store: &SqliteGroupStore, shown_group_id: &str) -> String {
    let group = store.create_group().expect("a tab is created");
    let chart_id = group.charts[0].chart_id.clone();
    store
        .activate_group(shown_group_id)
        .expect("the shown tab stays open");
    store.close_group(&group.group_id).expect("the tab closes");
    chart_id
}

/// A closed tab holding one chart with one drawing for the scope.
fn closed_donor_with_drawing(
    database: &SqliteDatabase,
    store: &SqliteGroupStore,
    shown_group_id: &str,
) -> (String, String) {
    let chart_id = closed_tab_chart(store, shown_group_id);
    let drawing_id = insert_drawing(database, &chart_id, ACCOUNT_KEY, SYMBOL, 1);
    (chart_id, drawing_id)
}

/// The chart of a newly created open tab.
fn open_tab_chart(store: &SqliteGroupStore) -> String {
    store.create_group().expect("a tab is created").charts[0]
        .chart_id
        .clone()
}

fn save_active_chart(store: &SqliteGroupStore, group_id: &str, chart_id: &str) {
    let group = store
        .load_groups()
        .expect("the groups load")
        .into_iter()
        .find(|group| group.group_id == group_id)
        .expect("the tab is listed");
    let update = ChartGroupUpdate {
        group_id: group.group_id,
        name: group.name,
        layout_id: group.layout_id,
        layout_sizes: group.layout_sizes,
        sync: group.sync,
        active_chart_id: chart_id.to_owned(),
    };
    store.save_group(&update).expect("the active chart saves");
}

fn take_over(store: &SqliteGroupStore, chart_id: &str, account_key: &str, symbol: &str) -> bool {
    store
        .take_over_closed_work(&scope(chart_id, account_key, symbol))
        .expect("the takeover finishes")
}

#[test]
fn drawings_with_points_and_settings_move_together_and_leave_the_donor_none() {
    let (database, store, seeded) = setup();
    let donor_chart_id = closed_tab_chart(&store, &seeded.group_id);
    let first_drawing = insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    let second_drawing = insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL, 2);
    insert_setting_override(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL);
    let target_chart_id = seeded.charts[0].chart_id.clone();

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(moved);
    assert_eq!(
        drawing_rows(&database, &target_chart_id),
        vec![
            drawing_row(&first_drawing, ACCOUNT_KEY, SYMBOL, 1),
            drawing_row(&second_drawing, ACCOUNT_KEY, SYMBOL, 2),
        ]
    );
    assert_eq!(point_count(&database, &first_drawing), 1);
    assert_eq!(point_count(&database, &second_drawing), 1);
    assert_eq!(
        setting_override_rows(&database, &target_chart_id),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
    assert!(drawing_rows(&database, &donor_chart_id).is_empty());
    assert!(setting_override_rows(&database, &donor_chart_id).is_empty());
}

#[test]
fn the_donor_keeps_its_other_symbol_and_other_account_work() {
    let (database, store, seeded) = setup();
    let donor_chart_id = closed_tab_chart(&store, &seeded.group_id);
    let taken_drawing = insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    insert_setting_override(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL);
    let other_symbol_drawing =
        insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, OTHER_SYMBOL, 1);
    insert_setting_override(&database, &donor_chart_id, ACCOUNT_KEY, OTHER_SYMBOL);
    let other_account_drawing =
        insert_drawing(&database, &donor_chart_id, OTHER_ACCOUNT_KEY, SYMBOL, 1);
    insert_setting_override(&database, &donor_chart_id, OTHER_ACCOUNT_KEY, SYMBOL);
    let target_chart_id = seeded.charts[0].chart_id.clone();

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(moved);
    assert_eq!(
        drawing_rows(&database, &target_chart_id),
        vec![drawing_row(&taken_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert_eq!(
        setting_override_rows(&database, &target_chart_id),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
    assert_eq!(
        drawing_rows(&database, &donor_chart_id),
        vec![
            drawing_row(&other_symbol_drawing, ACCOUNT_KEY, OTHER_SYMBOL, 1),
            drawing_row(&other_account_drawing, OTHER_ACCOUNT_KEY, SYMBOL, 1),
        ]
    );
    assert_eq!(
        setting_override_rows(&database, &donor_chart_id),
        vec![
            override_row(ACCOUNT_KEY, OTHER_SYMBOL),
            override_row(OTHER_ACCOUNT_KEY, SYMBOL),
        ]
    );
}

#[test]
fn a_later_chart_of_the_same_symbol_takes_the_next_most_recently_closed_donor() {
    let (database, store, seeded) = setup();
    let (earlier_donor, earlier_drawing) =
        closed_donor_with_drawing(&database, &store, &seeded.group_id);
    let (later_donor, later_drawing) =
        closed_donor_with_drawing(&database, &store, &seeded.group_id);
    let first_target = seeded.charts[0].chart_id.clone();
    let second_target = open_tab_chart(&store);

    let first_moved = take_over(&store, &first_target, ACCOUNT_KEY, SYMBOL);
    let second_moved = take_over(&store, &second_target, ACCOUNT_KEY, SYMBOL);

    assert!(first_moved);
    assert_eq!(
        drawing_rows(&database, &first_target),
        vec![drawing_row(&later_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert!(second_moved);
    assert_eq!(
        drawing_rows(&database, &second_target),
        vec![drawing_row(&earlier_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert!(drawing_rows(&database, &later_donor).is_empty());
    assert!(drawing_rows(&database, &earlier_donor).is_empty());
}

#[test]
fn the_most_recently_closed_donor_wins_even_holding_only_settings() {
    let (database, store, seeded) = setup();
    let (earlier_donor, earlier_drawing) =
        closed_donor_with_drawing(&database, &store, &seeded.group_id);
    let later_donor = closed_tab_chart(&store, &seeded.group_id);
    insert_setting_override(&database, &later_donor, ACCOUNT_KEY, SYMBOL);
    let target_chart_id = seeded.charts[0].chart_id.clone();

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(moved);
    assert!(drawing_rows(&database, &target_chart_id).is_empty());
    assert_eq!(
        setting_override_rows(&database, &target_chart_id),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
    assert_eq!(
        drawing_rows(&database, &earlier_donor),
        vec![drawing_row(&earlier_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert!(setting_override_rows(&database, &later_donor).is_empty());
}

#[test]
fn the_active_chart_of_a_closed_tab_is_taken_before_its_lower_position_chart() {
    let (database, store, seeded) = setup();
    let group = store.create_group().expect("a tab is created");
    let lower_chart_id = group.charts[0].chart_id.clone();
    let active_chart_id = store
        .create_chart(&group.group_id)
        .expect("a chart is appended")
        .chart_id;
    save_active_chart(&store, &group.group_id, &active_chart_id);
    insert_drawing(&database, &lower_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    let active_drawing = insert_drawing(&database, &active_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    store
        .activate_group(&seeded.group_id)
        .expect("the seeded tab stays open");
    store.close_group(&group.group_id).expect("the tab closes");
    let target_chart_id = seeded.charts[0].chart_id.clone();

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(moved);
    assert_eq!(
        drawing_rows(&database, &target_chart_id),
        vec![drawing_row(&active_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert_eq!(drawing_rows(&database, &lower_chart_id).len(), 1);
    assert!(drawing_rows(&database, &active_chart_id).is_empty());
}

#[test]
fn a_chart_holding_a_drawing_or_only_settings_takes_nothing() {
    let (database, store, seeded) = setup();
    let donor_chart_id = closed_tab_chart(&store, &seeded.group_id);
    let donor_drawing = insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    insert_setting_override(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL);
    let drawing_target = open_tab_chart(&store);
    let existing_drawing = insert_drawing(&database, &drawing_target, ACCOUNT_KEY, SYMBOL, 1);
    let settings_target = open_tab_chart(&store);
    insert_setting_override(&database, &settings_target, ACCOUNT_KEY, SYMBOL);

    let drawing_moved = take_over(&store, &drawing_target, ACCOUNT_KEY, SYMBOL);
    let settings_moved = take_over(&store, &settings_target, ACCOUNT_KEY, SYMBOL);

    assert!(!drawing_moved);
    assert_eq!(
        drawing_rows(&database, &drawing_target),
        vec![drawing_row(&existing_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert!(setting_override_rows(&database, &drawing_target).is_empty());
    assert!(!settings_moved);
    assert!(drawing_rows(&database, &settings_target).is_empty());
    assert_eq!(
        setting_override_rows(&database, &settings_target),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
    assert_eq!(
        drawing_rows(&database, &donor_chart_id),
        vec![drawing_row(&donor_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert_eq!(
        setting_override_rows(&database, &donor_chart_id),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
}

#[test]
fn an_open_tabs_chart_with_work_is_never_a_donor() {
    let (database, store, seeded) = setup();
    let target_chart_id = seeded.charts[0].chart_id.clone();
    let open_chart_id = open_tab_chart(&store);
    let open_drawing = insert_drawing(&database, &open_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    insert_setting_override(&database, &open_chart_id, ACCOUNT_KEY, SYMBOL);

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(!moved);
    assert!(drawing_rows(&database, &target_chart_id).is_empty());
    assert!(setting_override_rows(&database, &target_chart_id).is_empty());
    assert_eq!(
        drawing_rows(&database, &open_chart_id),
        vec![drawing_row(&open_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert_eq!(
        setting_override_rows(&database, &open_chart_id),
        vec![override_row(ACCOUNT_KEY, SYMBOL)]
    );
}

#[test]
fn an_unknown_chart_and_a_closed_tabs_chart_are_refused_and_move_nothing() {
    let (database, store, seeded) = setup();
    let donor_chart_id = closed_tab_chart(&store, &seeded.group_id);
    let donor_drawing = insert_drawing(&database, &donor_chart_id, ACCOUNT_KEY, SYMBOL, 1);
    let closed_chart_id = closed_tab_chart(&store, &seeded.group_id);

    let unknown_error = store
        .take_over_closed_work(&scope(UNKNOWN_CHART_ID, ACCOUNT_KEY, SYMBOL))
        .expect_err("the unknown chart is refused");
    let closed_error = store
        .take_over_closed_work(&scope(&closed_chart_id, ACCOUNT_KEY, SYMBOL))
        .expect_err("the closed tab's chart is refused");

    assert!(
        matches!(unknown_error, ChartGroupError::UnknownChart),
        "{unknown_error:?}"
    );
    assert!(
        matches!(closed_error, ChartGroupError::UnknownChart),
        "{closed_error:?}"
    );
    assert_eq!(
        drawing_rows(&database, &donor_chart_id),
        vec![drawing_row(&donor_drawing, ACCOUNT_KEY, SYMBOL, 1)]
    );
    assert!(drawing_rows(&database, &closed_chart_id).is_empty());
}

#[test]
fn work_saved_under_another_account_is_not_taken() {
    let (database, store, seeded) = setup();
    let donor_chart_id = closed_tab_chart(&store, &seeded.group_id);
    let other_account_drawing =
        insert_drawing(&database, &donor_chart_id, OTHER_ACCOUNT_KEY, SYMBOL, 1);
    insert_setting_override(&database, &donor_chart_id, OTHER_ACCOUNT_KEY, SYMBOL);
    let target_chart_id = seeded.charts[0].chart_id.clone();

    let moved = take_over(&store, &target_chart_id, ACCOUNT_KEY, SYMBOL);

    assert!(!moved);
    assert!(drawing_rows(&database, &target_chart_id).is_empty());
    assert!(setting_override_rows(&database, &target_chart_id).is_empty());
    assert_eq!(
        drawing_rows(&database, &donor_chart_id),
        vec![drawing_row(
            &other_account_drawing,
            OTHER_ACCOUNT_KEY,
            SYMBOL,
            1
        )]
    );
    assert_eq!(
        setting_override_rows(&database, &donor_chart_id),
        vec![override_row(OTHER_ACCOUNT_KEY, SYMBOL)]
    );
}
