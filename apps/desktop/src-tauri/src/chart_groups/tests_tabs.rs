//! The tab commands of the chart group store: the tab a create appends, the tab activation
//! shows, the order a reorder saves and everything closing a tab keeps.

use super::{
    error::ChartGroupError,
    sqlite_group_store::SqliteGroupStore,
    store::ChartGroupStore,
    tests::{
        chart_count, database, group_row, insert_empty_group, scope, seeded_group, seeded_group_id,
        selection_rows, store, store_on, ACCOUNT_KEY,
    },
};
use crate::chart_settings::DEFAULT_TEMPLATE_ID;
use sqlite_store::{
    rusqlite::{params, OptionalExtension},
    Outcome, SqliteDatabase,
};
use std::collections::BTreeMap;

/// A group the tests insert, which no command ever creates.
const EMPTY_GROUP_ID: &str = "empty-group";
/// A group id no row carries.
const UNKNOWN_GROUP_ID: &str = "missing-group";
/// A position after every group the tests create by command, so an inserted row never collides.
const LATE_POSITION: i64 = 99;

/// The group ids the window lists, in the order it lists them.
fn listed_group_ids(store: &SqliteGroupStore) -> Vec<String> {
    store
        .load_groups()
        .expect("the groups load")
        .into_iter()
        .map(|group| group.group_id)
        .collect()
}

/// When one group closed, or none while it is still open. An open group leaves the column empty,
/// and an unknown group has no row to read.
fn closed_order(database: &SqliteDatabase, group_id: &str) -> Option<i64> {
    database
        .read(|connection| -> Outcome<Option<i64>> {
            let closed_order = connection
                .query_row(
                    "SELECT closed_order FROM chart_groups WHERE group_id = ?1",
                    params![group_id],
                    |row| row.get::<_, Option<i64>>(0),
                )
                .optional()?;
            Ok(closed_order.flatten())
        })
        .expect("the closed order reads")
}

/// How many rows every table other than the groups' own holds, so a close is seen to leave the
/// charts, the selections, the drawings and the settings where they were.
fn stored_row_counts(database: &SqliteDatabase) -> BTreeMap<String, i64> {
    database
        .read(|connection| -> Outcome<BTreeMap<String, i64>> {
            let mut statement = connection.prepare(
                "SELECT name FROM sqlite_master
                 WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'chart_groups'",
            )?;
            let table_names = statement
                .query_map(params![], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<String>, _>>()?;
            let mut counts = BTreeMap::new();
            for table_name in table_names {
                let count: i64 = connection.query_row(
                    &format!("SELECT count(*) FROM \"{table_name}\""),
                    params![],
                    |row| row.get(0),
                )?;
                counts.insert(table_name, count);
            }
            Ok(counts)
        })
        .expect("the stored row counts read")
}

#[test]
fn a_created_group_is_last_active_and_holds_one_chart() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group(&store);

    let created = store.create_group().expect("a tab is created");

    let groups = store.load_groups().expect("the groups load");
    assert_eq!(groups.len(), 2);
    assert_eq!(groups[0].group_id, seeded.group_id);
    assert_eq!(groups[1], created);
    assert!(created.is_active);
    assert!(!groups[0].is_active);
    assert_eq!(groups.iter().filter(|group| group.is_active).count(), 1);
    assert_eq!(created.name, None);
    assert_eq!(created.layout_id, seeded.layout_id);
    assert_eq!(created.layout_sizes, None);
    assert_eq!(created.sync, seeded.sync);
    assert_eq!(created.charts.len(), 1);
    assert_eq!(created.charts[0].template_id, DEFAULT_TEMPLATE_ID);
    assert_eq!(created.active_chart_id, created.charts[0].chart_id);
    assert_eq!(chart_count(&database, &created.group_id), 1);
}

#[test]
fn a_group_created_after_the_highest_closed_group_is_listed_last() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let earlier = store.create_group().expect("a tab is created").group_id;
    let later = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&earlier).expect("the tab is shown");
    store.close_group(&later).expect("the tab closes");

    let created = store.create_group().expect("a tab is created");

    assert_eq!(
        listed_group_ids(&store),
        vec![seeded, earlier, created.group_id]
    );
}

#[test]
fn activating_a_group_makes_it_the_only_active_tab() {
    let store = store();
    let seeded = seeded_group(&store);
    let created = store.create_group().expect("a tab is created");
    assert!(created.is_active);

    store
        .activate_group(&seeded.group_id)
        .expect("the tab is shown");

    let groups = store.load_groups().expect("the groups load");
    assert_eq!(groups.len(), 2);
    assert_eq!(groups[0].group_id, seeded.group_id);
    assert!(groups[0].is_active);
    assert_eq!(groups[1].group_id, created.group_id);
    assert!(!groups[1].is_active);
    assert_eq!(groups.iter().filter(|group| group.is_active).count(), 1);
}

#[test]
fn activating_an_unknown_closed_or_empty_group_changes_nothing() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let created = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    store.close_group(&created).expect("the tab closes");
    insert_empty_group(&database, EMPTY_GROUP_ID, LATE_POSITION);
    let listed_before = listed_group_ids(&store);
    let seeded_row = group_row(&database, &seeded);
    let created_row = group_row(&database, &created);

    let unknown_error = store
        .activate_group(UNKNOWN_GROUP_ID)
        .expect_err("the unknown tab is refused");
    let closed_error = store
        .activate_group(&created)
        .expect_err("the closed tab is refused");
    let empty_error = store
        .activate_group(EMPTY_GROUP_ID)
        .expect_err("the tab holding no chart is refused");

    for error in [unknown_error, closed_error, empty_error] {
        assert!(matches!(error, ChartGroupError::UnknownGroup), "{error:?}");
    }
    assert_eq!(listed_group_ids(&store), listed_before);
    assert_eq!(group_row(&database, &seeded), seeded_row);
    assert_eq!(group_row(&database, &created), created_row);
}

