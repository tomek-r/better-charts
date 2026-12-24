//! Raw ticks of ended broker days, kept as binary blocks so the terminal is asked once.
//! Disposable: never an input to an order.

mod block;
mod store;

use crate::chart_database::run_blocking;
use std::path::PathBuf;
use std::sync::Arc;
use store::TickStore;
use trading_core::protocol::{TickHistoryRequest, TickHistorySnapshot};

/// The file the stored ticks live in, inside the app data folder.
pub(crate) const TICK_STORE_FILE_NAME: &str = "tick-store.sqlite3";

/// The sentence a failed store call reports when its blocking thread fails.
const UNAVAILABLE_MESSAGE: &str = "Stored ticks are unavailable";

/// The store the bridge reads ended-day ticks through. The store is absent when
/// its file could not be opened, so every read asks MT5 as before.
#[derive(Clone, Default)]
pub(crate) struct TickStoreState(Option<Arc<TickStore>>);

impl TickStoreState {
    /// Opens the store under `app_data`. Without a folder or an openable file the
    /// store stays unavailable, and this warning is the only one: later calls skip
    /// it without complaining again.
    pub(crate) fn open(app_data: Option<PathBuf>) -> Self {
        let Some(directory) = app_data else {
            eprintln!("[tick store] WARN no app data folder, so raw ticks will not be kept");
            return Self(None);
        };
        match TickStore::open(&directory.join(TICK_STORE_FILE_NAME)) {
            Ok(store) => Self(Some(Arc::new(store))),
            Err(error) => {
                eprintln!("[tick store] WARN raw ticks will not be kept: {error}");
                Self(None)
            }
        }
    }

    /// Answers `request` for `account_key` from disk. A failed lookup is logged
    /// and never returned, so the read goes to MT5 as before.
    pub(crate) async fn answer(
        &self,
        account_key: String,
        request: TickHistoryRequest,
    ) -> Option<TickHistorySnapshot> {
        let store = self.0.clone()?;
        match run_blocking(UNAVAILABLE_MESSAGE, move || {
            store.answer(&account_key, &request)
        })
        .await
        {
            Ok(snapshot) => snapshot,
            Err(error) => {
                eprintln!("[tick store] WARN reading stored ticks failed: {error}");
                None
            }
        }
    }

    /// Keeps the ticks of `page` for `account_key`, or logs the failure and keeps
    /// going.
    pub(crate) async fn save(
        &self,
        account_key: String,
        page: TickHistorySnapshot,
        settled_before_ms: i64,
    ) {
        let Some(store) = self.0.clone() else {
            return;
        };
        if let Err(error) = run_blocking(UNAVAILABLE_MESSAGE, move || {
            store.save(&account_key, &page, settled_before_ms)
        })
        .await
        {
            eprintln!("[tick store] WARN saving ticks failed: {error}");
        }
    }

    /// Answers how many bytes the stored ticks hold, or that the store is unavailable.
    pub(crate) async fn stored_bytes(&self) -> Result<u64, String> {
        let Some(store) = self.0.clone() else {
            return Err(UNAVAILABLE_MESSAGE.to_string());
        };
        run_blocking(UNAVAILABLE_MESSAGE, move || store.stored_bytes()).await
    }

    /// Deletes the stored ticks and reclaims their disk space, or reports that the
    /// store is unavailable.
    pub(crate) async fn clear(&self) -> Result<(), String> {
        let Some(store) = self.0.clone() else {
            return Err(UNAVAILABLE_MESSAGE.to_string());
        };
        run_blocking(UNAVAILABLE_MESSAGE, move || store.clear()).await
    }
}

/// Answers how many bytes the stored ticks hold, or that the store is unavailable.
#[tauri::command]
pub(crate) async fn get_tick_store_size(
    state: tauri::State<'_, TickStoreState>,
) -> Result<u64, String> {
    state.stored_bytes().await
}

/// Deletes the stored ticks and gives their disk space back.
#[tauri::command]
pub(crate) async fn clear_tick_store(
    state: tauri::State<'_, TickStoreState>,
) -> Result<(), String> {
    state.clear().await
}
