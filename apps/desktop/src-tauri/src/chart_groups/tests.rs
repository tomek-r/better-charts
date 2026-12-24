//! The chart group store behind the commands: the groups and charts it hands out, the fields it
//! saves and what it refuses.

use super::{
    error::ChartGroupError,
    sqlite_group_store::{
        SqliteGroupStore, MAX_GROUP_NAME_BYTES, MAX_LAYOUT_ID_BYTES, MAX_TIMEFRAME_BYTES,
    },
    store::{ChartGroup, ChartGroupStore, ChartGroupUpdate, ChartSelection, ChartSync, GroupChart},
    ChartGroupState, NO_SAVED_CHART_MESSAGE,
};
use crate::bridge::chart_registry::MAX_OPEN_CHARTS;
use crate::chart_database::{self, ChartScope};
use crate::chart_settings::MAX_SETTINGS_BYTES;
use serde_json::json;
use sqlite_store::{
    rusqlite::{params, OptionalExtension},
    Outcome, SqliteDatabase,
};
use std::sync::Arc;

/// The account one bridge reports, spelled the way the frontend scopes it.
pub(super) const ACCOUNT_KEY: &str = "50123456@Broker-Demo";
/// A second account the bridge reports.
const OTHER_ACCOUNT_KEY: &str = "50123457@Broker-Demo";

/// A database of its own in memory: the tests never touch the user's chart database.
pub(super) fn database() -> Arc<SqliteDatabase> {
    chart_database::in_memory().expect("the in-memory database opens")
}

/// A store over a database of its own.
pub(super) fn store() -> SqliteGroupStore {
    SqliteGroupStore::from_database(database())
}

/// A store over `database`, so a test can also save rows the commands do not.
pub(super) fn store_on(database: &Arc<SqliteDatabase>) -> SqliteGroupStore {
    SqliteGroupStore::from_database(Arc::clone(database))
}

pub(super) fn scope(chart_id: &str, account_key: &str, symbol: &str) -> ChartScope {
    ChartScope::new(
        chart_id.to_owned(),
        account_key.to_owned(),
        symbol.to_owned(),
    )
    .expect("the scope is valid")
}

/// The update that saves `group` back exactly as it was loaded.
fn update_for(group: &ChartGroup) -> ChartGroupUpdate {
    ChartGroupUpdate {
        group_id: group.group_id.clone(),
        name: group.name.clone(),
        layout_id: group.layout_id.clone(),
        layout_sizes: group.layout_sizes.clone(),
        sync: group.sync.clone(),
        active_chart_id: group.active_chart_id.clone(),
    }
}

pub(super) fn seeded_group(store: &SqliteGroupStore) -> ChartGroup {
    store.load_groups().expect("the groups load")[0].clone()
}

pub(super) fn seeded_group_id(store: &SqliteGroupStore) -> String {
    seeded_group(store).group_id
}

fn insert_group_with_chart(
    database: &SqliteDatabase,
    group_id: &str,
    chart_id: &str,
    position: i64,
) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "INSERT INTO chart_groups (group_id, position) VALUES (?1, ?2)",
                params![group_id, position],
            )?;
            connection.execute(
                "INSERT INTO charts (chart_id, group_id, template_id, position)
                 VALUES (?1, ?2, ?3, 0)",
                params![chart_id, group_id, "default"],
            )?;
            Ok(())
        })
        .expect("the group and its chart are inserted");
}

pub(super) fn insert_empty_group(database: &SqliteDatabase, group_id: &str, position: i64) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "INSERT INTO chart_groups (group_id, position) VALUES (?1, ?2)",
                params![group_id, position],
            )?;
            Ok(())
        })
        .expect("the empty group is inserted");
}

fn delete_group_charts(database: &SqliteDatabase, group_id: &str) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute("DELETE FROM charts WHERE group_id = ?1", params![group_id])?;
            Ok(())
        })
        .expect("the charts are deleted");
}

fn set_active_chart(database: &SqliteDatabase, group_id: &str, chart_id: &str) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "UPDATE chart_groups SET active_chart_id = ?2 WHERE group_id = ?1",
                params![group_id, chart_id],
            )?;
            Ok(())
        })
        .expect("the active chart is saved");
}

