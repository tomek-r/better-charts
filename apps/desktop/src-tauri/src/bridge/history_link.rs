//! The history service connection bound to the live EA session.
//!
//! The history service opens a connection of its own on the bridge port and
//! serves history only. This module holds which connection is bound to the EA
//! session and publishes that binding on the bridge status.

use super::{publish, BridgeEvents, BridgeState};
use std::sync::Arc;

/// The history service connection bound to the live EA session.
#[derive(Debug, Clone)]
pub(crate) struct HistoryLink {
    /// The accept number of the connection holding the link: a newer history
    /// connection replaces the link an older one still held.
    pub(crate) connection: u64,
    /// The live EA session the connection is bound to; the connection is done
    /// once that session is no longer the live one.
    pub(crate) session_id: String,
}

/// Binds `link` to the live EA session. The last connection to bind wins, so a
/// newer history connection replaces the link an older one still holds.
pub(crate) fn bind_history_link(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    link: HistoryLink,
) {
    *state
        .history_link
        .lock()
        .expect("history link mutex poisoned") = Some(link);
    publish(events, state, |status| {
        status.history_service_connected = true;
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

/// Whether a history service connection is bound to `session_id`: while one is,
/// its socket writes the history group of the outbound flush and the EA's socket
/// keeps only the tick requests that follow the live feed.
pub(crate) fn history_link_bound(state: &BridgeState, session_id: &str) -> bool {
    let slot = state
        .history_link
        .lock()
        .expect("history link mutex poisoned");
    match slot.as_ref() {
        Some(link) => link.session_id == session_id,
        None => false,
    }
}

/// Releases the link `connection` holds and reports the flag false. A
/// connection that already lost the link to a newer one releases nothing and
/// publishes nothing, so the newer binding and its flag stay as they are.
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
        publish(events, state, |status| {
            status.history_service_connected = false;
        });
    }
    released
}

/// Drops the bound connection without reporting a status of its own: the
/// session-end paths publish the status they want themselves. The connection
/// learns it is gone through the outbound signal and closes its socket. The ids
/// its lane wrote are cleared with it, because the session reset clears every
/// slot they named.
pub(crate) fn clear_history_link(state: &BridgeState) {
    *state
        .history_link
        .lock()
        .expect("history link mutex poisoned") = None;
    state
        .history_lane_requests
        .lock()
        .expect("history lane mutex poisoned")
        .clear();
    state.wake_outbound();
}
