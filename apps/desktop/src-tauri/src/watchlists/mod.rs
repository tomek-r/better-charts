//! The watchlists of the trading accounts: named lists of symbols and section headings, each
//! owned by one account and stored in the app database, behind a [`WatchlistState`].

mod error;
mod sql;
mod store;
mod validate;

#[cfg(test)]
mod tests;

use crate::chart_database::run_blocking;
use sqlite_store::{SqliteDatabase, StoreError};
use std::sync::Arc;
use store::{Watchlist, WatchlistEntry, WatchlistStore};

const UNAVAILABLE_MESSAGE: &str = "Saved watchlists are unavailable";

pub(crate) struct WatchlistState(Arc<WatchlistStore>);

impl WatchlistState {
    /// A store over the chart database `opened`; a database that could not be opened keeps that
    /// failure, so an account never gets the lists of another shown as empty ones.
    pub(crate) fn from_database(opened: Result<Arc<SqliteDatabase>, StoreError>) -> Self {
        Self(Arc::new(WatchlistStore::from_database(opened)))
    }

    /// A handle the blocking thread can own, so the command borrows nothing across it.
    fn store(&self) -> Arc<WatchlistStore> {
        Arc::clone(&self.0)
    }
}

/// The lists of `account_key`, seeding the one empty list every account starts with.
#[tauri::command]
pub(crate) async fn load_watchlists(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
) -> Result<Vec<Watchlist>, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || store.load(&account_key)).await
}

/// Appends a list holding `entries` after every other list of the account and shows it.
#[tauri::command]
pub(crate) async fn create_watchlist(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
    name: String,
    entries: Vec<WatchlistEntry>,
) -> Result<Watchlist, String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.create(&account_key, &name, &entries)
    })
    .await
}

#[tauri::command]
pub(crate) async fn rename_watchlist(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
    watchlist_id: String,
    name: String,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.rename(&account_key, &watchlist_id, &name)
    })
    .await
}

/// Shows one list of the account and no other, so the window has one list at a time.
#[tauri::command]
pub(crate) async fn activate_watchlist(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
    watchlist_id: String,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.activate(&account_key, &watchlist_id)
    })
    .await
}

/// Deletes one list of the account; its last list stays.
#[tauri::command]
pub(crate) async fn delete_watchlist(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
    watchlist_id: String,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.delete(&account_key, &watchlist_id)
    })
    .await
}

/// Replaces every entry of one list, keeping the order `entries` stands in.
#[tauri::command]
pub(crate) async fn save_watchlist_entries(
    state: tauri::State<'_, WatchlistState>,
    account_key: String,
    watchlist_id: String,
    entries: Vec<WatchlistEntry>,
) -> Result<(), String> {
    let store = state.store();
    run_blocking(UNAVAILABLE_MESSAGE, move || {
        store.save_entries(&account_key, &watchlist_id, &entries)
    })
    .await
}