fn close_group(database: &SqliteDatabase, group_id: &str) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "UPDATE chart_groups SET closed_order = 1 WHERE group_id = ?1",
                params![group_id],
            )?;
            Ok(())
        })
        .expect("the group closes");
}

fn set_group_active(database: &SqliteDatabase, group_id: &str, is_active: bool) {
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "UPDATE chart_groups SET is_active = ?2 WHERE group_id = ?1",
                params![group_id, is_active],
            )?;
            Ok(())
        })
        .expect("the active flag is saved");
}

/// One group row exactly as the database keeps it, for the refusal snapshots.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct GroupRow {
    name: Option<String>,
    layout_id: String,
    layout_sizes: Option<String>,
    sync_symbol: bool,
    sync_interval: bool,
    sync_crosshair: bool,
    sync_time: bool,
    sync_date_range: bool,
    active_chart_id: Option<String>,
    is_active: bool,
}

pub(super) fn group_row(database: &SqliteDatabase, group_id: &str) -> Option<GroupRow> {
    database
        .read(|connection| -> Outcome<Option<GroupRow>> {
            let row = connection
                .query_row(
                    "SELECT name, layout_id, layout_sizes, sync_symbol, sync_interval,
                            sync_crosshair, sync_time, sync_date_range, active_chart_id, is_active
                     FROM chart_groups WHERE group_id = ?1",
                    params![group_id],
                    |row| {
                        Ok(GroupRow {
                            name: row.get(0)?,
                            layout_id: row.get(1)?,
                            layout_sizes: row.get(2)?,
                            sync_symbol: row.get(3)?,
                            sync_interval: row.get(4)?,
                            sync_crosshair: row.get(5)?,
                            sync_time: row.get(6)?,
                            sync_date_range: row.get(7)?,
                            active_chart_id: row.get(8)?,
                            is_active: row.get(9)?,
                        })
                    },
                )
                .optional()?;
            Ok(row)
        })
        .expect("the group row reads")
}

pub(super) fn chart_count(database: &SqliteDatabase, group_id: &str) -> usize {
    let count: i64 = database
        .read(|connection| -> Outcome<i64> {
            let count = connection.query_row(
                "SELECT count(*) FROM charts WHERE group_id = ?1",
                params![group_id],
                |row| row.get(0),
            )?;
            Ok(count)
        })
        .expect("the chart count reads");
    usize::try_from(count).expect("the chart count fits")
}

pub(super) fn selection_rows(
    database: &SqliteDatabase,
    chart_id: &str,
) -> Vec<(String, String, String)> {
    database
        .read(|connection| -> Outcome<Vec<(String, String, String)>> {
            let mut statement = connection.prepare(
                "SELECT account_key, symbol, timeframe FROM chart_selections
                 WHERE chart_id = ?1 ORDER BY account_key",
            )?;
            let mut rows = statement.query(params![chart_id])?;
            let mut selections: Vec<(String, String, String)> = Vec::new();
            while let Some(row) = rows.next()? {
                selections.push((row.get(0)?, row.get(1)?, row.get(2)?));
            }
            Ok(selections)
        })
        .expect("the selection rows read")
}

/// Saves `update`, expects it refused and asserts the group row stayed as it was.
fn assert_save_refused(
    store: &SqliteGroupStore,
    database: &SqliteDatabase,
    update: &ChartGroupUpdate,
) -> ChartGroupError {
    let before = group_row(database, &update.group_id);
    let error = store.save_group(update).expect_err("the update is refused");
    assert_eq!(group_row(database, &update.group_id), before);
    error
}

#[test]
fn the_seeded_database_holds_one_open_group_with_one_chart() {
    let store = store();

    let groups = store.load_groups().expect("the groups load");

    assert_eq!(groups.len(), 1);
    let group = &groups[0];
    assert!(!group.group_id.is_empty());
    assert_eq!(group.name, None);
    assert_eq!(group.layout_id, "single");
    assert_eq!(group.layout_sizes, None);
    assert_eq!(
        group.sync,
        ChartSync {
            symbol: false,
            interval: false,
            crosshair: true,
            time: false,
            date_range: false,
        }
    );
    assert_eq!(group.charts.len(), 1);
    let chart = &group.charts[0];
    assert!(!chart.chart_id.is_empty());
    assert_ne!(chart.chart_id, group.group_id);
    assert_eq!(chart.template_id, "default");
    assert!(chart.selections.is_empty());
    assert_eq!(group.active_chart_id, chart.chart_id);
    assert!(group.is_active);

    let again = store.load_groups().expect("the groups load again");
    assert_eq!(again, groups);
}

