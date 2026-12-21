//! The history reader connection bound to the live EA session.
//!
//! The history reader opens a connection of its own on the bridge port and
//! serves history only. This module holds which connection is bound to the EA
//! session, the history capabilities that binding carries and publishes both on
//! the bridge status.

use super::{publish, BridgeEvents, BridgeState};
use std::sync::Arc;

/// The history reader connection bound to the live EA session.
#[derive(Debug, Clone)]
pub(crate) struct HistoryLink {
    /// The accept number of the connection holding the link: a newer history
    /// connection replaces the link an older one still held.
    pub(crate) connection: u64,
    /// The live EA session the connection is bound to; the connection is done
    /// once that session is no longer the live one.
    pub(crate) session_id: String,
}

/// The history capabilities the bound service offered. They hold only while
/// that service stays bound: the EA no longer negotiates history.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct HistoryCapabilities {
    pub(crate) tick_price_counts: bool,
    pub(crate) tick_footprint_counts: bool,
    pub(crate) other_symbol_series: bool,
}

/// Binds `link` to the live EA session and adopts the history `capabilities`
/// the service offered. The last connection to bind wins, so a newer history
/// connection replaces the link an older one still holds.
pub(crate) fn bind_history_link(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    link: HistoryLink,
    capabilities: HistoryCapabilities,
) {
    *state
        .history_link
        .lock()
        .expect("history link mutex poisoned") = Some(link);
    set_history_capabilities(state, capabilities);
    publish(events, state, |status| {
        status.history_reader_connected = true;
        status.other_symbol_series = capabilities.other_symbol_series;
        if status.component_outdated {
            status.component_outdated = false;
            status.message = None;
        }
    });
    // The connection this one replaced wakes here instead of waiting out its
    // heartbeat deadline to learn it lost the binding.
    state.wake_outbound();
}

/// Whether `connection` still holds the link of `session_id`. Only the bind and
/// release that change the binding publish the status flag, so a query stays
/// free of side effects.
pub(crate) fn history_link_is(state: &BridgeState, connection: u64, session_id: &str) -> bool {
    let slot = state
        .history_link
        .lock()
        .expect("history link mutex poisoned");
    match slot.as_ref() {
        Some(link) => link.connection == connection && link.session_id == session_id,
        None => false,
    }
}

/// Releases the link `connection` holds and clears the history capabilities and
/// the status flags describing them. A connection that already lost the link to
/// a newer one releases nothing and clears nothing, so the newer binding and its
/// capabilities stay as they are.
pub(crate) fn release_history_link(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    connection: u64,
) -> bool {
    let released = {
        let mut slot = state
            .history_link
            .lock()
            .expect("history link mutex poisoned");
        let held = match slot.as_ref() {
            Some(link) => link.connection == connection,
            None => false,
        };
        if held {
            *slot = None;
        }
        held
    };
    if released {
        set_history_capabilities(state, HistoryCapabilities::default());
        publish(events, state, |status| {
            status.history_reader_connected = false;
            status.other_symbol_series = false;
        });
    }
    released
}

/// Drops the bound connection without reporting a status of its own: the
/// session-end paths publish the status they want themselves. The connection
/// learns it is gone through the outbound signal and closes its socket. Its
/// history capabilities go with it, because a new session negotiates none.
pub(crate) fn clear_history_link(state: &BridgeState) {
    *state
        .history_link
        .lock()
        .expect("history link mutex poisoned") = None;
    set_history_capabilities(state, HistoryCapabilities::default());
    state.wake_outbound();
}

/// Writes the history capabilities into the state the history reads consult: the
/// price and footprint count flags.
fn set_history_capabilities(state: &BridgeState, capabilities: HistoryCapabilities) {
    *state
        .tick_price_counts
        .lock()
        .expect("tick capability mutex poisoned") = capabilities.tick_price_counts;
    *state
        .tick_footprint_counts
        .lock()
        .expect("footprint capability mutex poisoned") = capabilities.tick_footprint_counts;
}
