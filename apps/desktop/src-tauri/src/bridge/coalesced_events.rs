//! Frame-window coalescing for high-frequency bridge events.
//!
//! The first update for an `(event, key)` pair is delivered immediately (leading edge) so the UI
//! never waits for a flush; further updates for the same pair inside [`EVENT_COALESCE_WINDOW`] are
//! collapsed into one trailing emission carrying the newest payload. Events that act as a causal
//! barrier (`market-snapshot`, `bridge-status` and full `chart-tick-bars` frames) drain the
//! updates they depend on before being emitted themselves, so a consumer never observes a barrier
//! ahead of the updates it summarises.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use tokio::time::Instant;

use super::state::BridgeEvents;

pub(crate) const EVENT_COALESCE_WINDOW: Duration = Duration::from_millis(16);

/// Bookkeeping for keys whose last emission is older than this is dropped once the map grows past
/// [`PRUNE_KEY_THRESHOLD`], keeping the per-key state bounded for an unbounded key space.
const STALE_KEY_TTL: Duration = Duration::from_secs(60);

/// Pruning only runs above this many keys, so steady-state emission stays O(1).
const PRUNE_KEY_THRESHOLD: usize = 64;

type EventKey = (String, String);

#[derive(Default)]
struct CoalesceState {
    last_sent: HashMap<EventKey, Instant>,
    pending: Vec<(EventKey, String)>,
    flush_scheduled: bool,
}

pub(crate) struct CoalescingBridgeEvents {
    inner: Arc<dyn BridgeEvents>,
    state: Arc<Mutex<CoalesceState>>,
    window: Duration,
}

fn build(inner: Arc<dyn BridgeEvents>, window: Duration) -> Arc<dyn BridgeEvents> {
    Arc::new(CoalescingBridgeEvents {
        inner,
        state: Arc::new(Mutex::new(CoalesceState::default())),
        window,
    })
}

pub(crate) fn coalescing_events(inner: Arc<dyn BridgeEvents>) -> Arc<dyn BridgeEvents> {
    build(inner, EVENT_COALESCE_WINDOW)
}

#[cfg(test)]
pub(crate) fn with_window(inner: Arc<dyn BridgeEvents>, window: Duration) -> Arc<dyn BridgeEvents> {
    build(inner, window)
}

fn lock_state(state: &Arc<Mutex<CoalesceState>>) -> MutexGuard<'_, CoalesceState> {
    match state.lock() {
        Ok(guard) => guard,
        // Poisoning only means another emitter panicked while holding the lock; the buffered
        // payloads are still valid, so emission continues instead of cascading the panic.
        Err(poisoned) => poisoned.into_inner(),
    }
}

fn prune_stale_keys(last_sent: &mut HashMap<EventKey, Instant>, now: Instant) {
    if last_sent.len() > PRUNE_KEY_THRESHOLD {
        last_sent.retain(|_, at| now.saturating_duration_since(*at) < STALE_KEY_TTL);
    }
}

fn flush_all(inner: &Arc<dyn BridgeEvents>, state: &Arc<Mutex<CoalesceState>>) {
    let pending = {
        let mut guard = lock_state(state);
        let pending = std::mem::take(&mut guard.pending);
        guard.flush_scheduled = false;
        let now = Instant::now();
        for (key, _) in &pending {
            guard.last_sent.insert(key.clone(), now);
        }
        prune_stale_keys(&mut guard.last_sent, now);
        pending
    };

    for ((event, _key), json) in pending {
        inner.emit_json(&event, json);
    }
}

/// Reports whether a pending `pending_event` must be emitted before `barrier_event` so the
/// consumer keeps a consistent view: tick frames only depend on tick updates, while snapshots and
/// status transitions also summarise bar updates.
fn pending_events_to_flush(barrier_event: &str, pending_event: &str) -> bool {
    if barrier_event == "chart-tick-bars" {
        return pending_event == "chart-tick-bars";
    }

    if matches!(barrier_event, "market-snapshot" | "bridge-status") {
        return matches!(pending_event, "bar-update" | "chart-tick-bars");
    }

    false
}

