//! The tab commands of the chart group store: the tab a create appends, the tab activation
//! shows, the order a reorder saves and everything closing a tab keeps.

use super::{
    error::ChartGroupError,
    sqlite_group_store::SqliteGroupStore,
    store::{ChartGroupStore, ChartGroupUpdate},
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
use std::{collections::BTreeMap, sync::Arc};

/// A group the tests insert, which no command ever creates.
const EMPTY_GROUP_ID: &str = "empty-group";
/// A group id no row carries.
const UNKNOWN_GROUP_ID: &str = "missing-group";
/// A position after every group the tests create by command, so an inserted row never collides.
const LATE_POSITION: i64 = 99;

/// The group ids the window lists, in the order it lists them.
fn listed_group_ids(store: &SqliteGroupStore) -> Vec<String> {
    let groups = store.load_groups().expect("the groups load");
    groups.into_iter().map(|group| group.group_id).collect()
}

/// A store on a fresh database whose first listed tab is the seeded group.
fn seeded_store() -> (Arc<SqliteDatabase>, SqliteGroupStore, String) {
    let database = database();
    let store = store_on(&database);
    let seeded = seeded_group_id(&store);
    (database, store, seeded)
}

/// The closed order of one group, or none while its tab is still open or carries no row.
fn closed_order(database: &SqliteDatabase, group_id: &str) -> Option<i64> {
    let query = "SELECT closed_order FROM chart_groups WHERE group_id = ?1";
    database
        .read(|connection| -> Outcome<Option<i64>> {
            let closed = connection
                .query_row(query, params![group_id], |row| row.get::<_, Option<i64>>(0))
                .optional()?;
            Ok(closed.flatten())
        })
        .expect("the closed order reads")
}

/// How many rows every table other than `chart_groups` holds, so a close is seen to leave them.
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
                let count_query = format!("SELECT count(*) FROM \"{table_name}\"");
                let count = connection.query_row(&count_query, params![], |row| row.get(0))?;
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
    let (_database, store, seeded) = seeded_store();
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
    let (database, store, seeded) = seeded_store();
    let created = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    store.close_group(&created).expect("the tab closes");
    insert_empty_group(&database, EMPTY_GROUP_ID, LATE_POSITION);
    let listed_before = listed_group_ids(&store);
    let seeded_row = group_row(&database, &seeded);
    let created_row = group_row(&database, &created);
    let refusals = [UNKNOWN_GROUP_ID, created.as_str(), EMPTY_GROUP_ID].map(|group_id| {
        (
            group_id,
            store.activate_group(group_id).expect_err(group_id),
        )
    });
    for (group_id, error) in refusals {
        assert!(
            matches!(error, ChartGroupError::UnknownGroup),
            "{group_id}: {error:?}"
        );
    }
    assert_eq!(listed_group_ids(&store), listed_before);
    assert_eq!(group_row(&database, &seeded), seeded_row);
    assert_eq!(group_row(&database, &created), created_row);
}

#[test]
fn reordering_the_tabs_round_trips_through_the_group_list() {
    let (database, store, seeded) = seeded_store();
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
    let (database, store, seeded) = seeded_store();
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
            "{order:?}: {error:?}"
        );
        assert_eq!(listed_group_ids(&store), listed_before);
        assert_eq!(group_row(&database, &seeded), seeded_row);
        assert_eq!(group_row(&database, &second), second_row);
    }
}

#[test]
fn closing_a_tab_keeps_everything_its_charts_saved() {
    let (database, store, seeded) = seeded_store();
    let closed = store.create_group().expect("a tab is created");
    let chart_id = closed.charts[0].chart_id.clone();
    let selection_scope = scope(&chart_id, ACCOUNT_KEY, "NAS100");
    store
        .save_selection(&selection_scope, "H1")
        .expect("the selection saves");
    let kept = store.create_group().expect("a tab is created").group_id;
    store.activate_group(&seeded).expect("the tab is shown");
    let charts_before = chart_count(&database, &closed.group_id);
    let selections_before = selection_rows(&database, &chart_id);
    let other_rows_before = stored_row_counts(&database);
    store.close_group(&closed.group_id).expect("the tab closes");
    assert_eq!(chart_count(&database, &closed.group_id), charts_before);
    assert_eq!(selection_rows(&database, &chart_id), selections_before);
    assert_eq!(stored_row_counts(&database), other_rows_before);
    assert_eq!(listed_group_ids(&store), vec![seeded, kept]);
}

