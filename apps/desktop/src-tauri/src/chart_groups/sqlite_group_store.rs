//! The chart groups, their charts and the selection each chart keeps per account in the app's
//! one SQLite file. The layout and sizes are stored and handed back unchanged: what the layouts
//! mean is the frontend's business, so this store only ever checks their form.

use super::{
    closed_work,
    error::ChartGroupError,
    group_tabs,
    store::{ChartGroup, ChartGroupStore, ChartGroupUpdate, ChartSelection, ChartSync, GroupChart},
};
use crate::bridge::chart_registry::MAX_OPEN_CHARTS;
use crate::chart_database::limits::is_present_within;
use crate::chart_database::ChartScope;
use crate::chart_settings::{seed_first_chart, DEFAULT_TEMPLATE_ID, MAX_SETTINGS_BYTES};
use serde_json::Value;
use sqlite_store::{
    rusqlite::{params, Connection, OptionalExtension, Params},
    Outcome, SqliteDatabase,
};
use std::collections::BTreeMap;
use std::sync::Arc;

/// Longest accepted group name in bytes.
pub(super) const MAX_GROUP_NAME_BYTES: usize = 256;
/// Longest accepted layout id in bytes.
pub(super) const MAX_LAYOUT_ID_BYTES: usize = 64;
/// Longest accepted timeframe a chart selection may hold in bytes.
pub(super) const MAX_TIMEFRAME_BYTES: usize = 32;

/// Every open group that holds at least one chart: a group holding no chart has nothing to draw
/// and no active chart, so it is left out as if it were closed.
const SELECT_OPEN_GROUPS: &str = "\
SELECT group_id, name, layout_id, layout_sizes,
       sync_symbol, sync_interval, sync_crosshair, sync_time, sync_date_range,
       active_chart_id, is_active
FROM chart_groups
WHERE closed_order IS NULL
  AND EXISTS (SELECT 1 FROM charts WHERE charts.group_id = chart_groups.group_id)
ORDER BY position";

const SELECT_GROUP_CHARTS: &str = "\
SELECT chart_id, template_id
FROM charts
WHERE group_id = ?1
ORDER BY position";

const SELECT_CHART_SELECTIONS: &str = "\
SELECT account_key, symbol, timeframe
FROM chart_selections
WHERE chart_id = ?1
ORDER BY account_key";

const SELECT_OPEN_GROUP: &str = "\
SELECT 1 FROM chart_groups WHERE group_id = ?1 AND closed_order IS NULL";

const SELECT_GROUP_CHART: &str = "\
SELECT 1 FROM charts WHERE group_id = ?1 AND chart_id = ?2";

const SELECT_CHART: &str = "SELECT 1 FROM charts WHERE chart_id = ?1";

const SELECT_CHART_COUNT: &str = "SELECT count(*) FROM charts WHERE group_id = ?1";

const INSERT_CHART: &str = "\
INSERT INTO charts (chart_id, group_id, template_id, position)
VALUES (lower(hex(randomblob(16))), ?1, ?2,
        (SELECT coalesce(max(position) + 1, 0) FROM charts WHERE group_id = ?1))";

const SELECT_APPENDED_CHART: &str = "\
SELECT chart_id, template_id
FROM charts
WHERE group_id = ?1
ORDER BY position DESC
LIMIT 1";

const UPDATE_GROUP: &str = "\
UPDATE chart_groups
SET name = ?2,
    layout_id = ?3,
    layout_sizes = ?4,
    sync_symbol = ?5,
    sync_interval = ?6,
    sync_crosshair = ?7,
    sync_time = ?8,
    sync_date_range = ?9,
    active_chart_id = ?10
WHERE group_id = ?1 AND closed_order IS NULL";

const UPSERT_SELECTION: &str = "\
INSERT INTO chart_selections (chart_id, account_key, symbol, timeframe)
VALUES (?1, ?2, ?3, ?4)
ON CONFLICT (chart_id, account_key) DO UPDATE SET
  symbol = excluded.symbol,
  timeframe = excluded.timeframe";

/// The chart groups of this installation, kept in the chart database the app opened once.
pub(super) struct SqliteGroupStore {
    database: Arc<SqliteDatabase>,
}

impl SqliteGroupStore {
    pub(super) fn from_database(database: Arc<SqliteDatabase>) -> Self {
        Self { database }
    }

    /// Runs one write and answers with the refusal the write returned, so a refusal never
    /// surfaces as a storage failure.
    fn write<T>(
        &self,
        changes: impl FnOnce(&Connection) -> Outcome<Result<T, ChartGroupError>> + Send,
    ) -> Result<T, ChartGroupError> {
        self.database
            .write(changes)
            .map_err(ChartGroupError::while_writing)?
    }
}

