//! The tabs the user saved and the charts each one lays out, kept by the Rust side in the app
//! database behind a [`ChartGroupStore`]. A group is one tab with its layout, sizes, sync
//! switches and active chart; every chart remembers the symbol and timeframe it showed each
//! account. The frontend owns the layouts and what their sizes mean, so this side stores them
//! and only checks their form.

mod closed_work;
mod error;
mod group_tabs;
mod sqlite_group_store;
mod store;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_closed_work;
#[cfg(test)]
mod tests_tabs;

use crate::bar_cache::BarCacheState;
use crate::chart_database::{run_blocking, ChartScope};
use error::ChartGroupError;
use serde_json::Value;
use sqlite_group_store::SqliteGroupStore;
use sqlite_store::{SqliteDatabase, StoreError};
use std::sync::Arc;
use store::{
    ChartGroup, ChartGroupStore, ChartGroupUpdate, ChartSync, GroupChart,
    UnavailableChartGroupStore,
};

/// The sentence the frontend shows when a store call never finished.
const UNAVAILABLE_MESSAGE: &str = "Saved chart groups are unavailable";

/// The failure of a legible group list that holds no group at all. The store seeds a group when
/// the user has none, so only a list this side cannot read reaches it.
const NO_SAVED_CHART_MESSAGE: &str = "No chart is saved in the layout";

/// The store the chart group commands work through.
pub(crate) struct ChartGroupState(Arc<dyn ChartGroupStore>);

impl ChartGroupState {
    /// The store over the chart database `opened`, or — when that database could not be opened —
    /// a store whose every call fails with the reason, because inventing a group would hide that
    /// the groups the user saved cannot be read.
    pub(crate) fn from_database(opened: Result<Arc<SqliteDatabase>, StoreError>) -> Self {
        match opened {
            Ok(database) => Self(Arc::new(SqliteGroupStore::from_database(database))),
            Err(error) => Self(Arc::new(UnavailableChartGroupStore::for_failure(error))),
        }
    }

    /// The id of the chart the bridge opens first: the active chart of the active group, under
    /// the same id its drawings and settings are saved under. A store that cannot read the groups
    /// answers with its message; a list holding no group answers with
    /// [`NO_SAVED_CHART_MESSAGE`] instead of panicking.
    pub(crate) fn first_chart_id(&self) -> Result<String, String> {
        let groups = self.0.load_groups().map_err(|error| error.to_string())?;
        let active_group = groups
            .iter()
            .find(|group| group.is_active)
            .ok_or_else(|| NO_SAVED_CHART_MESSAGE.to_string())?;
        Ok(active_group.active_chart_id.clone())
    }

    /// The id of every chart the open groups hold: the charts whose cached bars stay worth
    /// keeping.
    pub(crate) fn open_chart_ids(&self) -> Result<Vec<String>, String> {
        chart_ids_of(self.0.as_ref())
    }

    /// A handle the blocking thread can own, so the command borrows nothing across it.
    fn store(&self) -> Arc<dyn ChartGroupStore> {
        Arc::clone(&self.0)
    }
}

/// The id of every chart in every open group, in order.
fn chart_ids_of(store: &dyn ChartGroupStore) -> Result<Vec<String>, String> {
    let groups = store.load_groups().map_err(|error| error.to_string())?;
    Ok(groups
        .into_iter()
        .flat_map(|group| group.charts)
        .map(|chart| chart.chart_id)
        .collect())
}

/// Every open group in order with its charts in order. A database without an open group answers
/// with one group and one chart, created by the store, so the app always has a chart to draw.
#[tauri::command]
pub(crate) async fn load_chart_groups(
    state: tauri::State<'_, ChartGroupState>,
) -> Result<Vec<ChartGroup>, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.load_groups()).await
}

/// Replaces the layout, name, sizes, sync switches and active chart of one open group.
#[tauri::command]
pub(crate) async fn save_chart_group(
    state: tauri::State<'_, ChartGroupState>,
    group_id: String,
    name: Option<String>,
    layout_id: String,
    layout_sizes: Option<Value>,
    sync: ChartSync,
    active_chart_id: String,
) -> Result<(), String> {
    let store = state.store();
    let update = ChartGroupUpdate {
        group_id,
        name,
        layout_id,
        layout_sizes,
        sync,
        active_chart_id,
    };
    run_blocking(UNAVAILABLE_MESSAGE, move || store.save_group(&update)).await
}

/// Appends a new tab after every other one, with one chart on the default template, and makes
/// it the tab the window shows.
#[tauri::command]
pub(crate) async fn create_chart_group(
    state: tauri::State<'_, ChartGroupState>,
) -> Result<ChartGroup, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.create_group()).await
}

/// Makes one listed tab the one the window shows.
#[tauri::command]
pub(crate) async fn activate_chart_group(
    state: tauri::State<'_, ChartGroupState>,
    group_id: String,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.activate_group(&group_id)).await
}

/// Saves the order the tabs are listed in.
#[tauri::command]
pub(crate) async fn reorder_chart_groups(
    state: tauri::State<'_, ChartGroupState>,
    group_ids: Vec<String>,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.reorder_groups(&group_ids)
    })
    .await
}

/// Closes one tab the window is not showing, keeping everything its charts saved. The cached
/// bars no open tab still holds are dropped on the blocking thread, and a cache that cannot
/// prune never fails the close.
#[tauri::command]
pub(crate) async fn close_chart_group(
    state: tauri::State<'_, ChartGroupState>,
    bar_cache: tauri::State<'_, BarCacheState>,
    group_id: String,
) -> Result<(), String> {
    let store = state.store();
    let cache = bar_cache.inner().clone();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.close_group(&group_id)?;
        cache.keep_open_charts(chart_ids_of(store.as_ref()));
        Ok::<(), ChartGroupError>(())
    })
    .await
}

/// Appends a chart on the default template to one open group and answers with it.
#[tauri::command]
pub(crate) async fn create_chart(
    state: tauri::State<'_, ChartGroupState>,
    group_id: String,
) -> Result<GroupChart, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.create_chart(&group_id)).await
}

/// Saves the symbol and timeframe one chart shows one account.
#[tauri::command]
pub(crate) async fn save_chart_selection(
    state: tauri::State<'_, ChartGroupState>,
    chart_id: String,
    account_key: String,
    symbol: String,
    timeframe: String,
) -> Result<(), String> {
    let store = state.store();
    let scope = ChartScope::new(chart_id, account_key, symbol)?;
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.save_selection(&scope, &timeframe)
    })
    .await
}

/// Moves the drawings and settings one closed chart saved for one account and symbol to
/// `chart_id` when it holds none for them, and answers whether anything moved.
#[tauri::command]
pub(crate) async fn take_over_closed_chart_work(
    state: tauri::State<'_, ChartGroupState>,
    chart_id: String,
    account_key: String,
    symbol: String,
) -> Result<bool, String> {
    let store = state.store();
    let scope = ChartScope::new(chart_id, account_key, symbol)?;
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.take_over_closed_work(&scope)
    })
    .await
}
