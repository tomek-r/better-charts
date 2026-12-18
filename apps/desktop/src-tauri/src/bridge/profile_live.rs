//! Thin state layer over the live profile windows: every open profile is
//! live, one shared read feeds all of them, published results carry the key
//! of the window they belong to, a page that cannot be folded ends the
//! waiting windows, and bar profiles are never live.

use std::sync::{Arc, MutexGuard};
use std::time::Instant;

use super::live_windows::{LiveProfileSlot, LiveRead, LiveSeed, LiveTarget};
use super::{
    bridge_emit, cached_tick_size, log_warn, queue_indicator_ticks, BridgeEvents, BridgeState,
    IndicatorTicksRequest, TickHistorySnapshot, TickProfileRequest,
};

/// The request key every live profile read travels under.
pub(crate) const PROFILE_LIVE_KEY: &str = "profile-live";
/// The event carrying one live profile window to the frontend.
pub(crate) const TICK_PROFILE_LIVE_EVENT: &str = "tick-profile-live";

/// Replaces the window of `key` by `target`, or by none; the other keys'
/// windows stay.
pub(crate) fn replace_live_window(state: &BridgeState, key: &str, target: Option<LiveTarget>) {
    live_slot(state).replace(key, target);
}

/// Drops the window of `key`; an unknown key changes nothing.
pub(crate) fn release_live_window(state: &BridgeState, key: &str) {
    live_slot(state).release(key);
}

/// Drops the windows of every symbol but `symbol`, since the chart left them.
pub(crate) fn keep_live_windows_of(state: &BridgeState, symbol: &str) {
    live_slot(state).keep_symbol(symbol);
}

/// Drops every live profile and its target: nothing stays live.
pub(crate) fn drop_live_profile(state: &BridgeState) {
    *live_slot(state) = LiveProfileSlot::default();
}

/// Gives up the read in flight and ends the windows waiting on it, until a full
/// load seeds them again.
pub(crate) fn end_profile_live_read(state: &BridgeState) {
    live_slot(state).end_read();
}

/// Whether the frontend asked to keep this request's window live.
pub(crate) fn wants_live_profile(state: &BridgeState, request: &TickProfileRequest) -> bool {
    live_slot(state).wants(request)
}

/// Starts the live profile of a finished profile of an open range, for the
/// window the frontend asked for. A missing seed leaves nothing live.
pub(crate) fn start_live_profile(
    state: &BridgeState,
    request: &TickProfileRequest,
    seed: Option<LiveSeed>,
) {
    let Some(seed) = seed else {
        return;
    };
    live_slot(state).seed(request, &seed);
}

/// Asks for the ticks a new quote brought when a live profile is due for
/// them.
pub(crate) fn follow_profile_quote(state: &BridgeState, quote_time_ms: i64) {
    let Some(read) = next_live_read(state, quote_time_ms) else {
        return;
    };
    let bound = live_read_bound(state);
    let request = IndicatorTicksRequest::build(
        PROFILE_LIVE_KEY.to_owned(),
        read.symbol,
        read.range.start_ms,
        read.range.end_ms,
        bound,
        bound,
    );
    match request {
        Ok(request) => queue_indicator_ticks(state, request),
        Err(reason) => {
            log_warn(&format!("live profile read rejected: {reason}"));
            end_profile_live_read(state);
        }
    }
}

/// Folds an answered live page into every window it reaches and publishes each
/// one's result. Returns whether `key` belonged to the live profile at all.
pub(crate) fn accept_profile_live_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    snapshot: &TickHistorySnapshot,
) -> bool {
    if key != PROFILE_LIVE_KEY {
        return false;
    }
    // Resolve the grid step before taking the slot: the symbol cache has its
    // own lock and the slot stays short-lived.
    let cached = cached_tick_size(state, &snapshot.symbol);
    let views = {
        let mut slot = live_slot(state);
        let started_at = Instant::now();
        let views = slot.accept(snapshot, cached);
        let finished_at = Instant::now();
        slot.rest(finished_at, finished_at.duration_since(started_at));
        views
    };
    for view in views {
        bridge_emit(events, TICK_PROFILE_LIVE_EVENT, view);
    }
    true
}

/// Releases the page in flight when the bridge gives up on an answered
/// request, so the next quote reads it again. Returns whether `key` belonged
/// to the live profile at all.
pub(crate) fn abandon_profile_live_read(state: &BridgeState, key: &str) -> bool {
    if key != PROFILE_LIVE_KEY {
        return false;
    }
    live_slot(state).abandon_read();
    true
}

/// The oldest instant the open profile's live read may still ask for, while a
/// profile is live.
pub(crate) fn profile_live_edge(state: &BridgeState) -> Option<i64> {
    live_slot(state).live_edge_ms()
}

/// The ticks of `quote_time_ms` a live window waits for, with the symbol
/// their request names.
fn next_live_read(state: &BridgeState, quote_time_ms: i64) -> Option<LiveRead> {
    live_slot(state).next_read(quote_time_ms, Instant::now())
}

/// The largest page the transfer limits accept, which also bounds one read.
fn live_read_bound(state: &BridgeState) -> u32 {
    let transfer_limits = state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned");
    transfer_limits.max_ticks_per_page
}

fn live_slot(state: &BridgeState) -> MutexGuard<'_, LiveProfileSlot> {
    state
        .profile_live
        .lock()
        .expect("live profile mutex poisoned")
}
