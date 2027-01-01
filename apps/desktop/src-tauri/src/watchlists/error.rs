//! Why saved watchlists could not be read or stored.
//!
//! Every variant carries the sentence the user reads: the frontend shows the message of a refused
//! command as it is, so paths, operating-system text and SQLite details stay behind in the store.

use crate::chart_database::store_failure;
use sqlite_store::StoreError;
use thiserror::Error;

#[derive(Debug, Clone, Error)]
pub(crate) enum WatchlistError {
    /// A database this build cannot trust must not be overwritten, so the user's lists stay as
    /// they are.
    #[error("Saved watchlists could not be read")]
    Unreadable,
    #[error("Watchlists could not be saved")]
    Unwritable,
    #[error("Another Better Charts window holds the chart database")]
    DatabaseHeldByAnotherWindow,
    /// The list is unknown, or belongs to another account.
    #[error("This watchlist is no longer saved")]
    UnknownWatchlist,
    /// An account shows one list at a time, so its last list cannot be deleted.
    #[error("The last watchlist cannot be deleted")]
    LastWatchlistStays,
    #[error("{0}")]
    Invalid(String),
}

impl WatchlistError {
    pub(super) fn while_reading(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unreadable)
    }

    pub(super) fn while_writing(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unwritable)
    }
}