impl ChartGroupStore for SqliteGroupStore {
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError> {
        let stored = self
            .database
            .write(read_or_seed_groups)
            .map_err(ChartGroupError::while_reading)?;
        into_chart_groups(stored)
    }

    fn create_group(&self) -> Result<ChartGroup, ChartGroupError> {
        let group_id = self.write(group_tabs::create_group)?;
        self.load_groups()?
            .into_iter()
            .find(|group| group.group_id == group_id)
            .ok_or(ChartGroupError::Unreadable)
    }

    fn activate_group(&self, group_id: &str) -> Result<(), ChartGroupError> {
        self.write(|connection| group_tabs::activate_group(connection, group_id))
    }

    fn reorder_groups(&self, group_ids: &[String]) -> Result<(), ChartGroupError> {
        self.write(|connection| group_tabs::reorder_groups(connection, group_ids))
    }

    fn close_group(&self, group_id: &str) -> Result<(), ChartGroupError> {
        self.write(|connection| group_tabs::close_group(connection, group_id))
    }

    fn close_chart(&self, group_id: &str, chart_id: &str) -> Result<(), ChartGroupError> {
        self.write(|connection| group_tabs::close_chart(connection, group_id, chart_id))
    }

    fn save_group(&self, update: &ChartGroupUpdate) -> Result<(), ChartGroupError> {
        let layout_sizes = validate_group_update(update)?;
        self.write(|connection| write_group(connection, update, layout_sizes.as_deref()))
    }

    fn create_chart(&self, group_id: &str) -> Result<GroupChart, ChartGroupError> {
        self.write(|connection| append_chart(connection, group_id))
    }

    fn save_selection(&self, scope: &ChartScope, timeframe: &str) -> Result<(), ChartGroupError> {
        validate_timeframe(timeframe)?;
        self.write(|connection| upsert_selection(connection, scope, timeframe))
    }

    fn take_over_closed_work(&self, scope: &ChartScope) -> Result<bool, ChartGroupError> {
        self.write(|connection| closed_work::take_over_closed_work(connection, scope))
    }
}

/// A group as the database keeps it, before its view resolves the active chart and the layout
/// sizes.
struct StoredGroup {
    group_id: String,
    name: Option<String>,
    layout_id: String,
    layout_sizes: Option<String>,
    sync: ChartSync,
    active_chart_id: Option<String>,
    is_active: bool,
    charts: Vec<GroupChart>,
}

impl StoredGroup {
    /// A group holding no chart has nothing to draw and no active chart, so it is
    /// [`ChartGroupError::Unreadable`] rather than a group with an empty active chart id.
    fn into_view(self) -> Result<ChartGroup, ChartGroupError> {
        let layout_sizes = parse_layout_sizes(self.layout_sizes)?;
        let active_chart_id = resolve_active_chart(self.active_chart_id, &self.charts)?;
        Ok(ChartGroup {
            group_id: self.group_id,
            name: self.name,
            layout_id: self.layout_id,
            layout_sizes,
            sync: self.sync,
            active_chart_id,
            is_active: self.is_active,
            charts: self.charts,
        })
    }
}

/// A database without a listed group gets its first group and chart seeded inside the same
/// write, so two windows never seed two groups.
fn read_or_seed_groups(connection: &Connection) -> Outcome<Vec<StoredGroup>> {
    let saved = read_stored_groups(connection)?;
    if !saved.is_empty() {
        return Ok(saved);
    }
    seed_first_chart(connection)?;
    read_stored_groups(connection)
}

fn read_stored_groups(connection: &Connection) -> Outcome<Vec<StoredGroup>> {
    let mut groups = read_group_rows(connection)?;
    for group in &mut groups {
        group.charts = read_group_charts(connection, &group.group_id)?;
    }
    Ok(groups)
}

fn read_group_rows(connection: &Connection) -> Outcome<Vec<StoredGroup>> {
    let mut statement = connection.prepare(SELECT_OPEN_GROUPS)?;
    let mut rows = statement.query(params![])?;
    let mut groups = Vec::new();
    while let Some(row) = rows.next()? {
        groups.push(StoredGroup {
            group_id: row.get(0)?,
            name: row.get(1)?,
            layout_id: row.get(2)?,
            layout_sizes: row.get(3)?,
            sync: ChartSync {
                symbol: row.get(4)?,
                interval: row.get(5)?,
                crosshair: row.get(6)?,
                time: row.get(7)?,
                date_range: row.get(8)?,
            },
            active_chart_id: row.get(9)?,
            is_active: row.get(10)?,
            charts: Vec::new(),
        });
    }
    Ok(groups)
}

