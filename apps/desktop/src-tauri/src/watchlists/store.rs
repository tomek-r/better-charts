//! The watchlists each trading account keeps: the named lists of symbols and section headings,
//! the one list the window shows and the order both the lists and their entries stand in. The
//! account key is the `login@server` the drawings already scope by, so the lists a window shows
//! follow the account it is connected to.

use super::{
    error::WatchlistError,
    sql,
    validate::{check_account_key, clean_entries, clean_name},
};
use serde::{Deserialize, Serialize};
use sqlite_store::{rusqlite::Connection, Outcome, SqliteDatabase, StoreError};
use std::sync::Arc;

/// One list of an account: its name, whether the window shows it, and the entries in the order
/// the panel shows them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Watchlist {
    pub(crate) watchlist_id: String,
    pub(crate) name: String,
    pub(crate) is_active: bool,
    pub(crate) entries: Vec<WatchlistEntry>,
}

/// One entry of a list: a symbol, or a section heading whose symbols fold under it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum WatchlistEntry {
    #[serde(rename_all = "camelCase")]
    Symbol { symbol: String },
    #[serde(rename_all = "camelCase")]
    Section { title: String, is_collapsed: bool },
}

/// The watchlists of every account, kept in the app database the window opened once. A database
/// that could not be opened refuses every call, so the window never shows the lists of another
/// account as empty ones.
pub(crate) struct WatchlistStore {
    database: Result<Arc<SqliteDatabase>, StoreError>,
}

impl WatchlistStore {
    /// The store over the app database. The outcome of opening it is kept, so a failure reaches
    /// every call of the store.
    pub(crate) fn from_database(database: Result<Arc<SqliteDatabase>, StoreError>) -> Self {
        Self { database }
    }

    /// The lists of `account_key` in the order the panel shows them. An account without a list
    /// gets the one empty list named "Watchlist" that every account starts with.
    pub(crate) fn load(&self, account_key: &str) -> Result<Vec<Watchlist>, WatchlistError> {
        check_account_key(account_key)?;
        let database = self.opened().map_err(WatchlistError::while_reading)?;
        database
            .write(|connection| sql::read_or_seed(connection, account_key))
            .map_err(WatchlistError::while_reading)?
    }

    /// Appends a list named `name` holding `entries`, shows it and answers it as it was saved.
    pub(crate) fn create(
        &self,
        account_key: &str,
        name: &str,
        entries: &[WatchlistEntry],
    ) -> Result<Watchlist, WatchlistError> {
        check_account_key(account_key)?;
        let name = clean_name(name)?;
        let entries = clean_entries(entries)?;
        self.write(|connection| sql::create(connection, account_key, &name, &entries))
    }

    /// Gives one list of `account_key` the name `name`.
    pub(crate) fn rename(
        &self,
        account_key: &str,
        watchlist_id: &str,
        name: &str,
    ) -> Result<(), WatchlistError> {
        check_account_key(account_key)?;
        let name = clean_name(name)?;
        self.write(|connection| sql::rename(connection, account_key, watchlist_id, &name))
    }

    /// Shows one list of `account_key` and no other list of that account.
    pub(crate) fn activate(
        &self,
        account_key: &str,
        watchlist_id: &str,
    ) -> Result<(), WatchlistError> {
        check_account_key(account_key)?;
        self.write(|connection| sql::activate(connection, account_key, watchlist_id))
    }

    /// Deletes one list of `account_key`. The last list of an account stays.
    pub(crate) fn delete(
        &self,
        account_key: &str,
        watchlist_id: &str,
    ) -> Result<(), WatchlistError> {
        check_account_key(account_key)?;
        self.write(|connection| sql::delete(connection, account_key, watchlist_id))
    }

    /// Replaces every entry of one list of `account_key` with `entries`.
    pub(crate) fn save_entries(
        &self,
        account_key: &str,
        watchlist_id: &str,
        entries: &[WatchlistEntry],
    ) -> Result<(), WatchlistError> {
        check_account_key(account_key)?;
        let entries = clean_entries(entries)?;
        self.write(|connection| {
            sql::replace_entries(connection, account_key, watchlist_id, &entries)
        })
    }

    /// Runs one write and answers with the refusal the write returned, so a refusal never
    /// surfaces as a storage failure.
    fn write<T>(
        &self,
        changes: impl FnOnce(&Connection) -> Outcome<Result<T, WatchlistError>>,
    ) -> Result<T, WatchlistError> {
        let database = self.opened().map_err(WatchlistError::while_writing)?;
        database
            .write(changes)
            .map_err(WatchlistError::while_writing)?
    }

    /// The database the lists are kept in, or why it never opened.
    fn opened(&self) -> Result<&SqliteDatabase, StoreError> {
        self.database.as_deref().map_err(Clone::clone)
    }
}