#[test]
fn reordering_the_tabs_round_trips_through_the_group_list() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let second = store.create_group().expect("a tab is created").group_id;
    let third = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    store.close_group(&third).expect("the tab closes");
    let saved = vec![second.clone(), seeded.clone()];

    store.reorder_groups(&saved).expect("the order is saved");

    assert_eq!(listed_group_ids(&store), saved);
    let swapped = vec![seeded.clone(), second.clone()];
    store.reorder_groups(&swapped).expect("the order is saved");
    assert_eq!(listed_group_ids(&store), swapped);
    assert!(closed_order(&database, &third).is_some());
    assert_eq!(listed_group_ids(&store).len(), 2);
}

#[test]
fn a_reorder_list_that_does_not_name_every_listed_group_once_is_refused() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let second = store.create_group().expect("a tab is created").group_id;
    let third = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    store.close_group(&third).expect("the tab closes");
    let listed_before = listed_group_ids(&store);
    let seeded_row = group_row(&database, &seeded);
    let second_row = group_row(&database, &second);
    let refused_orders = [
        vec![seeded.clone()],
        Vec::new(),
        vec![seeded.clone(), UNKNOWN_GROUP_ID.to_owned()],
        vec![seeded.clone(), third.clone()],
        vec![seeded.clone(), second.clone(), second.clone()],
        vec![seeded.clone(), second.clone(), third.clone()],
    ];

    for order in refused_orders {
        let error = store
            .reorder_groups(&order)
            .expect_err("the order is refused");
        assert!(
            matches!(error, ChartGroupError::GroupOrderMismatch),
            "{error:?}"
        );
        assert_eq!(listed_group_ids(&store), listed_before);
        assert_eq!(group_row(&database, &seeded), seeded_row);
        assert_eq!(group_row(&database, &second), second_row);
    }
}

#[test]
fn closing_a_tab_keeps_everything_its_charts_saved() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let closed = store.create_group().expect("a tab is created");
    let closed_id = closed.group_id.clone();
    let chart_id = closed.charts[0].chart_id.clone();
    store
        .save_selection(&scope(&chart_id, ACCOUNT_KEY, "NAS100"), "H1")
        .expect("the selection saves");
    let kept = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    let charts_before = chart_count(&database, &closed_id);
    let selections_before = selection_rows(&database, &chart_id);
    let other_rows_before = stored_row_counts(&database);

    store.close_group(&closed_id).expect("the tab closes");

    assert_eq!(chart_count(&database, &closed_id), charts_before);
    assert_eq!(selection_rows(&database, &chart_id), selections_before);
    assert_eq!(stored_row_counts(&database), other_rows_before);
    assert_eq!(listed_group_ids(&store), vec![seeded, kept]);
}

#[test]
fn every_closed_tab_records_a_rising_closed_order() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let second = store.create_group().expect("a tab is created").group_id;
    let third = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");

    store.close_group(&second).expect("the tab closes");
    store.close_group(&third).expect("the tab closes");

    let second_closed = closed_order(&database, &second).expect("the tab closed");
    let third_closed = closed_order(&database, &third).expect("the tab closed");
    assert!(third_closed > second_closed);
    assert_eq!(listed_group_ids(&store), vec![seeded]);
}

#[test]
fn the_tab_the_window_shows_cannot_be_closed() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);

    let error = store
        .close_group(&seeded)
        .expect_err("the shown tab stays open");

    assert!(
        matches!(error, ChartGroupError::ActiveGroupStaysOpen),
        "{error:?}"
    );
    assert_eq!(listed_group_ids(&store), vec![seeded.clone()]);
    assert_eq!(closed_order(&database, &seeded), None);
}

#[test]
fn the_last_remaining_tab_cannot_be_closed() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let remaining = store.create_group().expect("a tab is created").group_id;

    store.close_group(&seeded).expect("the tab closes");
    let error = store
        .close_group(&remaining)
        .expect_err("the last tab stays open");

    assert!(
        matches!(error, ChartGroupError::ActiveGroupStaysOpen),
        "{error:?}"
    );
    assert_eq!(listed_group_ids(&store), vec![remaining]);
}

#[test]
fn closing_an_unknown_or_closed_tab_is_refused() {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    let remaining = store.create_group().expect("a tab is created").group_id;
    store.close_group(&seeded).expect("the tab closes");
    let closed_before = closed_order(&database, &seeded);
    let remaining_row = group_row(&database, &remaining);

    let unknown_error = store
        .close_group(UNKNOWN_GROUP_ID)
        .expect_err("the unknown tab is refused");
    let closed_error = store
        .close_group(&seeded)
        .expect_err("the closed tab is refused");

    for error in [unknown_error, closed_error] {
        assert!(matches!(error, ChartGroupError::UnknownGroup), "{error:?}");
    }
    assert_eq!(closed_order(&database, &seeded), closed_before);
    assert_eq!(group_row(&database, &remaining), remaining_row);
    assert_eq!(group_row(&database, UNKNOWN_GROUP_ID), None);
}
