//! The drawings and settings of one closed chart for one account and symbol. The chart that
//! opens the same account and symbol without any takes them over from the most recently closed
//! chart still holding some, so a closed chart can restore what it saved later.

use super::{error::ChartGroupError, sqlite_group_store::query_answers_a_row};
use crate::chart_database::ChartScope;
use sqlite_store::{
    rusqlite::{params, Connection, OptionalExtension},
    Outcome,
};

/// Only a chart of an open group may take work over.
const SELECT_OPEN_TARGET_CHART: &str = "\
SELECT 1
FROM charts
JOIN chart_groups ON chart_groups.group_id = charts.group_id
WHERE charts.chart_id = ?1 AND chart_groups.closed_order IS NULL";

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

/// The group closed last first, then the chart it showed, then the lowest position.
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

/// Moving a drawing leaves its points attached to the drawing id.
const MOVE_DRAWINGS: &str = "\
UPDATE chart_drawings SET chart_id = ?2
WHERE chart_id = ?1 AND account_key = ?3 AND symbol = ?4";

const MOVE_SETTING_OVERRIDES: &str = "\
UPDATE chart_setting_overrides SET chart_id = ?2
WHERE chart_id = ?1 AND account_key = ?3 AND symbol = ?4";

pub(super) fn take_over_closed_work(
    connection: &Connection,
    scope: &ChartScope,
) -> Outcome<Result<bool, ChartGroupError>> {
    let (chart_id, account_key, symbol) = scope.params();
    if !query_answers_a_row(connection, SELECT_OPEN_TARGET_CHART, params![chart_id])? {
        return Ok(Err(ChartGroupError::UnknownChart));
    }
    if chart_has_work(connection, chart_id, account_key, symbol)? {
        return Ok(Ok(false));
    }
    let Some(donor_chart_id) = donor_chart(connection, account_key, symbol)? else {
        return Ok(Ok(false));
    };
    connection.execute(
        MOVE_DRAWINGS,
        params![donor_chart_id, chart_id, account_key, symbol],
    )?;
    connection.execute(
        MOVE_SETTING_OVERRIDES,
        params![donor_chart_id, chart_id, account_key, symbol],
    )?;
    Ok(Ok(true))
}

fn chart_has_work(
    connection: &Connection,
    chart_id: &str,
    account_key: &str,
    symbol: &str,
) -> Outcome<bool> {
    Ok(connection.query_row(
        SELECT_TARGET_WORK,
        params![chart_id, account_key, symbol],
        |row| row.get(0),
    )?)
}

fn donor_chart(
    connection: &Connection,
    account_key: &str,
    symbol: &str,
) -> Outcome<Option<String>> {
    Ok(connection
        .query_row(SELECT_DONOR_CHART, params![account_key, symbol], |row| {
            row.get(0)
        })
        .optional()?)
}
