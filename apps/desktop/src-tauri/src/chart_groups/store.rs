//! Where the chart groups and their charts live. The frontend only knows the [`ChartGroupStore`]
//! trait, so a build can keep the same commands and store groups another way.
//!
//! Every implementation validates on the way in and out: a group this build cannot read is an
//! error rather than an invented layout, so the groups the user saved are never replaced by
//! defaults.

use super::error::ChartGroupError;
use crate::chart_database::ChartScope;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlite_store::StoreError;
use std::collections::BTreeMap;

/// The switches a group syncs its charts on: a symbol or interval change in one chart reaches
/// every chart, the crosshair lines up, a click scrolls the others to that moment and scrolling
/// or zooming shares the visible dates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartSync {
    pub(crate) symbol: bool,
    pub(crate) interval: bool,
    pub(crate) crosshair: bool,
    pub(crate) time: bool,
    pub(crate) date_range: bool,
}

/// The symbol and timeframe one chart last showed one account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ChartSelection {
    pub(crate) symbol: String,
    pub(crate) timeframe: String,
}

/// One chart of a group: its template and the selection of every account it showed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GroupChart {
    pub(crate) chart_id: String,
    pub(crate) template_id: String,
    /// Keyed by the account the frontend scopes with.
    pub(crate) selections: BTreeMap<String, ChartSelection>,
}

/// One tab: its layout, the switches it syncs on, the chart it shows and every chart it holds.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartGroup {
    pub(crate) group_id: String,
    pub(crate) name: Option<String>,
    pub(crate) layout_id: String,
    /// The sizes of the layout's charts, or none while they share the space evenly.
    pub(crate) layout_sizes: Option<Value>,
    pub(crate) sync: ChartSync,
    /// Always one of the group's charts.
    pub(crate) active_chart_id: String,
    pub(crate) is_active: bool,
    pub(crate) charts: Vec<GroupChart>,
}

/// The fields of one open group that saving replaces.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ChartGroupUpdate {
    pub(crate) group_id: String,
    pub(crate) name: Option<String>,
    pub(crate) layout_id: String,
    pub(crate) layout_sizes: Option<Value>,
    pub(crate) sync: ChartSync,
    pub(crate) active_chart_id: String,
}

/// The chart groups the app has saved.
pub(crate) trait ChartGroupStore: Send + Sync {
    /// Every open group holding at least one chart, in position order, with its charts in
    /// position order; a database without one gets a group and a chart seeded, because the app
    /// always draws a chart.
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError>;
    /// Appends one open group after every other position with one chart on the default template
    /// and makes it the only active one; answers with it as [`ChartGroupStore::load_groups`]
    /// lists it.
    fn create_group(&self) -> Result<ChartGroup, ChartGroupError>;
    /// Makes one listed open group the only active one; an unknown, closed or empty group is
    /// refused and nothing changes.
    fn activate_group(&self, group_id: &str) -> Result<(), ChartGroupError>;
    /// Saves the order `group_ids` gives every listed open group, each once, in the order the
    /// tabs take; any other list is refused and the order stays as it was.
    fn reorder_groups(&self, group_ids: &[String]) -> Result<(), ChartGroupError>;
    /// Closes one listed open group the window does not show, keeping every row its charts
    /// saved; the shown group, unknown groups and closed groups are refused.
    fn close_group(&self, group_id: &str) -> Result<(), ChartGroupError>;
    /// Moves one chart out of an open group into a closed archive row, keeping every row it saved
    /// so `take_over_closed_work` can still find it; the group's last chart, unknown groups and
    /// charts outside `group_id` are refused.
    fn close_chart(&self, group_id: &str, chart_id: &str) -> Result<(), ChartGroupError>;
    /// Replaces the layout, name, sizes, switches and active chart of an open group; a group
    /// that is unknown, closed or given another group's chart is refused and keeps its row.
    fn save_group(&self, update: &ChartGroupUpdate) -> Result<(), ChartGroupError>;
    /// Appends a chart on the default template to one open group and answers with it; an
    /// unknown, closed or full group is refused.
    fn create_chart(&self, group_id: &str) -> Result<GroupChart, ChartGroupError>;
    /// Saves the symbol and timeframe one chart shows one account; a chart the database no
    /// longer holds is refused.
    fn save_selection(&self, scope: &ChartScope, timeframe: &str) -> Result<(), ChartGroupError>;
    /// Moves every drawing and setting override one closed chart saved for the scope's account
    /// and symbol to the scope's open chart that holds none for it, answering whether anything
    /// moved; a chart the database no longer holds, or one whose group is closed, is refused.
    fn take_over_closed_work(&self, scope: &ChartScope) -> Result<bool, ChartGroupError>;
}

/// The store of a machine whose chart database could not be opened: every call fails with the
/// reason opening found, so no group is invented and nothing is lost.
pub(super) struct UnavailableChartGroupStore {
    failure: StoreError,
}

impl UnavailableChartGroupStore {
    pub(super) fn for_failure(failure: StoreError) -> Self {
        Self { failure }
    }

    fn write_failure(&self) -> ChartGroupError {
        ChartGroupError::while_writing(self.failure.clone())
    }
}

impl ChartGroupStore for UnavailableChartGroupStore {
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError> {
        Err(ChartGroupError::while_reading(self.failure.clone()))
    }

    fn create_group(&self) -> Result<ChartGroup, ChartGroupError> {
        Err(self.write_failure())
    }

    fn activate_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn reorder_groups(&self, _group_ids: &[String]) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn close_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn close_chart(&self, _group_id: &str, _chart_id: &str) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn save_group(&self, _update: &ChartGroupUpdate) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn create_chart(&self, _group_id: &str) -> Result<GroupChart, ChartGroupError> {
        Err(self.write_failure())
    }

    fn save_selection(&self, _scope: &ChartScope, _timeframe: &str) -> Result<(), ChartGroupError> {
        Err(self.write_failure())
    }

    fn take_over_closed_work(&self, _scope: &ChartScope) -> Result<bool, ChartGroupError> {
        Err(self.write_failure())
    }
}