#[test]
fn every_group_field_round_trips() {
    let store = store();
    let seeded = seeded_group(&store);
    let second = store
        .create_chart(&seeded.group_id)
        .expect("a chart is appended");
    store
        .save_selection(
            &scope(&seeded.charts[0].chart_id, ACCOUNT_KEY, "EURUSD"),
            "M15",
        )
        .expect("the selection saves");
    let update = ChartGroupUpdate {
        group_id: seeded.group_id.clone(),
        name: Some("Scalps".to_owned()),
        layout_id: "two-by-two".to_owned(),
        layout_sizes: Some(json!({"upper": [1, 2], "lower": [1, 1]})),
        sync: ChartSync {
            symbol: true,
            interval: true,
            crosshair: false,
            time: true,
            date_range: true,
        },
        active_chart_id: second.chart_id.clone(),
    };

    store.save_group(&update).expect("the group saves");

    let loaded = store.load_groups().expect("the groups load");
    assert_eq!(loaded.len(), 1);
    let group = &loaded[0];
    assert_eq!(group.group_id, seeded.group_id);
    assert_eq!(group.name, update.name);
    assert_eq!(group.layout_id, update.layout_id);
    assert_eq!(group.layout_sizes, update.layout_sizes);
    assert_eq!(group.sync, update.sync);
    assert_eq!(group.active_chart_id, second.chart_id);
    assert!(group.is_active);
    assert_eq!(group.charts.len(), 2);
    assert_eq!(group.charts[0].chart_id, seeded.charts[0].chart_id);
    assert_eq!(group.charts[0].template_id, "default");
    assert_eq!(
        group.charts[0].selections.get(ACCOUNT_KEY),
        Some(&ChartSelection {
            symbol: "EURUSD".to_owned(),
            timeframe: "M15".to_owned(),
        })
    );
    assert_eq!(group.charts[1].chart_id, second.chart_id);
    assert_eq!(group.charts[1].template_id, "default");
    assert!(group.charts[1].selections.is_empty());
}

#[test]
fn groups_are_listed_in_position_order() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);

    insert_group_with_chart(&database, "later-group", "later-chart", 2);
    insert_group_with_chart(&database, "earlier-group", "earlier-chart", 1);

    let groups = store.load_groups().expect("the groups load");
    let group_ids: Vec<&str> = groups.iter().map(|group| group.group_id.as_str()).collect();
    assert_eq!(
        group_ids,
        vec![seeded.as_str(), "earlier-group", "later-group"]
    );
}

#[test]
fn charts_are_listed_in_position_order() {
    let store = store();
    let groups = store.load_groups().expect("the groups load");
    let seeded = &groups[0];
    let first = store
        .create_chart(&seeded.group_id)
        .expect("a chart is appended");
    let second = store
        .create_chart(&seeded.group_id)
        .expect("a chart is appended");

    let loaded = store.load_groups().expect("the groups load");
    let chart_ids: Vec<&str> = loaded[0]
        .charts
        .iter()
        .map(|chart| chart.chart_id.as_str())
        .collect();
    assert_eq!(
        chart_ids,
        vec![
            seeded.charts[0].chart_id.as_str(),
            first.chart_id.as_str(),
            second.chart_id.as_str(),
        ]
    );
}

#[test]
fn closed_groups_are_absent_from_the_group_list() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    insert_group_with_chart(&database, "open-group", "open-chart", 1);

    close_group(&database, &seeded);

    let groups = store.load_groups().expect("the groups load");
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].group_id, "open-group");
    assert_eq!(groups[0].charts.len(), 1);
    assert_eq!(groups[0].charts[0].chart_id, "open-chart");
    assert_eq!(groups[0].active_chart_id, "open-chart");
    assert!(groups[0].is_active);
}