#[test]
fn every_closed_tab_records_a_rising_closed_order() {
    let (database, store, seeded) = seeded_store();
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
    let (database, store, seeded) = seeded_store();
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
    let (_database, store, seeded) = seeded_store();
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
    let (database, store, seeded) = seeded_store();
    let remaining = store.create_group().expect("a tab is created").group_id;
    store.close_group(&seeded).expect("the tab closes");
    let closed_before = closed_order(&database, &seeded);
    let remaining_row = group_row(&database, &remaining);
    let refusals = [UNKNOWN_GROUP_ID, seeded.as_str()]
        .map(|group_id| (group_id, store.close_group(group_id).expect_err(group_id)));
    for (group_id, error) in refusals {
        assert!(
            matches!(error, ChartGroupError::UnknownGroup),
            "{group_id}: {error:?}"
        );
    }
    assert_eq!(closed_order(&database, &seeded), closed_before);
    assert_eq!(group_row(&database, &remaining), remaining_row);
    assert_eq!(group_row(&database, UNKNOWN_GROUP_ID), None);
}

#[test]
fn closing_one_chart_archives_it_and_moves_active_to_its_neighbour() {
    let (_database, store, seeded) = seeded_store();
    let first = store.load_groups().expect("groups load")[0].charts[0]
        .chart_id
        .clone();
    let second = store.create_chart(&seeded).expect("second chart").chart_id;
    let third = store.create_chart(&seeded).expect("third chart").chart_id;

    // Closing an inactive chart keeps the active chart as it was.
    store.close_chart(&seeded, &third).expect("close inactive");
    let after_inactive = &store.load_groups().expect("groups load")[0];
    assert_eq!(after_inactive.active_chart_id, first);
    assert_eq!(
        after_inactive
            .charts
            .iter()
            .map(|c| c.chart_id.as_str())
            .collect::<Vec<_>>(),
        vec![first.as_str(), second.as_str()]
    );

    // Closing the active chart promotes its neighbour.
    store.close_chart(&seeded, &first).expect("close active");
    let after_active = &store.load_groups().expect("groups load")[0];
    assert_eq!(after_active.active_chart_id, second);
    assert_eq!(
        after_active
            .charts
            .iter()
            .map(|c| c.chart_id.as_str())
            .collect::<Vec<_>>(),
        vec![second.as_str()]
    );
}

#[test]
fn closing_the_last_chart_of_a_group_is_refused() {
    let (_database, store, seeded) = seeded_store();
    let only = store.load_groups().expect("groups load")[0].charts[0]
        .chart_id
        .clone();
    let error = store
        .close_chart(&seeded, &only)
        .expect_err("last chart stays open");
    assert!(
        matches!(error, ChartGroupError::LastChartStaysOpen),
        "{error:?}"
    );
}

#[test]
fn closing_an_unknown_or_foreign_chart_is_refused() {
    let (_database, store, seeded) = seeded_store();
    let other_group = store.create_group().expect("other group");
    let foreign_chart = other_group.charts[0].chart_id.clone();

    assert!(matches!(
        store.close_chart(&seeded, "no-such-chart"),
        Err(ChartGroupError::UnknownChart)
    ));
    assert!(matches!(
        store.close_chart(&seeded, &foreign_chart),
        Err(ChartGroupError::UnknownChart)
    ));
    assert!(matches!(
        store.close_chart(UNKNOWN_GROUP_ID, &foreign_chart),
        Err(ChartGroupError::UnknownGroup)
    ));
    store.activate_group(&seeded).expect("activate seeded");
    store
        .close_group(&other_group.group_id)
        .expect("close other group");
    assert!(matches!(
        store.close_chart(&other_group.group_id, &foreign_chart),
        Err(ChartGroupError::UnknownGroup)
    ));
}