fn read_group_charts(connection: &Connection, group_id: &str) -> Outcome<Vec<GroupChart>> {
    let mut charts = read_chart_rows(connection, group_id)?;
    for chart in &mut charts {
        chart.selections = read_chart_selections(connection, &chart.chart_id)?;
    }
    Ok(charts)
}

fn read_chart_rows(connection: &Connection, group_id: &str) -> Outcome<Vec<GroupChart>> {
    let mut statement = connection.prepare(SELECT_GROUP_CHARTS)?;
    let mut rows = statement.query(params![group_id])?;
    let mut charts = Vec::new();
    while let Some(row) = rows.next()? {
        charts.push(GroupChart {
            chart_id: row.get(0)?,
            template_id: row.get(1)?,
            selections: BTreeMap::new(),
        });
    }
    Ok(charts)
}

fn read_chart_selections(
    connection: &Connection,
    chart_id: &str,
) -> Outcome<BTreeMap<String, ChartSelection>> {
    let mut statement = connection.prepare(SELECT_CHART_SELECTIONS)?;
    let mut rows = statement.query(params![chart_id])?;
    let mut selections = BTreeMap::new();
    while let Some(row) = rows.next()? {
        selections.insert(
            row.get(0)?,
            ChartSelection {
                symbol: row.get(1)?,
                timeframe: row.get(2)?,
            },
        );
    }
    Ok(selections)
}

fn into_chart_groups(stored: Vec<StoredGroup>) -> Result<Vec<ChartGroup>, ChartGroupError> {
    let mut groups = stored
        .into_iter()
        .map(StoredGroup::into_view)
        .collect::<Result<Vec<_>, _>>()?;
    mark_active_group(&mut groups);
    Ok(groups)
}

/// The first group carrying the active flag stays the shown one, the first open group when none
/// does.
fn mark_active_group(groups: &mut [ChartGroup]) {
    let active = groups.iter().position(|group| group.is_active).unwrap_or(0);
    for (index, group) in groups.iter_mut().enumerate() {
        group.is_active = index == active;
    }
}

fn parse_layout_sizes(text: Option<String>) -> Result<Option<Value>, ChartGroupError> {
    let Some(text) = text else {
        return Ok(None);
    };
    let sizes: Value = serde_json::from_str(&text).map_err(|_| ChartGroupError::Unreadable)?;
    if !sizes.is_object() {
        return Err(ChartGroupError::Unreadable);
    }
    Ok(Some(sizes))
}

/// A group holding no chart has nothing to fall back to, so it is refused instead of answering
/// an empty active chart id.
fn resolve_active_chart(
    stored: Option<String>,
    charts: &[GroupChart],
) -> Result<String, ChartGroupError> {
    let Some(first) = charts.first() else {
        return Err(ChartGroupError::Unreadable);
    };
    let stored = stored.filter(|chart_id| {
        charts
            .iter()
            .any(|chart| chart.chart_id.as_str() == chart_id.as_str())
    });
    Ok(match stored {
        Some(chart_id) => chart_id,
        None => first.chart_id.clone(),
    })
}

/// Validates the update's fields and answers its layout sizes as the text the store keeps.
fn validate_group_update(update: &ChartGroupUpdate) -> Result<Option<String>, ChartGroupError> {
    validate_layout_id(&update.layout_id)?;
    validate_name(update.name.as_deref())?;
    validate_layout_sizes(update.layout_sizes.as_ref())
}

fn validate_layout_id(layout_id: &str) -> Result<(), ChartGroupError> {
    if !is_present_within(layout_id, MAX_LAYOUT_ID_BYTES)
        || !layout_id.chars().all(is_layout_id_character)
    {
        return Err(ChartGroupError::Invalid(format!(
            "A chart group layout needs 1 to {MAX_LAYOUT_ID_BYTES} bytes of a-z, 0-9 and '-'"
        )));
    }
    Ok(())
}

fn is_layout_id_character(character: char) -> bool {
    character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-'
}

fn validate_name(name: Option<&str>) -> Result<(), ChartGroupError> {
    let Some(name) = name else {
        return Ok(());
    };
    if name.trim().is_empty() {
        return Err(ChartGroupError::Invalid(
            "A chart group name cannot be blank".to_owned(),
        ));
    }
    if name.len() > MAX_GROUP_NAME_BYTES {
        return Err(ChartGroupError::Invalid(format!(
            "A chart group name may be at most {MAX_GROUP_NAME_BYTES} bytes"
        )));
    }
    Ok(())
}