#[test]
fn an_open_group_without_a_chart_is_not_listed_with_one_that_has_a_chart() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    insert_group_with_chart(&database, "open-group", "open-chart", 1);
    insert_empty_group(&database, "empty-group", 2);

    let groups = store.load_groups().expect("the groups load");

    let group_ids: Vec<&str> = groups.iter().map(|group| group.group_id.as_str()).collect();
    assert_eq!(group_ids, vec![seeded.as_str(), "open-group"]);
    assert!(groups.iter().all(|group| !group.charts.is_empty()));
}

#[test]
fn a_database_whose_only_open_group_lost_its_chart_answers_seeded_group_with_one_chart() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);
    delete_group_charts(&database, &seeded.group_id);

    let groups = store.load_groups().expect("the groups load");

    assert_eq!(groups.len(), 1);
    let group = &groups[0];
    assert_ne!(group.group_id, seeded.group_id);
    assert_eq!(group.charts.len(), 1);
    assert_eq!(group.active_chart_id, group.charts[0].chart_id);
    assert!(group.is_active);
}

#[test]
fn a_stored_active_chart_of_another_group_falls_back_to_the_first_chart() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);
    insert_group_with_chart(&database, "other-group", "other-chart", 1);
    let later = store
        .create_chart(&seeded.group_id)
        .expect("a chart is appended");
    set_active_chart(&database, &seeded.group_id, "other-chart");

    let groups = store.load_groups().expect("the groups load");

    let group = groups
        .iter()
        .find(|group| group.group_id == seeded.group_id)
        .expect("the seeded group is listed");
    assert_eq!(group.active_chart_id, seeded.charts[0].chart_id);
    assert_ne!(group.active_chart_id, later.chart_id);
    assert_ne!(group.active_chart_id, "other-chart");
}

#[test]
fn a_marked_open_group_is_the_only_active_one() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    insert_group_with_chart(&database, "second-group", "second-chart", 1);
    set_group_active(&database, &seeded, false);
    set_group_active(&database, "second-group", true);

    let groups = store.load_groups().expect("the groups load");

    assert_eq!(groups.len(), 2);
    assert!(!groups[0].is_active);
    assert!(groups[1].is_active);
}

#[test]
fn an_unknown_or_closed_group_refuses_its_update() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);

    let mut unknown = update_for(&seeded);
    unknown.group_id = "missing-group".to_owned();
    let error = assert_save_refused(&store, &database, &unknown);
    assert!(matches!(error, ChartGroupError::UnknownGroup), "{error:?}");

    insert_group_with_chart(&database, "open-group", "open-chart", 1);
    close_group(&database, &seeded.group_id);
    let closed = ChartGroupUpdate {
        name: Some("Closed".to_owned()),
        ..update_for(&seeded)
    };
    let error = assert_save_refused(&store, &database, &closed);
    assert!(matches!(error, ChartGroupError::UnknownGroup), "{error:?}");
}

#[test]
fn an_active_chart_of_another_group_is_refused() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);
    insert_group_with_chart(&database, "other-group", "other-chart", 1);

    let update = ChartGroupUpdate {
        active_chart_id: "other-chart".to_owned(),
        name: Some("Changed".to_owned()),
        ..update_for(&seeded)
    };

    let error = assert_save_refused(&store, &database, &update);
    assert!(
        matches!(error, ChartGroupError::ActiveChartNotInGroup),
        "{error:?}"
    );
}

#[test]
fn malformed_group_fields_are_refused_without_changing_the_row() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);
    let base = update_for(&seeded);

    for layout_id in [
        String::new(),
        "a".repeat(MAX_LAYOUT_ID_BYTES + 1),
        "Upper".to_owned(),
        "under_score".to_owned(),
    ] {
        let update = ChartGroupUpdate {
            layout_id,
            ..base.clone()
        };
        let error = assert_save_refused(&store, &database, &update);
        assert!(matches!(error, ChartGroupError::Invalid(_)), "{error:?}");
    }

    for name in [
        String::new(),
        "   ".to_owned(),
        "n".repeat(MAX_GROUP_NAME_BYTES + 1),
    ] {
        let update = ChartGroupUpdate {
            name: Some(name),
            ..base.clone()
        };
        let error = assert_save_refused(&store, &database, &update);
        assert!(matches!(error, ChartGroupError::Invalid(_)), "{error:?}");
    }

    for layout_sizes in [
        json!([1, 2, 3]),
        json!({"payload": "x".repeat(MAX_SETTINGS_BYTES)}),
    ] {
        let update = ChartGroupUpdate {
            layout_sizes: Some(layout_sizes),
            ..base.clone()
        };
        let error = assert_save_refused(&store, &database, &update);
        assert!(matches!(error, ChartGroupError::Invalid(_)), "{error:?}");
    }
}

