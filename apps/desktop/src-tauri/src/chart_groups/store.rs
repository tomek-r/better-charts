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

/// The switches a group syncs its charts on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartSync {
    /// Whether a symbol change in one chart applies to every chart of the group.
    pub(crate) symbol: bool,
    /// Whether a timeframe change in one chart applies to every chart of the group.
    pub(crate) interval: bool,
    /// Whether the other charts show the crosshair at the same time.
    pub(crate) crosshair: bool,
    /// Whether a click scrolls the other charts to that moment.
    pub(crate) time: bool,
    /// Whether scrolling or zooming one chart gives the others the same visible dates.
    pub(crate) date_range: bool,
}

/// The symbol and timeframe one chart last showed one account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct ChartSelection {
    /// The symbol the chart showed.
    pub(crate) symbol: String,
    /// The timeframe the chart showed.
    pub(crate) timeframe: String,
}

/// One chart of a group: its template and the selection of every account it showed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GroupChart {
    /// The chart's own identity, the same id its drawings and settings are saved under.
    pub(crate) chart_id: String,
    /// The settings template the chart starts from.
    pub(crate) template_id: String,
    /// Each account's symbol and timeframe, keyed by the account the frontend scopes with.
    pub(crate) selections: BTreeMap<String, ChartSelection>,
}

/// One tab: its layout, the switches it syncs on, the chart it shows and every chart it holds.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartGroup {
    /// The group's own identity, shared by every chart in the tab.
    pub(crate) group_id: String,
    /// The tab's name, or none for the symbol of the chart it shows.
    pub(crate) name: Option<String>,
    /// The layout the frontend draws the group with.
    pub(crate) layout_id: String,
    /// The sizes of the layout's charts, or none while they share the space evenly.
    pub(crate) layout_sizes: Option<Value>,
    /// The switches the group syncs its charts on.
    pub(crate) sync: ChartSync,
    /// The chart the group shows; always one of the group's charts.
    pub(crate) active_chart_id: String,
    /// Whether the window shows this group's tab.
    pub(crate) is_active: bool,
    /// Every chart of the group, in position order.
    pub(crate) charts: Vec<GroupChart>,
}

/// The fields of one open group that saving replaces.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ChartGroupUpdate {
    /// The open group the update belongs to.
    pub(crate) group_id: String,
    /// The tab's name, or none for the symbol of the chart it shows.
    pub(crate) name: Option<String>,
    /// The layout the frontend draws the group with.
    pub(crate) layout_id: String,
    /// The sizes of the layout's charts, or none while they share the space evenly.
    pub(crate) layout_sizes: Option<Value>,
    /// The switches the group syncs its charts on.
    pub(crate) sync: ChartSync,
    /// The chart of this group the tab shows.
    pub(crate) active_chart_id: String,
}

/// The chart groups the app has saved.
pub(crate) trait ChartGroupStore: Send + Sync {
    /// Every open group that holds at least one chart, in position order, with its charts in
    /// position order. A database without such a group — no open group, or every open group
    /// empty, because an open group holding no chart has nothing to draw and no active chart —
    /// gets one group and one chart seeded for it, because the app always draws a chart.
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError>;
    /// Appends a new open group after every other position with one chart on the default
    /// template, the default layout and the default sync switches, and makes it the only active
    /// group; answers with it as [`ChartGroupStore::load_groups`] lists it.
    fn create_group(&self) -> Result<ChartGroup, ChartGroupError>;
    /// Makes one open group holding a chart the only active one; a group that is unknown, closed
    /// or holding no chart is refused and nothing changes.
    fn activate_group(&self, group_id: &str) -> Result<(), ChartGroupError>;
    /// Saves the order `group_ids` gives every listed open group, each once, in the order the
    /// tabs take; any other list is refused and the order stays as it was.
    fn reorder_groups(&self, group_ids: &[String]) -> Result<(), ChartGroupError>;
    /// Closes one open group holding a chart that the window does not show, keeping every row its
    /// charts saved; the active group is refused, unknown and closed groups too.
    fn close_group(&self, group_id: &str) -> Result<(), ChartGroupError>;
    /// Replaces the layout, name, sizes, switches and active chart of one open group; a group
    /// that is unknown, closed or given another group's chart is refused and keeps its row.
    fn save_group(&self, update: &ChartGroupUpdate) -> Result<(), ChartGroupError>;
    /// Appends a chart on the default template to one open group and answers with it; a group
    /// that is unknown, closed or full is refused.
    fn create_chart(&self, group_id: &str) -> Result<GroupChart, ChartGroupError>;
    /// Saves the symbol and timeframe one chart shows one account; a chart the database no
    /// longer holds is refused.
    fn save_selection(&self, scope: &ChartScope, timeframe: &str) -> Result<(), ChartGroupError>;
    /// Moves every drawing and setting override one closed chart saved for `scope`'s account
    /// and symbol to `scope`'s chart when that chart is open and holds none for the scope,
    /// answering whether anything moved. A chart the database no longer holds, or one whose own
    /// group is closed, is refused with [`ChartGroupError::UnknownChart`].
    fn take_over_closed_work(&self, scope: &ChartScope) -> Result<bool, ChartGroupError>;
}

/// The store of a machine whose chart database could not be opened: every call fails with the
/// reason opening found, so no group is invented and nothing is lost.
pub(super) struct UnavailableChartGroupStore {
    failure: StoreError,
}

impl UnavailableChartGroupStore {
    /// The store of a database that could not be opened, for the reason `failure` names.
    pub(super) fn for_failure(failure: StoreError) -> Self {
        Self { failure }
    }
}

impl ChartGroupStore for UnavailableChartGroupStore {
    fn load_groups(&self) -> Result<Vec<ChartGroup>, ChartGroupError> {
        Err(ChartGroupError::while_reading(self.failure.clone()))
    }

    fn create_group(&self) -> Result<ChartGroup, ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn activate_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn reorder_groups(&self, _group_ids: &[String]) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn close_group(&self, _group_id: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn save_group(&self, _update: &ChartGroupUpdate) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn create_chart(&self, _group_id: &str) -> Result<GroupChart, ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn save_selection(&self, _scope: &ChartScope, _timeframe: &str) -> Result<(), ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }

    fn take_over_closed_work(&self, _scope: &ChartScope) -> Result<bool, ChartGroupError> {
        Err(ChartGroupError::while_writing(self.failure.clone()))
    }
}