fn validate_layout_sizes(layout_sizes: Option<&Value>) -> Result<Option<String>, ChartGroupError> {
    let Some(layout_sizes) = layout_sizes else {
        return Ok(None);
    };
    let Value::Object(sizes) = layout_sizes else {
        return Err(ChartGroupError::Invalid(
            "Chart layout sizes must be a JSON object".to_owned(),
        ));
    };
    let text = serde_json::to_string(sizes)
        .map_err(|_| ChartGroupError::Invalid("Chart layout sizes cannot be stored".to_owned()))?;
    if text.len() > MAX_SETTINGS_BYTES {
        return Err(ChartGroupError::Invalid(
            "Chart layout sizes are larger than a settings document may be".to_owned(),
        ));
    }
    Ok(Some(text))
}

fn validate_timeframe(timeframe: &str) -> Result<(), ChartGroupError> {
    if !is_present_within(timeframe, MAX_TIMEFRAME_BYTES) {
        return Err(ChartGroupError::Invalid(format!(
            "A chart selection needs a timeframe of 1 to {MAX_TIMEFRAME_BYTES} bytes"
        )));
    }
    Ok(())
}

fn write_group(
    connection: &Connection,
    update: &ChartGroupUpdate,
    layout_sizes: Option<&str>,
) -> Outcome<Result<(), ChartGroupError>> {
    if !group_is_open(connection, &update.group_id)? {
        return Ok(Err(ChartGroupError::UnknownGroup));
    }
    if !chart_is_in_group(connection, &update.group_id, &update.active_chart_id)? {
        return Ok(Err(ChartGroupError::ActiveChartNotInGroup));
    }
    connection.execute(
        UPDATE_GROUP,
        params![
            update.group_id.as_str(),
            update.name.as_deref(),
            update.layout_id.as_str(),
            layout_sizes,
            update.sync.symbol,
            update.sync.interval,
            update.sync.crosshair,
            update.sync.time,
            update.sync.date_range,
            update.active_chart_id.as_str(),
        ],
    )?;
    Ok(Ok(()))
}

fn append_chart(
    connection: &Connection,
    group_id: &str,
) -> Outcome<Result<GroupChart, ChartGroupError>> {
    if !group_is_open(connection, group_id)? {
        return Ok(Err(ChartGroupError::UnknownGroup));
    }
    if chart_count(connection, group_id)? >= MAX_OPEN_CHARTS {
        return Ok(Err(ChartGroupError::TooManyCharts));
    }
    Ok(Ok(insert_chart(connection, group_id)?))
}

pub(super) fn insert_chart(connection: &Connection, group_id: &str) -> Outcome<GroupChart> {
    connection.execute(INSERT_CHART, params![group_id, DEFAULT_TEMPLATE_ID])?;
    let chart = connection.query_row(SELECT_APPENDED_CHART, params![group_id], |row| {
        Ok(GroupChart {
            chart_id: row.get(0)?,
            template_id: row.get(1)?,
            selections: BTreeMap::new(),
        })
    })?;
    Ok(chart)
}

fn chart_count(connection: &Connection, group_id: &str) -> Outcome<usize> {
    let stored_count: i64 =
        connection.query_row(SELECT_CHART_COUNT, params![group_id], |row| row.get(0))?;
    Ok(usize::try_from(stored_count).unwrap_or(usize::MAX))
}

fn upsert_selection(
    connection: &Connection,
    scope: &ChartScope,
    timeframe: &str,
) -> Outcome<Result<(), ChartGroupError>> {
    if !chart_exists(connection, scope.chart_id())? {
        return Ok(Err(ChartGroupError::UnknownChart));
    }
    let (chart_id, account_key, symbol) = scope.params();
    connection.execute(
        UPSERT_SELECTION,
        params![chart_id, account_key, symbol, timeframe],
    )?;
    Ok(Ok(()))
}

fn group_is_open(connection: &Connection, group_id: &str) -> Outcome<bool> {
    query_answers_a_row(connection, SELECT_OPEN_GROUP, params![group_id])
}

fn chart_is_in_group(connection: &Connection, group_id: &str, chart_id: &str) -> Outcome<bool> {
    query_answers_a_row(connection, SELECT_GROUP_CHART, params![group_id, chart_id])
}

fn chart_exists(connection: &Connection, chart_id: &str) -> Outcome<bool> {
    query_answers_a_row(connection, SELECT_CHART, params![chart_id])
}

/// Whether the query finding one row with `parameters` answers it.
pub(super) fn query_answers_a_row(
    connection: &Connection,
    query: &str,
    parameters: impl Params,
) -> Outcome<bool> {
    let matching_row: Option<i64> = connection
        .query_row(query, parameters, |row| row.get(0))
        .optional()?;
    Ok(matching_row.is_some())
}