fn take_matching_pending(
    pending: &mut Vec<(EventKey, String)>,
    barrier_event: &str,
) -> Vec<(EventKey, String)> {
    let mut drained = Vec::new();
    let mut remaining = Vec::with_capacity(pending.len());
    for entry in std::mem::take(pending) {
        if pending_events_to_flush(barrier_event, &entry.0 .0) {
            drained.push(entry);
        } else {
            remaining.push(entry);
        }
    }
    *pending = remaining;
    drained
}

impl BridgeEvents for CoalescingBridgeEvents {
    fn emit_json(&self, event: &str, json: String) {
        if matches!(
            event,
            "chart-tick-bars" | "market-snapshot" | "bridge-status"
        ) {
            let drained = {
                let mut guard = lock_state(&self.state);
                let drained = take_matching_pending(&mut guard.pending, event);
                if tokio::runtime::Handle::try_current().is_ok() {
                    let now = Instant::now();
                    for (key, _) in &drained {
                        guard.last_sent.insert(key.clone(), now);
                    }
                }
                drained
            };

            for ((pending_event, _key), payload) in drained {
                self.inner.emit_json(&pending_event, payload);
            }
        }

        self.inner.emit_json(event, json);
    }

    fn emit_coalesced_json(&self, event: &str, key: &str, json: String) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            self.inner.emit_json(event, json);
            return;
        };

        let event_key = (event.to_owned(), key.to_owned());
        let mut guard = lock_state(&self.state);
        let now = Instant::now();
        let is_pending = guard
            .pending
            .iter()
            .any(|(existing, _)| existing == &event_key);
        let ready_now = !is_pending
            && guard
                .last_sent
                .get(&event_key)
                .map_or(true, |at| now.saturating_duration_since(*at) >= self.window);

        if ready_now {
            guard.last_sent.insert(event_key, now);
            prune_stale_keys(&mut guard.last_sent, now);
            drop(guard);
            self.inner.emit_json(event, json);
            return;
        }

        if let Some((_, pending_json)) = guard
            .pending
            .iter_mut()
            .find(|(existing, _)| existing == &event_key)
        {
            *pending_json = json;
        } else {
            guard.pending.push((event_key, json));
        }

        if !guard.flush_scheduled {
            guard.flush_scheduled = true;
            let inner = Arc::clone(&self.inner);
            let state = Arc::clone(&self.state);
            let deadline = now + self.window;
            drop(guard);
            handle.spawn(async move {
                tokio::time::sleep_until(deadline).await;
                flush_all(&inner, &state);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        lock_state, pending_events_to_flush, with_window, BridgeEvents, CoalesceState,
        CoalescingBridgeEvents, EVENT_COALESCE_WINDOW, PRUNE_KEY_THRESHOLD, STALE_KEY_TTL,
    };
    use std::sync::{Arc, Mutex};

    struct RecordingEvents {
        emitted: Mutex<Vec<(String, String)>>,
    }

    impl RecordingEvents {
        fn new() -> Self {
            Self {
                emitted: Mutex::new(Vec::new()),
            }
        }

        fn snapshot(&self) -> Vec<(String, String)> {
            match self.emitted.lock() {
                Ok(guard) => guard.clone(),
                Err(poisoned) => poisoned.into_inner().clone(),
            }
        }
    }

    impl BridgeEvents for RecordingEvents {
        fn emit_json(&self, event: &str, json: String) {
            match self.emitted.lock() {
                Ok(mut guard) => guard.push((event.to_owned(), json)),
                Err(poisoned) => poisoned.into_inner().push((event.to_owned(), json)),
            }
        }
    }

    fn sink() -> (Arc<RecordingEvents>, Arc<dyn BridgeEvents>) {
        let recorder = Arc::new(RecordingEvents::new());
        let events: Arc<dyn BridgeEvents> = recorder.clone();
        (recorder, events)
    }

    #[tokio::test(start_paused = true)]
    async fn leading_edge_emits_immediately_and_burst_coalesces_to_newest() {
        let (recorder, inner) = sink();
        let events = with_window(inner, EVENT_COALESCE_WINDOW);

        for index in 0..20 {
            events.emit_coalesced_json("quote-update", "EURUSD", index.to_string());
        }

        assert_eq!(
            recorder.snapshot(),
            vec![("quote-update".to_owned(), "0".to_owned())]
        );

        tokio::task::yield_now().await;

        assert_eq!(
            recorder.snapshot(),
            vec![("quote-update".to_owned(), "0".to_owned())],
            "the burst's trailing frame waits for the window, however often the flush runs"
        );

        tokio::time::advance(EVENT_COALESCE_WINDOW).await;
        tokio::task::yield_now().await;

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("quote-update".to_owned(), "0".to_owned()),
                ("quote-update".to_owned(), "19".to_owned()),
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn distinct_keys_in_the_same_window_are_all_emitted() {
        let (recorder, inner) = sink();
        let events = with_window(inner, EVENT_COALESCE_WINDOW);

        events.emit_coalesced_json("quote-update", "EURUSD", "eur-0".to_owned());
        events.emit_coalesced_json("quote-update", "GBPUSD", "gbp-0".to_owned());

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("quote-update".to_owned(), "eur-0".to_owned()),
                ("quote-update".to_owned(), "gbp-0".to_owned()),
            ]
        );

        events.emit_coalesced_json("quote-update", "EURUSD", "eur-1".to_owned());
        events.emit_coalesced_json("quote-update", "GBPUSD", "gbp-1".to_owned());
        events.emit_coalesced_json("quote-update", "EURUSD", "eur-2".to_owned());

        tokio::time::advance(EVENT_COALESCE_WINDOW).await;
        tokio::task::yield_now().await;

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("quote-update".to_owned(), "eur-0".to_owned()),
                ("quote-update".to_owned(), "gbp-0".to_owned()),
                ("quote-update".to_owned(), "eur-2".to_owned()),
                ("quote-update".to_owned(), "gbp-1".to_owned()),
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_fresh_key_emits_immediately_while_another_key_is_pending() {
        let (recorder, inner) = sink();
        let events = with_window(inner, EVENT_COALESCE_WINDOW);

        // The second frame of the first key is the one still pending.
        events.emit_coalesced_json("quote-update", "EURUSD", "eur-0".to_owned());
        events.emit_coalesced_json("quote-update", "EURUSD", "eur-1".to_owned());
        events.emit_coalesced_json("quote-update", "GBPUSD", "gbp-0".to_owned());

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("quote-update".to_owned(), "eur-0".to_owned()),
                ("quote-update".to_owned(), "gbp-0".to_owned()),
            ],
            "a key with no frame of its own still leads its window while another waits"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn non_coalesced_barrier_flushes_pending_updates_before_emitting() {
        let (recorder, inner) = sink();
        let events = with_window(inner, EVENT_COALESCE_WINDOW);

        events.emit_coalesced_json("bar-update", "bar-key", "bar-leading".to_owned());
        events.emit_coalesced_json("bar-update", "bar-key", "bar-pending".to_owned());
        events.emit_json("market-snapshot", "snapshot".to_owned());

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("bar-update".to_owned(), "bar-leading".to_owned()),
                ("bar-update".to_owned(), "bar-pending".to_owned()),
                ("market-snapshot".to_owned(), "snapshot".to_owned()),
            ]
        );

        events.emit_coalesced_json("chart-tick-bars", "tick-key", "tick-leading".to_owned());
        events.emit_coalesced_json("chart-tick-bars", "tick-key", "tick-pending".to_owned());
        events.emit_json("chart-tick-bars", "tick-barrier".to_owned());

        let snapshot = recorder.snapshot();
        let pending_index = snapshot
            .iter()
            .position(|(event, json)| event == "chart-tick-bars" && json == "tick-pending");
        let barrier_index = snapshot
            .iter()
            .position(|(event, json)| event == "chart-tick-bars" && json == "tick-barrier");

        assert!(matches!(pending_index, Some(index) if index == 4));
        assert!(matches!(barrier_index, Some(index) if index == 5));
    }

    #[tokio::test(start_paused = true)]
    async fn stale_keys_are_pruned_past_ttl_when_threshold_exceeded() {
        let recorder = Arc::new(RecordingEvents::new());
        let inner: Arc<dyn BridgeEvents> = recorder;
        let bridge = CoalescingBridgeEvents {
            inner,
            state: Arc::new(Mutex::new(CoalesceState::default())),
            window: EVENT_COALESCE_WINDOW,
        };

        for index in 0..=PRUNE_KEY_THRESHOLD {
            let key = format!("symbol-{index}");
            bridge.emit_coalesced_json("quote-update", &key, "0".to_owned());
        }

        assert_eq!(
            lock_state(&bridge.state).last_sent.len(),
            PRUNE_KEY_THRESHOLD + 1
        );

        tokio::time::advance(STALE_KEY_TTL + std::time::Duration::from_secs(1)).await;

        bridge.emit_coalesced_json("quote-update", "symbol-fresh", "0".to_owned());

        assert_eq!(lock_state(&bridge.state).last_sent.len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn keys_at_exactly_the_prune_threshold_are_not_pruned() {
        let recorder = Arc::new(RecordingEvents::new());
        let inner: Arc<dyn BridgeEvents> = recorder;
        let bridge = CoalescingBridgeEvents {
            inner,
            state: Arc::new(Mutex::new(CoalesceState::default())),
            window: EVENT_COALESCE_WINDOW,
        };

        for index in 0..PRUNE_KEY_THRESHOLD - 1 {
            let key = format!("symbol-{index}");
            bridge.emit_coalesced_json("quote-update", &key, "0".to_owned());
        }

        assert_eq!(
            lock_state(&bridge.state).last_sent.len(),
            PRUNE_KEY_THRESHOLD - 1
        );

        tokio::time::advance(STALE_KEY_TTL + std::time::Duration::from_secs(1)).await;

        bridge.emit_coalesced_json("quote-update", "symbol-fresh", "0".to_owned());

        assert_eq!(
            lock_state(&bridge.state).last_sent.len(),
            PRUNE_KEY_THRESHOLD,
            "pruning starts past the threshold, so a map of exactly that size keeps its keys"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_chart_tick_bars_barrier_leaves_a_pending_bar_update_for_its_own_flush() {
        let (recorder, inner) = sink();
        let events = with_window(inner, EVENT_COALESCE_WINDOW);

        events.emit_coalesced_json("bar-update", "bar-key", "bar-leading".to_owned());
        events.emit_coalesced_json("bar-update", "bar-key", "bar-pending".to_owned());
        events.emit_json("chart-tick-bars", "tick-barrier".to_owned());

        assert_eq!(
            recorder.snapshot(),
            vec![
                ("bar-update".to_owned(), "bar-leading".to_owned()),
                ("chart-tick-bars".to_owned(), "tick-barrier".to_owned()),
            ],
            "a tick barrier carries no bar update, so the pending one waits for its own flush"
        );
        assert!(
            !pending_events_to_flush("other", "bar-update"),
            "an event that summarises nothing flushes no pending update"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_key_at_exactly_the_stale_ttl_is_pruned() {
        let recorder = Arc::new(RecordingEvents::new());
        let inner: Arc<dyn BridgeEvents> = recorder;
        let bridge = CoalescingBridgeEvents {
            inner,
            state: Arc::new(Mutex::new(CoalesceState::default())),
            window: EVENT_COALESCE_WINDOW,
        };

        for index in 0..=PRUNE_KEY_THRESHOLD {
            let key = format!("symbol-{index}");
            bridge.emit_coalesced_json("quote-update", &key, "0".to_owned());
        }

        assert_eq!(
            lock_state(&bridge.state).last_sent.len(),
            PRUNE_KEY_THRESHOLD + 1
        );

        tokio::time::advance(STALE_KEY_TTL).await;

        bridge.emit_coalesced_json("quote-update", "symbol-fresh", "0".to_owned());

        assert_eq!(
            lock_state(&bridge.state).last_sent.len(),
            1,
            "a key last sent a whole TTL ago is stale, so only the fresh key keeps its bookkeeping"
        );
    }
}
