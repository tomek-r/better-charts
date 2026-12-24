//! The four writes that create, show, reorder and close the tabs of the window. The window
//! lists the open groups holding at least one chart, so those are the tabs these writes append,
//! activate, order and close.

use super::sqlite_group_store::insert_chart;
use sqlite_store::{
    rusqlite::{params, Connection},
    Outcome,
};
use std::collections::BTreeSet;

/// The position after every group in the table. A closed group keeps the position it had, so a
/// new position has to clear that one too.
const SELECT_NEXT_POSITION: &str = "SELECT coalesce(max(position), 0) + 1 FROM chart_groups";

/// The closed order after every group that closed before, so the group closed last holds the
/// highest value.
const SELECT_NEXT_CLOSED_ORDER: &str =
    "SELECT coalesce(max(closed_order), 0) + 1 FROM chart_groups";

/// The UNIQUE position makes this the one group written at `position`.
const SELECT_GROUP_AT_POSITION: &str = "SELECT group_id FROM chart_groups WHERE position = ?1";

/// The tabs the window lists, in the order it shows them.
const SELECT_LISTED_GROUPS: &str = "\
SELECT group_id, is_active
FROM chart_groups
WHERE closed_order IS NULL
  AND EXISTS (SELECT 1 FROM charts WHERE charts.group_id = chart_groups.group_id)
ORDER BY position";

/// A new tab, on the layout and with the sync switches the table defaults to and no name.
const INSERT_GROUP: &str = "\
INSERT INTO chart_groups (group_id, position, is_active)
VALUES (lower(hex(randomblob(16))), ?1, 1)";

const DEACTIVATE_GROUPS: &str = "UPDATE chart_groups SET is_active = 0 WHERE is_active <> 0";

const ACTIVATE_GROUP: &str = "UPDATE chart_groups SET is_active = 1 WHERE group_id = ?1";

const SET_ACTIVE_CHART: &str = "UPDATE chart_groups SET active_chart_id = ?2 WHERE group_id = ?1";

const UPDATE_POSITION: &str = "UPDATE chart_groups SET position = ?2 WHERE group_id = ?1";

const CLOSE_GROUP: &str =
    "UPDATE chart_groups SET closed_order = ?2, is_active = 0 WHERE group_id = ?1";

/// One tab the window lists, with the flag that marks the tab it shows.
struct ListedGroup {
    group_id: String,
    is_active: bool,
}

/// What closing one group did, so a refusal never surfaces as a store failure.
pub(super) enum CloseGroupOutcome {
    Closed,
    UnknownGroup,
    ActiveGroupStaysOpen,
}

/// Appends an open group after every position in the table with one chart on the default
/// template and makes it the only active group; answers with the new group's id.
pub(super) fn create_group(connection: &Connection) -> Outcome<String> {
    deactivate_groups(connection)?;
    let position = next_position(connection)?;
    connection.execute(INSERT_GROUP, params![position])?;
    let group_id: String =
        connection.query_row(SELECT_GROUP_AT_POSITION, params![position], |row| {
            row.get(0)
        })?;
    let chart_id = insert_chart(connection, &group_id)?.chart_id;
    connection.execute(SET_ACTIVE_CHART, params![group_id, chart_id])?;
    Ok(group_id)
}

/// Makes `group_id` the only active group when the window lists it, and answers whether it did.
pub(super) fn activate_group(connection: &Connection, group_id: &str) -> Outcome<bool> {
    if !is_listed(&listed_groups(connection)?, group_id) {
        return Ok(false);
    }
    deactivate_groups(connection)?;
    connection.execute(ACTIVATE_GROUP, params![group_id])?;
    Ok(true)
}

/// Stores `group_ids` as the order of every listed group when it names each of them once,
/// starting after every position in the table so no write collides with a position still held.
pub(super) fn reorder_groups(connection: &Connection, group_ids: &[String]) -> Outcome<bool> {
    let listed = listed_groups(connection)?;
    if !names_every_listed_group(&listed, group_ids) {
        return Ok(false);
    }
    for (position, group_id) in (next_position(connection)?..).zip(group_ids) {
        connection.execute(UPDATE_POSITION, params![group_id, position])?;
    }
    Ok(true)
}

/// Closes one listed group the window is not showing, keeping every row its charts saved. The
/// last tab therefore stays open, because the window can only show another tab first.
pub(super) fn close_group(connection: &Connection, group_id: &str) -> Outcome<CloseGroupOutcome> {
    let listed = listed_groups(connection)?;
    if !is_listed(&listed, group_id) {
        return Ok(CloseGroupOutcome::UnknownGroup);
    }
    if shown_group_id(&listed) == Some(group_id) {
        return Ok(CloseGroupOutcome::ActiveGroupStaysOpen);
    }
    let closed_order = next_closed_order(connection)?;
    connection.execute(CLOSE_GROUP, params![group_id, closed_order])?;
    Ok(CloseGroupOutcome::Closed)
}

fn listed_groups(connection: &Connection) -> Outcome<Vec<ListedGroup>> {
    let mut statement = connection.prepare(SELECT_LISTED_GROUPS)?;
    let listed = statement
        .query_map(params![], |row| {
            Ok(ListedGroup {
                group_id: row.get(0)?,
                is_active: row.get(1)?,
            })
        })?
        .collect::<Result<Vec<ListedGroup>, _>>()?;
    Ok(listed)
}

/// Whether the window lists `group_id`: an open group holding at least one chart.
fn is_listed(listed: &[ListedGroup], group_id: &str) -> bool {
    listed.iter().any(|group| group.group_id == group_id)
}

/// The tab the window shows: the first listed one carrying the active flag, or the first listed
/// one when none does — the way `load_groups` lists them.
fn shown_group_id(listed: &[ListedGroup]) -> Option<&str> {
    let shown = listed
        .iter()
        .find(|group| group.is_active)
        .or_else(|| listed.first());
    shown.map(|group| group.group_id.as_str())
}

fn names_every_listed_group(listed: &[ListedGroup], group_ids: &[String]) -> bool {
    let mut listed_ids: BTreeSet<&str> = BTreeSet::new();
    for group in listed {
        listed_ids.insert(group.group_id.as_str());
    }
    let requested: BTreeSet<&str> = group_ids.iter().map(String::as_str).collect();
    requested == listed_ids && requested.len() == group_ids.len()
}

fn next_position(connection: &Connection) -> Outcome<i64> {
    let position = connection.query_row(SELECT_NEXT_POSITION, params![], |row| row.get(0))?;
    Ok(position)
}

fn next_closed_order(connection: &Connection) -> Outcome<i64> {
    let closed_order =
        connection.query_row(SELECT_NEXT_CLOSED_ORDER, params![], |row| row.get(0))?;
    Ok(closed_order)
}

fn deactivate_groups(connection: &Connection) -> Outcome<()> {
    connection.execute(DEACTIVATE_GROUPS, params![])?;
    Ok(())
}
