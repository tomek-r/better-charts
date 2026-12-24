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
    /// The database could not be read or held a group this build cannot trust, so it must not
    /// be overwritten: the groups the user made stay where they are.
    #[error("Saved chart groups could not be read")]
    Unreadable,
    /// The group could not be written; the database keeps its previous rows.
    #[error("Chart groups could not be saved")]
    Unwritable,
    /// Another Better Charts window has the chart database open.
    #[error("Another Better Charts window holds the chart database")]
    DatabaseHeldByAnotherWindow,
    /// The group is unknown or closed, so nothing could be read or written for it.
    #[error("This chart group is no longer open")]
    UnknownGroup,
    /// The chart a selection belongs to is no longer in the database.
    #[error("This chart is no longer saved")]
    UnknownChart,
    /// The active chart has to be one of the group's own charts.
    #[error("The active chart is not a chart of this group")]
    ActiveChartNotInGroup,
    /// The group already holds as many charts as it may.
    #[error("A chart group cannot hold more charts")]
    TooManyCharts,
    /// A group or a selection breached one of the limits the store enforces.
    #[error("{0}")]
    Invalid(String),
    /// The tab the window shows cannot be closed: the window has to show another tab first, so
    /// the last open group always stays open.
    #[error("The tab on screen cannot be closed")]
    ActiveGroupStaysOpen,
    /// The order named groups other than the ones the window lists, so nothing was written.
    #[error("The tabs changed meanwhile, so their order was not saved")]
    GroupOrderMismatch,
}

impl ChartGroupError {
    /// Why reading the groups failed, in the words the user reads.
    pub(super) fn while_reading(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unreadable)
    }

    /// Why saving a group or a selection failed, in the words the user reads.
    pub(super) fn while_writing(error: StoreError) -> Self {
        store_failure(error, Self::DatabaseHeldByAnotherWindow, Self::Unwritable)
    }
}
