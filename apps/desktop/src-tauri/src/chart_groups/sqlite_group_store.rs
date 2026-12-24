//! The chart groups, their charts and the selection each chart keeps per account in the app's
//! one SQLite file. The layout and sizes are stored and handed back unchanged: what the layouts
//! mean is the frontend's business, so this store only ever checks their form.

use super::{
    closed_work::{self, TakeOverOutcome},
    error::ChartGroupError,
    group_tabs::{self, CloseGroupOutcome},
    store::{ChartGroup, ChartGroupStore, ChartGroupUpdate, ChartSelection, ChartSync, GroupChart},
};
use crate::bridge::chart_registry::MAX_OPEN_CHARTS;
use crate::chart_database::limits::is_present_within;
use crate::chart_database::ChartScope;
use crate::chart_settings::{seed_first_chart, DEFAULT_TEMPLATE_ID, MAX_SETTINGS_BYTES};
use serde_json::Value;
use sqlite_store::{
    rusqlite::{params, Connection, OptionalExtension},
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

/// Every open group that holds at least one chart: a group without a chart has nothing to draw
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
    /// The groups of `database`, the one chart database the app opens at startup.
    pub(super) fn from_database(database: Arc<SqliteDatabase>) -> Self {
        Self { database }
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
        let group_id = self
            .database
            .write(group_tabs::create_group)
            .map_err(ChartGroupError::while_writing)?;
        self.load_groups()?
            .into_iter()
            .find(|group| group.group_id == group_id)
            .ok_or(ChartGroupError::Unreadable)
    }

    fn activate_group(&self, group_id: &str) -> Result<(), ChartGroupError> {
        let activated = self
            .database
            .write(|connection| group_tabs::activate_group(connection, group_id))
            .map_err(ChartGroupError::while_writing)?;
        if activated {
            Ok(())
        } else {
            Err(ChartGroupError::UnknownGroup)
        }
    }

    fn reorder_groups(&self, group_ids: &[String]) -> Result<(), ChartGroupError> {
        let saved = self
            .database
            .write(|connection| group_tabs::reorder_groups(connection, group_ids))
            .map_err(ChartGroupError::while_writing)?;
        if saved {
            Ok(())
        } else {
            Err(ChartGroupError::GroupOrderMismatch)
        }
    }

    fn close_group(&self, group_id: &str) -> Result<(), ChartGroupError> {
        let outcome = self
            .database
            .write(|connection| group_tabs::close_group(connection, group_id))
            .map_err(ChartGroupError::while_writing)?;
        match outcome {
            CloseGroupOutcome::Closed => Ok(()),
            CloseGroupOutcome::UnknownGroup => Err(ChartGroupError::UnknownGroup),
            CloseGroupOutcome::ActiveGroupStaysOpen => Err(ChartGroupError::ActiveGroupStaysOpen),
        }
    }

    fn save_group(&self, update: &ChartGroupUpdate) -> Result<(), ChartGroupError> {
        let layout_sizes = validate_group_update(update)?;
        let outcome = self
            .database
            .write(|connection| write_group(connection, update, layout_sizes.as_deref()))
            .map_err(ChartGroupError::while_writing)?;
        match outcome {
            SaveGroupOutcome::Saved => Ok(()),
            SaveGroupOutcome::UnknownGroup => Err(ChartGroupError::UnknownGroup),
            SaveGroupOutcome::ChartNotInGroup => Err(ChartGroupError::ActiveChartNotInGroup),
        }
    }

    fn create_chart(&self, group_id: &str) -> Result<GroupChart, ChartGroupError> {
        let outcome = self
            .database
            .write(|connection| append_chart(connection, group_id))
            .map_err(ChartGroupError::while_writing)?;
        match outcome {
            AppendChartOutcome::Created(chart) => Ok(chart),
            AppendChartOutcome::UnknownGroup => Err(ChartGroupError::UnknownGroup),
            AppendChartOutcome::LimitReached => Err(ChartGroupError::TooManyCharts),
        }
    }

    fn save_selection(&self, scope: &ChartScope, timeframe: &str) -> Result<(), ChartGroupError> {
        validate_timeframe(timeframe)?;
        let saved = self
            .database
            .write(|connection| upsert_selection(connection, scope, timeframe))
            .map_err(ChartGroupError::while_writing)?;
        if saved {
            Ok(())
        } else {
            Err(ChartGroupError::UnknownChart)
        }
    }

    fn take_over_closed_work(&self, scope: &ChartScope) -> Result<bool, ChartGroupError> {
        let outcome = self
            .database
            .write(|connection| closed_work::take_over_closed_work(connection, scope))
            .map_err(ChartGroupError::while_writing)?;
        match outcome {
            TakeOverOutcome::Moved => Ok(true),
            TakeOverOutcome::NothingToMove => Ok(false),
            TakeOverOutcome::UnknownChart => Err(ChartGroupError::UnknownChart),
        }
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
    /// The view of this group: its layout sizes parsed and its active chart always one of its
    /// charts. A group holding no chart has nothing to draw and no active chart, so it is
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

/// What saving one group did, so a refusal never surfaces as a store failure.
enum SaveGroupOutcome {
    Saved,
    UnknownGroup,
    ChartNotInGroup,
}

/// What appending one chart did, so a refusal never surfaces as a store failure.
enum AppendChartOutcome {
    Created(GroupChart),
    UnknownGroup,
    LimitReached,
}

/// The open groups and their charts; only open groups holding at least one chart are listed,
/// because a group without a chart has nothing to draw and no active chart, so a database
/// without such a group — no open group, or every open group empty — gets one group and one
/// chart seeded inside the same write, so two windows never seed two groups.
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

/// The stored groups as views, with exactly one open group marked active.
fn into_chart_groups(stored: Vec<StoredGroup>) -> Result<Vec<ChartGroup>, ChartGroupError> {
    let mut groups = stored
        .into_iter()
        .map(StoredGroup::into_view)
        .collect::<Result<Vec<_>, _>>()?;
    mark_active_group(&mut groups);
    Ok(groups)
}

/// Marks the first group that carries the active flag, or the first open group when none does.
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

/// The chart the group shows: the stored one when it names a chart of this group, else the
/// group's first chart. A group holding no chart has no chart to fall back to, so it is
/// [`ChartGroupError::Unreadable`] instead of an empty id.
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

/// The shapes a group update must hold before it may touch a row; answers with the layout sizes
/// text to store.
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
) -> Outcome<SaveGroupOutcome> {
    if !group_is_open(connection, &update.group_id)? {
        return Ok(SaveGroupOutcome::UnknownGroup);
    }
    if !chart_is_in_group(connection, &update.group_id, &update.active_chart_id)? {
        return Ok(SaveGroupOutcome::ChartNotInGroup);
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
    Ok(SaveGroupOutcome::Saved)
}

fn append_chart(connection: &Connection, group_id: &str) -> Outcome<AppendChartOutcome> {
    if !group_is_open(connection, group_id)? {
        return Ok(AppendChartOutcome::UnknownGroup);
    }
    if chart_count(connection, group_id)? >= MAX_OPEN_CHARTS {
        return Ok(AppendChartOutcome::LimitReached);
    }
    let chart = insert_chart(connection, group_id)?;
    Ok(AppendChartOutcome::Created(chart))
}

/// Inserts one chart on the default template after every chart of the group and answers with
/// it.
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

fn upsert_selection(connection: &Connection, scope: &ChartScope, timeframe: &str) -> Outcome<bool> {
    if !chart_exists(connection, scope.chart_id())? {
        return Ok(false);
    }
    let (chart_id, account_key, symbol) = scope.params();
    connection.execute(
        UPSERT_SELECTION,
        params![chart_id, account_key, symbol, timeframe],
    )?;
    Ok(true)
}

fn group_is_open(connection: &Connection, group_id: &str) -> Outcome<bool> {
    let stored: Option<i64> = connection
        .query_row(SELECT_OPEN_GROUP, params![group_id], |row| row.get(0))
        .optional()?;
    Ok(stored.is_some())
}

fn chart_is_in_group(connection: &Connection, group_id: &str, chart_id: &str) -> Outcome<bool> {
    let stored: Option<i64> = connection
        .query_row(SELECT_GROUP_CHART, params![group_id, chart_id], |row| {
            row.get(0)
        })
        .optional()?;
    Ok(stored.is_some())
}

fn chart_exists(connection: &Connection, chart_id: &str) -> Outcome<bool> {
    let stored: Option<i64> = connection
        .query_row(SELECT_CHART, params![chart_id], |row| row.get(0))
        .optional()?;
    Ok(stored.is_some())
}
