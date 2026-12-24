//! The drawings and settings of one closed chart for one account and symbol. The chart that
//! opens the same account and symbol without any takes them over from the most recently closed
//! chart still holding some, so a closed chart can restore what it saved later.

use crate::chart_database::ChartScope;
use sqlite_store::{
    rusqlite::{params, Connection, OptionalExtension},
    Outcome,
};

/// The chart of an open group, which is the only chart that may take work over.
const SELECT_OPEN_TARGET_CHART: &str = "\
SELECT 1
FROM charts
JOIN chart_groups ON chart_groups.group_id = charts.group_id
WHERE charts.chart_id = ?1 AND chart_groups.closed_order IS NULL";

/// Whether the chart already holds a drawing or a setting override for the scope.
const SELECT_TARGET_WORK: &str = "\
SELECT (
  EXISTS (
    SELECT 1 FROM chart_drawings
    WHERE chart_id = ?1 AND account_key = ?2 AND symbol = ?3
  )
  OR EXISTS (
    SELECT 1 FROM chart_setting_overrides
    WHERE chart_id = ?1 AND account_key = ?2 AND symbol = ?3
  )
)";

/// The chart of a closed group holding work for the scope whose group closed last, preferring
/// the chart its group showed and then the chart with the lowest position.
const SELECT_DONOR_CHART: &str = "\
SELECT charts.chart_id
FROM charts
JOIN chart_groups ON chart_groups.group_id = charts.group_id
WHERE chart_groups.closed_order IS NOT NULL
  AND (
    EXISTS (
      SELECT 1 FROM chart_drawings
      WHERE chart_drawings.chart_id = charts.chart_id
        AND chart_drawings.account_key = ?1
        AND chart_drawings.symbol = ?2
    )
    OR EXISTS (
      SELECT 1 FROM chart_setting_overrides
      WHERE chart_setting_overrides.chart_id = charts.chart_id
        AND chart_setting_overrides.account_key = ?1
        AND chart_setting_overrides.symbol = ?2
    )
  )
ORDER BY chart_groups.closed_order DESC,
         CASE WHEN charts.chart_id = chart_groups.active_chart_id THEN 0 ELSE 1 END,
         charts.position ASC
LIMIT 1";

/// Moving the drawings of one chart and scope leaves their points attached to their drawing id.
const MOVE_DRAWINGS: &str = "\
UPDATE chart_drawings SET chart_id = ?2
WHERE chart_id = ?1 AND account_key = ?3 AND symbol = ?4";

const MOVE_SETTING_OVERRIDES: &str = "\
UPDATE chart_setting_overrides SET chart_id = ?2
WHERE chart_id = ?1 AND account_key = ?3 AND symbol = ?4";

/// What taking over the work of a closed chart did, so a refusal never surfaces as a store
/// failure.
pub(super) enum TakeOverOutcome {
    Moved,
    NothingToMove,
    UnknownChart,
}

/// Moves every drawing and setting override one closed chart saved for `scope`'s account and
/// symbol to `scope`'s chart when that chart is open and holds none for the scope.
pub(super) fn take_over_closed_work(
    connection: &Connection,
    scope: &ChartScope,
) -> Outcome<TakeOverOutcome> {
    let (chart_id, account_key, symbol) = scope.params();
    if !chart_is_open(connection, chart_id)? {
        return Ok(TakeOverOutcome::UnknownChart);
    }
    if chart_has_work(connection, chart_id, account_key, symbol)? {
        return Ok(TakeOverOutcome::NothingToMove);
    }
    let Some(donor_chart_id) = donor_chart(connection, account_key, symbol)? else {
        return Ok(TakeOverOutcome::NothingToMove);
    };
    move_scope_work(connection, &donor_chart_id, chart_id, account_key, symbol)?;
    Ok(TakeOverOutcome::Moved)
}

fn chart_is_open(connection: &Connection, chart_id: &str) -> Outcome<bool> {
    let stored: Option<i64> = connection
        .query_row(SELECT_OPEN_TARGET_CHART, params![chart_id], |row| {
            row.get(0)
        })
        .optional()?;
    Ok(stored.is_some())
}

fn chart_has_work(
    connection: &Connection,
    chart_id: &str,
    account_key: &str,
    symbol: &str,
) -> Outcome<bool> {
    let stored: bool = connection.query_row(
        SELECT_TARGET_WORK,
        params![chart_id, account_key, symbol],
        |row| row.get(0),
    )?;
    Ok(stored)
}

fn donor_chart(
    connection: &Connection,
    account_key: &str,
    symbol: &str,
) -> Outcome<Option<String>> {
    let donor = connection
        .query_row(SELECT_DONOR_CHART, params![account_key, symbol], |row| {
            row.get(0)
        })
        .optional()?;
    Ok(donor)
}

fn move_scope_work(
    connection: &Connection,
    donor_chart_id: &str,
    target_chart_id: &str,
    account_key: &str,
    symbol: &str,
) -> Outcome<()> {
    connection.execute(
        MOVE_DRAWINGS,
        params![donor_chart_id, target_chart_id, account_key, symbol],
    )?;
    connection.execute(
        MOVE_SETTING_OVERRIDES,
        params![donor_chart_id, target_chart_id, account_key, symbol],
    )?;
    Ok(())
}