#[test]
fn a_group_is_refused_its_ninth_chart() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    while chart_count(&database, &seeded) < MAX_OPEN_CHARTS {
        store
            .create_chart(&seeded)
            .expect("a chart is appended below the limit");
    }

    let error = store.create_chart(&seeded).expect_err("the group is full");

    assert!(matches!(error, ChartGroupError::TooManyCharts), "{error:?}");
    assert_eq!(chart_count(&database, &seeded), MAX_OPEN_CHARTS);
}

#[test]
fn create_chart_refuses_an_unknown_or_closed_group_without_inserting() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    insert_group_with_chart(&database, "open-group", "open-chart", 1);
    close_group(&database, &seeded);
    let seeded_charts = chart_count(&database, &seeded);

    let closed_error = store
        .create_chart(&seeded)
        .expect_err("the closed group is refused");
    let unknown_error = store
        .create_chart("missing-group")
        .expect_err("the unknown group is refused");

    assert!(
        matches!(closed_error, ChartGroupError::UnknownGroup),
        "{closed_error:?}"
    );
    assert!(
        matches!(unknown_error, ChartGroupError::UnknownGroup),
        "{unknown_error:?}"
    );
    assert_eq!(chart_count(&database, &seeded), seeded_charts);
    assert_eq!(chart_count(&database, "missing-group"), 0);
}

#[test]
fn invalid_selection_refusals_leave_the_rows_as_they_were() {
    let database = database();
    let store = store_on(&database);
    let groups = store.load_groups().expect("the groups load");
    let chart_id = groups[0].charts[0].chart_id.clone();
    let selection_scope = scope(&chart_id, ACCOUNT_KEY, "EURUSD");
    store
        .save_selection(&selection_scope, &"x".repeat(MAX_TIMEFRAME_BYTES))
        .expect("a timeframe at the limit saves");
    let before = selection_rows(&database, &chart_id);

    for timeframe in [String::new(), "x".repeat(MAX_TIMEFRAME_BYTES + 1)] {
        let error = store
            .save_selection(&selection_scope, &timeframe)
            .expect_err("the timeframe is refused");
        assert!(matches!(error, ChartGroupError::Invalid(_)), "{error:?}");
        assert_eq!(selection_rows(&database, &chart_id), before);
    }

    let unknown_scope = scope("missing-chart", ACCOUNT_KEY, "EURUSD");
    let error = store
        .save_selection(&unknown_scope, "M15")
        .expect_err("the unknown chart is refused");
    assert!(matches!(error, ChartGroupError::UnknownChart), "{error:?}");
    assert!(selection_rows(&database, "missing-chart").is_empty());
    assert_eq!(selection_rows(&database, &chart_id), before);
}

