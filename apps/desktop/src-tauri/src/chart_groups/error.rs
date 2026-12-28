//! Why saved chart groups could not be read or stored.
//!
//! Every variant carries the sentence the user reads: the frontend shows the message of a
//! refused command as it is, so paths, operating-system text and SQLite details stay behind
//! in the store.

use crate::chart_database::store_failure;
use sqlite_store::StoreError;
use thiserror::Error;

#[derive(Debug, Clone, Error)]
pub(crate) enum ChartGroupError {
    /// A group this build cannot trust must not be overwritten, so the user's groups stay as
    /// they are.
    #[error("Saved chart groups could not be read")]
    Unreadable,
    #[error("Chart groups could not be saved")]
    Unwritable,
    #[error("Another Better Charts window holds the chart database")]
    DatabaseHeldByAnotherWindow,
    /// The group is unknown or closed.
    #[error("This chart group is no longer open")]
    UnknownGroup,
    #[error("This chart is no longer saved")]
    UnknownChart,
    #[error("The active chart is not a chart of this group")]
    ActiveChartNotInGroup,
    #[error("A chart group cannot hold more charts")]
    TooManyCharts,
    #[error("{0}")]
    Invalid(String),
    /// The window has to show another tab first, so the last open group always stays open.
    #[error("The tab on screen cannot be closed")]
    ActiveGroupStaysOpen,
    /// A group always keeps at least one chart, so its last chart cannot be closed.
    #[error("The last chart of a tab cannot be closed")]
    LastChartStaysOpen,
    /// The order named other groups than the ones the window lists.
    #[error("The tabs changed meanwhile, so their order was not saved")]
    GroupOrderMismatch,
}

impl ChartGroupError {
    pub(super) fn while_reading(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unreadable)
    }

    pub(super) fn while_writing(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unwritable)
    }
}
