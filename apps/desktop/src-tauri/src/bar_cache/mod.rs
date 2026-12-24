//! Bars the charts already drew, kept so a reopened chart paints at once instead of waiting for
//! the bridge to send them again. The cache is a disposable picture of what was drawn: a
//! missing, stale or unreadable cache only costs a reload, and it is never an input to an order.

mod block;
mod store;

use crate::chart_database::{run_blocking, ChartScope};
#[cfg(test)]
pub(crate) use block::fnv1a_checksum;
use block::CachedBar;
use std::path::PathBuf;
use std::sync::Arc;
use store::BarCacheStore;

/// The file the cached bars live in, inside the app data folder.
pub(crate) const BAR_CACHE_FILE_NAME: &str = "bar-cache.sqlite3";

/// The sentence the frontend shows when cached bars cannot be read or written.
const UNAVAILABLE_MESSAGE: &str = "Saved bars are unavailable";

/// The cache the bar commands work through. The store is absent when its file could not be
/// opened, so every call skips caching until the next start.
#[derive(Clone)]
pub(crate) struct BarCacheState(Option<Arc<BarCacheStore>>);

impl BarCacheState {
    /// Opens the cache under `app_data`. Without a folder or an openable file the cache stays
    /// unavailable, and this warning is the only one: later calls skip caching without
    /// complaining again.
    pub(crate) fn open(app_data: Option<PathBuf>) -> Self {
        let Some(directory) = app_data else {
            eprintln!("[bar cache] WARN no app data folder, so saved bars will not be kept");
            return Self(None);
        };
        match BarCacheStore::open(&directory.join(BAR_CACHE_FILE_NAME)) {
            Ok(store) => Self(Some(Arc::new(store))),
            Err(error) => {
                eprintln!("[bar cache] WARN saved bars will not be kept: {error}");
                Self(None)
            }
        }
    }

    /// Keeps the cached bars of `chart_ids` and drops the rest. A failed prune is logged and
    /// never returned, because the bars still served stay correct either way.
    pub(crate) fn keep_charts(&self, chart_ids: &[String]) {
        let Some(store) = &self.0 else {
            return;
        };
        if let Err(error) = store.keep_charts(chart_ids) {
            eprintln!("[bar cache] WARN keeping only the open charts' bars failed: {error}");
        }
    }

    /// Keeps the cached bars of the open charts once their ids were read. An unreadable group
    /// list leaves every cached bar in place, because dropping them all would hide saved history
    /// from charts that are still open.
    pub(crate) fn keep_open_charts(&self, open_chart_ids: Result<Vec<String>, String>) {
        if self.0.is_none() {
            return;
        }
        match open_chart_ids {
            Ok(chart_ids) => self.keep_charts(&chart_ids),
            Err(reason) => eprintln!("[bar cache] WARN cached bars were not pruned: {reason}"),
        }
    }

    /// A store handle a blocking thread can own, so a command borrows nothing across it.
    fn store(&self) -> Option<Arc<BarCacheStore>> {
        self.0.clone()
    }
}

/// Saves the bars one chart already drew for one account, symbol and interval, so its next
/// open paints them before the bridge answers.
#[tauri::command]
pub(crate) async fn save_cached_bars(
    state: tauri::State<'_, BarCacheState>,
    chart_id: String,
    account_key: String,
    symbol: String,
    interval: String,
    bars: Vec<CachedBar>,
) -> Result<(), String> {
    let store = state.store().ok_or(UNAVAILABLE_MESSAGE)?;
    let scope = ChartScope::new(chart_id, account_key, symbol)?;
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.save(&scope, &interval, &bars)
    })
    .await
}

/// Answers with the bars saved for one chart, account, symbol and interval, when the cache
/// holds any.
#[tauri::command]
pub(crate) async fn load_cached_bars(
    state: tauri::State<'_, BarCacheState>,
    chart_id: String,
    account_key: String,
    symbol: String,
    interval: String,
) -> Result<Option<Vec<CachedBar>>, String> {
    let store = state.store().ok_or(UNAVAILABLE_MESSAGE)?;
    let scope = ChartScope::new(chart_id, account_key, symbol)?;
    run_blocking(UNAVAILABLE_MESSAGE, move || store.load(&scope, &interval)).await
}
