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

const UNAVAILABLE_MESSAGE: &str = "Saved chart groups are unavailable";

/// The store seeds a group when the user has none, so only a list this side cannot read reaches
/// this refusal.
const NO_SAVED_CHART_MESSAGE: &str = "No chart is saved in the layout";

pub(crate) struct ChartGroupState(Arc<dyn ChartGroupStore>);

impl ChartGroupState {
    /// A store over the chart database `opened`, or — when that database could not be opened —
    /// a store whose every call fails with that reason, because inventing a group would hide
    /// that the groups the user saved cannot be read.
    pub(crate) fn from_database(opened: Result<Arc<SqliteDatabase>, StoreError>) -> Self {
        match opened {
            Ok(database) => Self(Arc::new(SqliteGroupStore::from_database(database))),
            Err(error) => Self(Arc::new(UnavailableChartGroupStore::for_failure(error))),
        }
    }

    /// The active chart of the group the window shows, under the id its drawings and settings
    /// are saved under. A list holding no group answers with [`NO_SAVED_CHART_MESSAGE`] instead
    /// of panicking.
    pub(crate) fn first_chart_id(&self) -> Result<String, String> {
        let groups = self.0.load_groups().map_err(|error| error.to_string())?;
        let active_group = groups
            .iter()
            .find(|group| group.is_active)
            .ok_or_else(|| NO_SAVED_CHART_MESSAGE.to_string())?;
        Ok(active_group.active_chart_id.clone())
    }

    /// The charts whose cached bars stay worth keeping.
    pub(crate) fn open_chart_ids(&self) -> Result<Vec<String>, String> {
        chart_ids_of(self.0.as_ref())
    }

    /// A handle the blocking thread can own, so the command borrows nothing across it.
    fn store(&self) -> Arc<dyn ChartGroupStore> {
        Arc::clone(&self.0)
    }
}

fn chart_ids_of(store: &dyn ChartGroupStore) -> Result<Vec<String>, String> {
    let groups = store.load_groups().map_err(|error| error.to_string())?;
    Ok(groups
        .into_iter()
        .flat_map(|group| group.charts)
        .map(|chart| chart.chart_id)
        .collect())
}

/// A database without a listed group answers with a group and a chart the store seeds, so the
/// app always has a chart to draw.
#[tauri::command]
pub(crate) async fn load_chart_groups(
    state: tauri::State<'_, ChartGroupState>,
) -> Result<Vec<ChartGroup>, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.load_groups()).await
}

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

/// Appends a new tab after every other one and makes it the tab the window shows.
#[tauri::command]
pub(crate) async fn create_chart_group(
    state: tauri::State<'_, ChartGroupState>,
) -> Result<ChartGroup, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.create_group()).await
}

#[tauri::command]
pub(crate) async fn activate_chart_group(
    state: tauri::State<'_, ChartGroupState>,
    group_id: String,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.activate_group(&group_id)).await
}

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

/// The cached bars no open tab still holds are dropped on the blocking thread, and a cache that
/// cannot prune never fails the close.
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

#[tauri::command]
pub(crate) async fn close_chart(
    state: tauri::State<'_, ChartGroupState>,
    bar_cache: tauri::State<'_, BarCacheState>,
    group_id: String,
    chart_id: String,
) -> Result<(), String> {
    let store = state.store();
    let cache = bar_cache.inner().clone();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.close_chart(&group_id, &chart_id)?;
        cache.keep_open_charts(chart_ids_of(store.as_ref()));
        Ok::<(), ChartGroupError>(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn create_chart(
    state: tauri::State<'_, ChartGroupState>,
    group_id: String,
) -> Result<GroupChart, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.create_chart(&group_id)).await
}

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

/// Moves the drawings and settings one closed chart saved for the account and symbol to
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