#[test]
fn two_charts_and_two_accounts_keep_separate_selections() {
    let store = store();
    let groups = store.load_groups().expect("the groups load");
    let first_chart = groups[0].charts[0].chart_id.clone();
    let second_chart = store
        .create_chart(&groups[0].group_id)
        .expect("a chart is appended")
        .chart_id;

    store
        .save_selection(&scope(&first_chart, ACCOUNT_KEY, "EURUSD"), "M15")
        .expect("the selection saves");
    store
        .save_selection(&scope(&first_chart, OTHER_ACCOUNT_KEY, "NAS100"), "H1")
        .expect("the selection saves");
    store
        .save_selection(&scope(&second_chart, ACCOUNT_KEY, "XAUUSD"), "M5")
        .expect("the selection saves");

    let loaded = store.load_groups().expect("the groups load");
    let charts = &loaded[0].charts;
    let first = charts
        .iter()
        .find(|chart| chart.chart_id == first_chart)
        .expect("the first chart is listed");
    let second = charts
        .iter()
        .find(|chart| chart.chart_id == second_chart)
        .expect("the second chart is listed");
    assert_eq!(first.selections.len(), 2);
    assert_eq!(
        first.selections.get(ACCOUNT_KEY),
        Some(&ChartSelection {
            symbol: "EURUSD".to_owned(),
            timeframe: "M15".to_owned(),
        })
    );
    assert_eq!(
        first.selections.get(OTHER_ACCOUNT_KEY),
        Some(&ChartSelection {
            symbol: "NAS100".to_owned(),
            timeframe: "H1".to_owned(),
        })
    );
    assert_eq!(second.selections.len(), 1);
    assert_eq!(
        second.selections.get(ACCOUNT_KEY),
        Some(&ChartSelection {
            symbol: "XAUUSD".to_owned(),
            timeframe: "M5".to_owned(),
        })
    );
    assert!(!second.selections.contains_key(OTHER_ACCOUNT_KEY));

    store
        .save_selection(&scope(&first_chart, ACCOUNT_KEY, "GBPUSD"), "H4")
        .expect("the selection is replaced");
    let loaded = store.load_groups().expect("the groups load");
    let loaded_charts = &loaded[0].charts;
    let first = loaded_charts
        .iter()
        .find(|chart| chart.chart_id == first_chart)
        .expect("the first chart is listed");
    assert_eq!(first.selections.len(), 2);
    assert_eq!(
        first.selections.get(ACCOUNT_KEY),
        Some(&ChartSelection {
            symbol: "GBPUSD".to_owned(),
            timeframe: "H4".to_owned(),
        })
    );
}

#[test]
fn the_first_chart_id_is_the_active_charts() {
    let state = ChartGroupState::from_database(chart_database::in_memory());
    let store = &state.0;
    let groups = store.load_groups().expect("the groups load");
    let group = &groups[0];

    let first_chart_id = state.first_chart_id().expect("the first chart id reads");
    assert_eq!(first_chart_id, group.active_chart_id);

    let second = store
        .create_chart(&group.group_id)
        .expect("a chart is appended");
    let update = ChartGroupUpdate {
        active_chart_id: second.chart_id.clone(),
        ..update_for(group)
    };
    store.save_group(&update).expect("the group saves");

    let first_chart_id = state.first_chart_id().expect("the first chart id reads");
    assert_eq!(first_chart_id, second.chart_id);
}

/// A store the first-chart lookup is tested with: the group lists it answers are the ones the
/// SQLite store never hands out.
enum StubGroupStore {
    /// A list holding no group at all.
    Empty,
    /// A store that cannot read anything.
    Unreadable,
}

impl ChartGroupStore for StubGroupStore {
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError> {
        match self {
            Self::Empty => Ok(Vec::new()),
            Self::Unreadable => Err(ChartGroupError::Unreadable),
        }
    }

    fn save_group(&self, _update: &ChartGroupUpdate) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn create_group(&self) -> Result<ChartGroup, ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn activate_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn reorder_groups(&self, _group_ids: &[String]) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn close_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn create_chart(&self, _group_id: &str) -> Result<GroupChart, ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn save_selection(&self, _scope: &ChartScope, _timeframe: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }

    fn take_over_closed_work(&self, _scope: &ChartScope) -> Result<bool, ChartGroupError> {
        Err(ChartGroupError::Unreadable)
    }
}

#[test]
fn a_group_list_holding_no_group_answers_that_none_is_saved() {
    let state = ChartGroupState(Arc::new(StubGroupStore::Empty));

    assert_eq!(
        state.first_chart_id(),
        Err(NO_SAVED_CHART_MESSAGE.to_string())
    );
}

#[test]
fn a_store_that_cannot_read_the_groups_answers_with_its_message() {
    let state = ChartGroupState(Arc::new(StubGroupStore::Unreadable));

    assert_eq!(
        state.first_chart_id(),
        Err(ChartGroupError::Unreadable.to_string())
    );
}
