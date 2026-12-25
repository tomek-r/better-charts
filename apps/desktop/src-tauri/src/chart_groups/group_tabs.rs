//! The four writes that create, show, reorder and close the tabs of the window. The window
//! lists the open groups holding at least one chart, so those are the tabs these writes append,
//! activate, order and close.

use super::{error::ChartGroupError, sqlite_group_store::insert_chart};
use sqlite_store::{
    rusqlite::{params, Connection},
    Outcome,
};
use std::collections::BTreeSet;

/// The position after every group in the table. A closed group keeps the position it had, so a
/// new position has to clear that one too.
const SELECT_NEXT_POSITION: &str = "SELECT coalesce(max(position), 0) + 1 FROM chart_groups";

/// The order after every group that closed before, so the group closed last holds the highest.
const SELECT_NEXT_CLOSED_ORDER: &str =
    "SELECT coalesce(max(closed_order), 0) + 1 FROM chart_groups";

/// The UNIQUE position makes this the one group written at `position`.
const SELECT_GROUP_AT_POSITION: &str = "SELECT group_id FROM chart_groups WHERE position = ?1";

const SELECT_LISTED_GROUPS: &str = "\
SELECT group_id, is_active
FROM chart_groups
WHERE closed_order IS NULL
  AND EXISTS (SELECT 1 FROM charts WHERE charts.group_id = chart_groups.group_id)
ORDER BY position";

const INSERT_GROUP: &str = "\
INSERT INTO chart_groups (group_id, position, is_active)
VALUES (lower(hex(randomblob(16))), ?1, 1)";

const DEACTIVATE_GROUPS: &str = "UPDATE chart_groups SET is_active = 0 WHERE is_active <> 0";

const ACTIVATE_GROUP: &str = "UPDATE chart_groups SET is_active = 1 WHERE group_id = ?1";

const SET_ACTIVE_CHART: &str = "UPDATE chart_groups SET active_chart_id = ?2 WHERE group_id = ?1";

const UPDATE_POSITION: &str = "UPDATE chart_groups SET position = ?2 WHERE group_id = ?1";

const CLOSE_GROUP: &str =
    "UPDATE chart_groups SET closed_order = ?2, is_active = 0 WHERE group_id = ?1";

struct ListedGroup {
    group_id: String,
    is_active: bool,
}

pub(super) fn create_group(connection: &Connection) -> Outcome<Result<String, ChartGroupError>> {
    deactivate_groups(connection)?;
    let position = next_position(connection)?;
    connection.execute(INSERT_GROUP, params![position])?;
    let group_id: String =
        connection.query_row(SELECT_GROUP_AT_POSITION, params![position], |row| {
            row.get(0)
        })?;
    let chart_id = insert_chart(connection, &group_id)?.chart_id;
    connection.execute(SET_ACTIVE_CHART, params![group_id, chart_id])?;
    Ok(Ok(group_id))
}

pub(super) fn activate_group(
    connection: &Connection,
    group_id: &str,
) -> Outcome<Result<(), ChartGroupError>> {
    if !is_listed(&listed_groups(connection)?, group_id) {
        return Ok(Err(ChartGroupError::UnknownGroup));
    }
    deactivate_groups(connection)?;
    connection.execute(ACTIVATE_GROUP, params![group_id])?;
    Ok(Ok(()))
}

pub(super) fn reorder_groups(
    connection: &Connection,
    group_ids: &[String],
) -> Outcome<Result<(), ChartGroupError>> {
    if !names_every_listed_group(&listed_groups(connection)?, group_ids) {
        return Ok(Err(ChartGroupError::GroupOrderMismatch));
    }
    for (position, group_id) in (next_position(connection)?..).zip(group_ids) {
        connection.execute(UPDATE_POSITION, params![group_id, position])?;
    }
    Ok(Ok(()))
}

/// A group the window shows stays open, so the last listed group is never closed either.
pub(super) fn close_group(
    connection: &Connection,
    group_id: &str,
) -> Outcome<Result<(), ChartGroupError>> {
    let listed = listed_groups(connection)?;
    if !is_listed(&listed, group_id) {
        return Ok(Err(ChartGroupError::UnknownGroup));
    }
    if shown_group_id(&listed) == Some(group_id) {
        return Ok(Err(ChartGroupError::ActiveGroupStaysOpen));
    }
    let closed_order: i64 =
        connection.query_row(SELECT_NEXT_CLOSED_ORDER, params![], |row| row.get(0))?;
    connection.execute(CLOSE_GROUP, params![group_id, closed_order])?;
    Ok(Ok(()))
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
        .collect::<Result<Vec<_>, _>>()?;
    Ok(listed)
}

fn is_listed(listed: &[ListedGroup], group_id: &str) -> bool {
    listed.iter().any(|group| group.group_id == group_id)
}

/// The first listed one when none carries the flag, the way `load_groups` marks the shown tab.
fn shown_group_id(listed: &[ListedGroup]) -> Option<&str> {
    listed
        .iter()
        .find(|group| group.is_active)
        .or_else(|| listed.first())
        .map(|group| group.group_id.as_str())
}

fn names_every_listed_group(listed: &[ListedGroup], group_ids: &[String]) -> bool {
    let listed_ids: BTreeSet<&str> = listed.iter().map(|group| group.group_id.as_str()).collect();
    let requested: BTreeSet<&str> = group_ids.iter().map(String::as_str).collect();
    requested == listed_ids && requested.len() == group_ids.len()
}

fn next_position(connection: &Connection) -> Outcome<i64> {
    Ok(connection.query_row(SELECT_NEXT_POSITION, params![], |row| row.get(0))?)
}

fn deactivate_groups(connection: &Connection) -> Outcome<()> {
    connection.execute(DEACTIVATE_GROUPS, params![])?;
    Ok(())
}
