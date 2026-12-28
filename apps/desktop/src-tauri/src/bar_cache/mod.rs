//! Bars the charts already drew, kept so a reopened chart paints at once instead of waiting for
//! the bridge to send them again. The cache is a disposable picture of what was drawn: a
//! missing, stale or unreadable cache only costs a reload, and it is never an input to an order.

mod block;
mod store;

use crate::chart_database::{run_blocking, ChartScope};
pub(crate) use block::fnv1a_checksum;
use block::CachedBar;
use std::path::PathBuf;
use std::sync::Arc;
use store::BarCacheStore;

pub(crate) const BAR_CACHE_FILE_NAME: &str = "bar-cache.sqlite3";

/// Shown by the frontend when cached bars cannot be read or written.
const UNAVAILABLE_MESSAGE: &str = "Saved bars are unavailable";

/// The store is absent when its file could not be opened, so every call skips caching until the
/// next start.
#[derive(Clone)]
pub(crate) struct BarCacheState(Option<Arc<BarCacheStore>>);

impl BarCacheState {
    /// Without a folder or an openable file the cache stays unavailable, and this warning is the
    /// only one: later calls skip caching without complaining again.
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

    /// A failed prune is logged and never returned, because the bars still served stay correct
    /// either way.
    pub(crate) fn keep_charts(&self, chart_ids: &[String]) {
        let Some(store) = &self.0 else {
            return;
        };
        if let Err(error) = store.keep_charts(chart_ids) {
            eprintln!("[bar cache] WARN keeping only the open charts' bars failed: {error}");
        }
    }

    /// An unreadable group list leaves every cached bar in place, because dropping them all
    /// would hide saved history from charts that are still open.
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

/// Saves the bars one chart already drew so its next open paints them before the bridge
/// answers.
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

/// The cache's store and its bars, forwarded for the profiling test that measures one save and one
/// load through a real file: the store stays private to the cache, so no product path reaches it.
#[cfg(test)]
pub(crate) mod profiled_cache {
    use std::path::Path;
    use std::time::{Duration, Instant};

    use super::block::CachedBar;
    use super::store::BarCacheStore;
    use crate::chart_database::ChartScope;

    /// The chart, account, symbol and interval the profiling test saves its candles for.
    const CHART_ID: &str = "perf-report-chart";
    const ACCOUNT_KEY: &str = "perf-report-account";
    const SYMBOL: &str = "US100.pro";
    const INTERVAL: &str = "M1";
    /// The instants the test's candles open at: one minute apart, from an epoch millisecond.
    const FIRST_CANDLE_MS: i64 = 1_700_000_000_000;
    const CANDLE_INTERVAL_MS: i64 = 60_000;
    /// The prices and volumes every candle quotes.
    const OPEN: &str = "15000.0";
    const HIGH: &str = "15040.0";
    const LOW: &str = "14960.0";
    const CLOSE: &str = "15020.0";
    const TICK_VOLUME: u64 = 1_000;
    const SPREAD: u32 = 20;
    const REAL_VOLUME: u64 = 250;

    /// Saves `bar_count` candles into the cache file at `path` and loads them back, reporting how
    /// long each half took and how many bars came back.
    pub(crate) fn save_and_load(
        path: &Path,
        bar_count: usize,
    ) -> Result<(Duration, Duration, usize), String> {
        let store = BarCacheStore::open(path).map_err(|error| error.to_string())?;
        let scope = ChartScope::new(
            CHART_ID.to_owned(),
            ACCOUNT_KEY.to_owned(),
            SYMBOL.to_owned(),
        )?;
        let bars = cached_bars(bar_count);
        let save_started = Instant::now();
        store
            .save(&scope, INTERVAL, &bars)
            .map_err(|error| error.to_string())?;
        let save_elapsed = save_started.elapsed();
        let load_started = Instant::now();
        let loaded = store
            .load(&scope, INTERVAL)
            .map_err(|error| error.to_string())?;
        let load_elapsed = load_started.elapsed();
        Ok((
            save_elapsed,
            load_elapsed,
            loaded.map_or(0, |bars| bars.len()),
        ))
    }

    /// The bytes one candle takes in memory, for the profiling test's report.
    pub(crate) fn cached_bar_bytes() -> usize {
        std::mem::size_of::<CachedBar>()
    }

    /// `count` candles, oldest first, all quoting the same span.
    fn cached_bars(count: usize) -> Vec<CachedBar> {
        (0..count)
            .map(|index| CachedBar {
                time_ms: FIRST_CANDLE_MS + i64::try_from(index).unwrap_or(0) * CANDLE_INTERVAL_MS,
                open: OPEN.to_owned(),
                high: HIGH.to_owned(),
                low: LOW.to_owned(),
                close: CLOSE.to_owned(),
                tick_volume: TICK_VOLUME,
                spread: SPREAD,
                real_volume: REAL_VOLUME,
            })
            .collect()
    }
}
