//! Thin state layer over the live profile windows of one chart: every open
//! profile is live, one read feeds all of the chart's windows, published
//! results carry the key of the window they belong to, a page that cannot be
//! folded ends the waiting windows, and bar profiles are live too, from their
//! newest bars.

use std::sync::{Arc, MutexGuard};
use std::time::{Duration, Instant};

use super::live_bars::LiveBarSlot;
use super::live_windows::{LiveProfileSlot, LiveProfileView, LiveRead, LiveSeed, LiveTarget};
use super::{
    cached_tick_size, log_warn, queue_indicator_ticks, series_slots, BridgeEvents, BridgeState,
    IndicatorSeriesRequest, IndicatorTicksRequest, MarketCandle, TickHistorySnapshot,
    TickProfileRequest,
};
use rust_decimal::Decimal;
use trading_core::protocol::HistorySnapshot;
use trading_core::volume_profile::BarSeries;

/// The request key every live profile read travels under.
pub(crate) const PROFILE_LIVE_KEY: &str = "profile-live";
/// The request key every live bar profile read travels under.
pub(crate) const PROFILE_BARS_LIVE_KEY: &str = "profile-bars-live";
/// The event carrying one live profile window to the frontend.
pub(crate) const TICK_PROFILE_LIVE_EVENT: &str = "tick-profile-live";

/// Replaces the window of `key` by `target`, or by none; the other keys'
/// windows stay, and so do only the live bar windows of the target's symbol.
pub(crate) fn replace_live_window(state: &BridgeState, key: &str, target: Option<LiveTarget>) {
    let symbol = target
        .as_ref()
        .map(|target| target.request.wire.symbol.clone());
    live_slot(state).replace(key, target);
    let mut bars = live_bar_slot(state);
    bars.release(key);
    if let Some(symbol) = symbol {
        bars.keep_symbol(&symbol);
    }
}

/// Drops the window of `key` and its live bar windows; an unknown key changes nothing.
pub(crate) fn release_live_window(state: &BridgeState, key: &str) {
    live_slot(state).release(key);
    live_bar_slot(state).release(key);
}

/// Drops the windows of every symbol but `symbol`, since the chart left them.
pub(crate) fn keep_live_windows_of(state: &BridgeState, symbol: &str) {
    live_slot(state).keep_symbol(symbol);
    live_bar_slot(state).keep_symbol(symbol);
}

/// Drops every live profile window of the chart the handle works on and its
/// target: nothing of that chart stays live, while another chart's windows stay.
/// The chart's live bar read is forgotten in its series slots too, after both
/// live locks are released: it stays awaited there, and its late answer or error
/// could otherwise reach the chart's next profile.
pub(crate) fn drop_live_profile(state: &BridgeState) {
    *live_slot(state) = LiveProfileSlot::default();
    *live_bar_slot(state) = LiveBarSlot::default();
    series_slots(state).forget(PROFILE_BARS_LIVE_KEY);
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

/// Starts the live bar profile of a finished bar profile on `bars`, one window
/// per live target that names `request`; no target or an unusable series
/// starts nothing.
pub(crate) fn start_live_bars(
    state: &BridgeState,
    request: &TickProfileRequest,
    timeframe: &str,
    bars: &[MarketCandle],
) {
    let targets = live_slot(state).targets_of(request);
    if targets.is_empty() {
        return;
    }
    for target in targets {
        let Ok(series) = BarSeries::new(timeframe, bars.to_vec(), false) else {
            log_warn(&format!(
                "live bar profile {} {timeframe} cannot start: bars do not form a series",
                request.wire.symbol
            ));
            return;
        };
        live_bar_slot(state).start(target, series);
    }
}

/// Asks for the ticks a new quote brought when a live profile is due for them.
/// The profile is the chart's own, so the read queues on the handle's slots.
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

/// Asks for the newest bars a new quote brought when a live bar profile is due
/// on them.
pub(crate) fn follow_profile_bars_quote(state: &BridgeState, quote_time_ms: i64) {
    let Some(page) = live_bar_slot(state).next_read(quote_time_ms, Instant::now()) else {
        return;
    };
    let request = IndicatorSeriesRequest {
        key: PROFILE_BARS_LIVE_KEY.to_owned(),
        before_ms: page.before_ms,
        page,
    };
    series_slots(state).queue(request);
    state.wake_outbound();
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
    accept_live_page(
        state,
        events,
        &snapshot.symbol,
        live_slot,
        |slot, cached| slot.accept(snapshot, cached),
        |slot, finished_at, calculation| slot.rest(finished_at, calculation),
    );
    true
}

/// Folds an answered live bar page into every window it reaches and publishes
/// each one's result. Returns whether `key` belonged to the live bar profile at
/// all.
pub(crate) fn accept_profile_bars_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    page: &HistorySnapshot,
) -> bool {
    if key != PROFILE_BARS_LIVE_KEY {
        return false;
    }
    accept_live_page(
        state,
        events,
        &page.symbol,
        live_bar_slot,
        |slot, cached| slot.accept(page, cached),
        |slot, finished_at, calculation| slot.rest(finished_at, calculation),
    );
    true
}

/// Ends the live bar windows of the read in flight when the bridge gives up on
/// the answer. Returns whether `key` belonged to the live bar profile at all.
pub(crate) fn end_profile_bars_read(state: &BridgeState, key: &str) -> bool {
    if key != PROFILE_BARS_LIVE_KEY {
        return false;
    }
    live_bar_slot(state).end_read();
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

/// Folds one answered live page into the slot `slot_of` hands out, rests it by
/// the fold's calculation time, and publishes each view once the lock is gone.
fn accept_live_page<'a, Slot: 'a>(
    state: &'a BridgeState,
    events: &Arc<dyn BridgeEvents>,
    symbol: &str,
    slot_of: impl FnOnce(&'a BridgeState) -> MutexGuard<'a, Slot>,
    fold: impl FnOnce(&mut Slot, Option<Decimal>) -> Vec<LiveProfileView>,
    rest: impl FnOnce(&mut Slot, Instant, Duration),
) {
    // Resolve the grid step before taking the slot: the symbol cache has its
    // own lock and the slot stays short-lived.
    let cached = cached_tick_size(state, symbol);
    let views = {
        let mut slot = slot_of(state);
        let started_at = Instant::now();
        let views = fold(&mut slot, cached);
        let finished_at = Instant::now();
        rest(
            &mut slot,
            finished_at,
            finished_at.duration_since(started_at),
        );
        views
    };
    for view in views {
        super::state::bridge_emit_for_chart(events, state, TICK_PROFILE_LIVE_EVENT, view);
    }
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

fn live_bar_slot(state: &BridgeState) -> MutexGuard<'_, LiveBarSlot> {
    state
        .profile_live_bars
        .lock()
        .expect("live bars mutex poisoned")
}