#[test]
fn a_chart_closed_with_close_chart_hands_over_its_saved_settings() {
    let (database, store, seeded) = seeded_store();
    let first = store.load_groups().expect("groups load")[0].charts[0]
        .chart_id
        .clone();
    let second = store.create_chart(&seeded).expect("second chart").chart_id;
    let third = store.create_chart(&seeded).expect("third chart").chart_id;
    database
        .write(|connection| -> Outcome<()> {
            connection.execute(
                "INSERT INTO chart_setting_overrides (chart_id, account_key, symbol, settings) VALUES (?1, 'acc-1', 'EURUSD', '{}')",
                params![second.as_str()],
            )?;
            Ok(())
        })
        .expect("override inserted");
    store.close_chart(&seeded, &second).expect("close chart");
    let scope =
        crate::chart_database::ChartScope::new(third.clone(), "acc-1".into(), "EURUSD".into())
            .expect("scope");
    let moved = store
        .take_over_closed_work(&scope)
        .expect("take over succeeds");
    assert!(moved);
    assert_eq!(store.load_groups().expect("groups load")[0].charts.len(), 2);
    assert_eq!(
        store.load_groups().expect("groups load")[0].charts[0].chart_id,
        first
    );
}

#[test]
fn closing_the_middle_active_chart_activates_its_next_neighbour_not_the_first() {
    let (_database, store, seeded) = seeded_store();
    let group = store.load_groups().expect("groups load")[0].clone();
    let first = group.charts[0].chart_id.clone();
    let second = store.create_chart(&seeded).expect("second chart").chart_id;
    let third = store.create_chart(&seeded).expect("third chart").chart_id;

    let update = ChartGroupUpdate {
        group_id: group.group_id,
        name: group.name,
        layout_id: group.layout_id,
        layout_sizes: group.layout_sizes,
        sync: group.sync,
        active_chart_id: second.clone(),
    };
    store.save_group(&update).expect("activate middle chart");

    store
        .close_chart(&seeded, &second)
        .expect("close middle active chart");
    let after = &store.load_groups().expect("groups load")[0];
    assert_eq!(
        after
            .charts
            .iter()
            .map(|c| c.chart_id.as_str())
            .collect::<Vec<_>>(),
        vec![first.as_str(), third.as_str()]
    );
    assert_eq!(after.active_chart_id, third);
}

// Not on Windows: linking `tauri::test::mock_app()` imports a dialog symbol whose manifest is
// absent from the unit-test binary, causing STATUS_ENTRYPOINT_NOT_FOUND (0xc0000139).
#[cfg(not(windows))]
#[test]
fn close_chart_command_closes_an_extra_chart_and_refuses_the_last_one() {
    use super::ChartGroupState;
    use crate::bar_cache::BarCacheState;
    use crate::chart_database;
    use tauri::Manager;

    let app = tauri::test::mock_app();
    app.manage(ChartGroupState::from_database(chart_database::in_memory()));
    app.manage(BarCacheState::open(None));
    tauri::async_runtime::block_on(async {
        let groups = super::load_chart_groups(app.state())
            .await
            .expect("groups load");
        let group_id = groups[0].group_id.clone();
        let first = groups[0].charts[0].chart_id.clone();
        let second = super::create_chart(app.state(), group_id.clone())
            .await
            .expect("second chart creates")
            .chart_id;

        super::close_chart(app.state(), app.state(), group_id.clone(), second)
            .await
            .expect("closing extra chart succeeds");
        let remaining = super::load_chart_groups(app.state())
            .await
            .expect("groups reload");
        assert_eq!(remaining[0].charts.len(), 1);
        assert_eq!(remaining[0].charts[0].chart_id, first);

        let error = super::close_chart(app.state(), app.state(), group_id, first)
            .await
            .expect_err("closing the last chart fails");
        assert!(!error.is_empty());
    });
}
