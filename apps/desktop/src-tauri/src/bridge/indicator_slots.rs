//! Bounded latest-per-key request slots shared by the desktop's read-only
//! indicator routes ([`super::indicator_series`], [`super::indicator_ticks`]):
//! one entry per caller key, ordered oldest first, and a newer request for a key
//! replaces the older one together with the response it still awaited.
//!
//! A route whose requests the EA serves one at a time claims one entry and asks
//! for the next only once that one was answered or failed, letting a
//! feed-following request go before the other waiting ones but never twice in a
//! row while another one waits ([`LatestPerKeySlots::claim_next`]); the series
//! route, which the EA serves several pages of at once, claims every waiting
//! entry ([`LatestPerKeySlots::claim_waiting`]).
//!
//! Each route keeps its slots apart from the chart's own slots and from the tick
//! profile's request, so a read can neither displace those requests nor be
//! consumed as one.

use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

/// A request a read-only indicator route routes back by its caller key: the
/// answer arrives under an id family of the route, and the route keeps only a
/// bounded number of keys at once.
pub(crate) trait KeyedRoute: Clone {
    /// Keys this route keeps at once, queued or awaited; a request for a new key
    /// beyond the bound drops the oldest one.
    const MAX_KEYS: usize;
    /// Request-id family of the route. The EA echoes it on the answer and on a
    /// correlated error, which is how a frame finds the key it answers.
    const ID_PREFIX: &'static str;
    /// The caller's routing key, echoed back unchanged on the answer.
    fn key(&self) -> &str;
    /// Whether the request follows the live feed, asking for the newest ticks
    /// after every quote: the single-flight claim lets it go before other
    /// waiting work, though never twice in a row while other work waits.
    fn follows_feed(&self) -> bool {
        false
    }
}

/// One queued request with the id it was written under, once sent.
#[derive(Debug)]
struct Slot<Request> {
    request: Request,
    /// The id the request was written with; `None` while it waits for the wire.
    request_id: Option<String>,
    /// When the request was claimed for the wire, for the routes that keep one
    /// request in flight and fail it once it waited too long. `None` while it
    /// waits, and for a route the EA serves several requests of at once.
    claimed_at: Option<Instant>,
}

/// A queued request claimed for the wire.
#[derive(Debug)]
pub(crate) struct OutboundSlot<Request> {
    pub(crate) request_id: String,
    pub(crate) request: Request,
}

/// Stamps `entry` with a fresh id of the route and records when it was claimed
/// for the wire — `None` for a route the EA serves several requests of at once —
/// and returns the request to write under that id.
fn stamp<Request: KeyedRoute>(
    entry: &mut Slot<Request>,
    next_request_id: &AtomicU64,
    claimed_at: Option<Instant>,
) -> OutboundSlot<Request> {
    let request_id = format!(
        "{}{}",
        Request::ID_PREFIX,
        next_request_id.fetch_add(1, Ordering::Relaxed)
    );
    entry.request_id = Some(request_id.clone());
    entry.claimed_at = claimed_at;
    OutboundSlot {
        request_id,
        request: entry.request.clone(),
    }
}

/// Queued and awaited requests of one route, one entry per caller key and
/// ordered oldest first, so a request beyond the route's bound drops the oldest
/// key.
#[derive(Debug)]
pub(crate) struct LatestPerKeySlots<Request> {
    entries: Vec<Slot<Request>>,
    /// Whether the request claimed last followed the live feed, so the next
    /// claim lets other waiting work go first.
    last_claim_followed_feed: bool,
}

impl<Request> Default for LatestPerKeySlots<Request> {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            last_claim_followed_feed: false,
        }
    }
}

impl<Request: KeyedRoute> LatestPerKeySlots<Request> {
    /// Queues `request`, replacing every trace of its key and, beyond the
    /// route's bound, the oldest key. Replacing the awaited request frees the
    /// route's wire slot, because that answer can no longer be asked for.
    pub(crate) fn queue(&mut self, request: Request) {
        self.entries
            .retain(|entry| entry.request.key() != request.key());
        if self.entries.len() >= Request::MAX_KEYS {
            self.entries.remove(0);
        }
        self.entries.push(Slot {
            request,
            request_id: None,
            claimed_at: None,
        });
    }

    /// Assigns an id to every queued request and returns them for the wire. The
    /// id is recorded before the write on purpose: a request queued for the same
    /// key meanwhile supersedes it, and its response then finds no id to answer.
    pub(crate) fn claim_waiting(
        &mut self,
        next_request_id: &AtomicU64,
    ) -> Vec<OutboundSlot<Request>> {
        self.entries
            .iter_mut()
            .filter(|entry| entry.request_id.is_none())
            .map(|entry| stamp(entry, next_request_id, None))
            .collect()
    }

    /// Claims the next waiting request `lane` accepts for the wire and stamps
    /// the claim with `now`, or answers `None` while a request `lane` accepts
    /// still awaits its answer: a route a peer serves one request at a time
    /// asks for nothing more until that answer arrives, or the awaited request
    /// fails.
    ///
    /// The lane splits the route's one wire slot in two: the requests that
    /// follow the live feed go over one connection and the rest over another,
    /// and each keeps its own request in flight, so a history read never waits
    /// behind the feed's request and the feed never waits behind a history read.
    ///
    /// A request that follows the live feed goes before the other waiting ones
    /// of its lane, so the chart's forming tick bar is not held behind a queued
    /// history page, but never twice in a row while another one of its lane
    /// waits, so a live tail that re-queues after every answer starves no
    /// history page. Without a feed-following request waiting, the oldest goes
    /// first.
    pub(crate) fn claim_next_where(
        &mut self,
        next_request_id: &AtomicU64,
        now: Instant,
        lane: impl Fn(&Request) -> bool,
    ) -> Option<OutboundSlot<Request>> {
        if self.is_awaited_where(&lane) {
            return None;
        }
        let index = self.next_waiting_index(&lane)?;
        self.last_claim_followed_feed = self.entries[index].request.follows_feed();
        let entry = &mut self.entries[index];
        Some(stamp(entry, next_request_id, Some(now)))
    }

    /// Claims the next waiting request under the single-lane rule: every entry
    /// belongs to the lane, so the whole route shares one wire slot. See
    /// [`Self::claim_next_where`].
    pub(crate) fn claim_next(
        &mut self,
        next_request_id: &AtomicU64,
        now: Instant,
    ) -> Option<OutboundSlot<Request>> {
        self.claim_next_where(next_request_id, now, |_| true)
    }

    /// The index of the entry the next claim takes among those `lane` accepts:
    /// the oldest waiting one whose feed-following is the opposite of the
    /// request claimed last, so a feed-following request goes first and, once
    /// it went, the work waiting behind it follows; or else the oldest waiting
    /// one of the lane.
    fn next_waiting_index(&self, lane: &impl Fn(&Request) -> bool) -> Option<usize> {
        let wanted_follows_feed = !self.last_claim_followed_feed;
        self.entries
            .iter()
            .position(|entry| {
                entry.request_id.is_none()
                    && lane(&entry.request)
                    && entry.request.follows_feed() == wanted_follows_feed
            })
            .or_else(|| {
                self.entries
                    .iter()
                    .position(|entry| entry.request_id.is_none() && lane(&entry.request))
            })
    }

    /// Whether a request `lane` accepts is written and still awaits its answer.
    pub(crate) fn is_awaited_where(&self, lane: impl Fn(&Request) -> bool) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.request_id.is_some() && lane(&entry.request))
    }

    /// The ids of the requests `lane` accepts that are written and still await
    /// their answer, so a caller can tell a read it wrote itself from one another
    /// connection wrote.
    pub(crate) fn awaited_ids_where(&self, lane: impl Fn(&Request) -> bool) -> Vec<String> {
        self.entries
            .iter()
            .filter(|entry| lane(&entry.request))
            .filter_map(|entry| entry.request_id.clone())
            .collect()
    }

    /// Whether one of the route's requests is written and still awaits its
    /// answer: the single-lane form of [`Self::is_awaited_where`].
    pub(crate) fn is_awaited(&self) -> bool {
        self.is_awaited_where(|_| true)
    }

    /// Whether `request_id` is the id of one of the route's awaited requests.
    pub(crate) fn awaits(&self, request_id: &str) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.request_id.as_deref() == Some(request_id))
    }

    /// Clears the claim of the request awaited under `request_id`, so it waits
    /// for the wire again and the next claim writes it under a fresh id;
    /// `false` for an id this route no longer awaits. A connection that ends
    /// hands back the requests it wrote with this, so a read it was carrying
    /// never strands.
    pub(crate) fn release_awaited(&mut self, request_id: &str) -> bool {
        let Some(entry) = self
            .entries
            .iter_mut()
            .find(|entry| entry.request_id.as_deref() == Some(request_id))
        else {
            return false;
        };
        entry.request_id = None;
        entry.claimed_at = None;
        true
    }

    /// Removes and returns the waiting requests — those not on the wire yet —
    /// that `answerable` accepts, in the order they were queued. An awaited
    /// request is never touched: its answer is still on its way to it.
    pub(crate) fn take_waiting(
        &mut self,
        mut answerable: impl FnMut(&Request) -> bool,
    ) -> Vec<Request> {
        let mut taken = Vec::new();
        let mut waiting = Vec::with_capacity(self.entries.len());
        for entry in self.entries.drain(..) {
            if entry.request_id.is_none() && answerable(&entry.request) {
                taken.push(entry.request);
            } else {
                waiting.push(entry);
            }
        }
        self.entries = waiting;
        taken
    }

    /// Removes and returns the awaited request once it has waited `timeout` or
    /// longer: its answer can no longer come, and the route's wire slot must be
    /// freed for the requests queued behind it.
    pub(crate) fn take_expired(
        &mut self,
        now: Instant,
        timeout: Duration,
    ) -> Option<OutboundSlot<Request>> {
        let index = self.entries.iter().position(|entry| {
            entry
                .claimed_at
                .is_some_and(|claimed_at| now.saturating_duration_since(claimed_at) >= timeout)
        })?;
        let slot = self.entries.remove(index);
        Some(OutboundSlot {
            request_id: slot.request_id?,
            request: slot.request,
        })
    }

    /// Removes and returns the request awaited under `request_id`; `None` for an
    /// id this route no longer waits for, which the caller ignores.
    pub(crate) fn take_awaited(&mut self, request_id: &str) -> Option<Request> {
        let index = self
            .entries
            .iter()
            .position(|entry| entry.request_id.as_deref() == Some(request_id))?;
        Some(self.entries.remove(index).request)
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
        self.last_claim_followed_feed = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMEOUT: Duration = Duration::from_secs(150);

    /// The suffix a test key names the live feed it follows with.
    const LIVE_SUFFIX: &str = "-live";

    /// A route that only names its keys: enough to tell queued entries apart.
    #[derive(Debug, Clone, PartialEq, Eq)]
    struct NamedRequest {
        key: &'static str,
    }

    impl KeyedRoute for NamedRequest {
        const MAX_KEYS: usize = 4;
        const ID_PREFIX: &'static str = "rust-test-";

        fn key(&self) -> &str {
            self.key
        }

        fn follows_feed(&self) -> bool {
            self.key.ends_with(LIVE_SUFFIX)
        }
    }

    fn request(key: &'static str) -> NamedRequest {
        NamedRequest { key }
    }

    fn slots_with(keys: &[&'static str]) -> LatestPerKeySlots<NamedRequest> {
        let mut slots = LatestPerKeySlots::default();
        for key in keys {
            slots.queue(request(key));
        }
        slots
    }

    #[test]
    fn the_single_flight_claim_takes_the_oldest_entry_and_then_waits_for_it() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["oldest", "newer"]);

        let first = slots
            .claim_next(&next_request_id, now)
            .expect("the oldest request goes out");
        assert_eq!(first.request.key, "oldest");
        assert!(first.request_id.starts_with("rust-test-"));
        assert!(slots.is_awaited());

        assert!(
            slots.claim_next(&next_request_id, now).is_none(),
            "nothing more goes out while the first awaits its answer"
        );

        let answered = slots.take_awaited(&first.request_id).expect("awaited");
        assert_eq!(answered.key, "oldest");
        let second = slots
            .claim_next(&next_request_id, now)
            .expect("the next request follows the answer");
        assert_eq!(second.request.key, "newer");
        assert_ne!(first.request_id, second.request_id);
    }

    #[test]
    fn replacing_the_awaited_key_frees_the_slot_for_the_request_it_queued() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["chart-footprint"]);

        let replaced = slots
            .claim_next(&next_request_id, now)
            .expect("the window read goes out");
        slots.queue(request("chart-footprint"));

        assert!(
            slots.take_awaited(&replaced.request_id).is_none(),
            "the replaced request is no longer awaited"
        );
        let current = slots
            .claim_next(&next_request_id, now)
            .expect("the replacement finds the slot free");
        assert_eq!(current.request.key, "chart-footprint");
        assert_ne!(current.request_id, replaced.request_id);
        assert!(
            slots.claim_next(&next_request_id, now).is_none(),
            "the replacement is the one awaited now"
        );
    }

    #[test]
    fn a_request_awaited_past_the_timeout_expires_and_not_before() {
        let next_request_id = AtomicU64::new(1);
        let claimed_at = Instant::now();
        let mut slots = slots_with(&["chart-footprint"]);
        let awaited = slots
            .claim_next(&next_request_id, claimed_at)
            .expect("claimed for the wire");

        assert!(
            slots
                .take_expired(claimed_at + TIMEOUT - Duration::from_secs(1), TIMEOUT)
                .is_none(),
            "a request inside the timeout keeps its slot"
        );
        assert!(slots.is_awaited());

        let expired = slots
            .take_expired(claimed_at + TIMEOUT, TIMEOUT)
            .expect("a request past the timeout expires");
        assert_eq!(expired.request_id, awaited.request_id);
        assert_eq!(expired.request.key, "chart-footprint");
        assert!(
            !slots.is_awaited(),
            "the expired request frees the slot it held"
        );
    }

    #[test]
    fn a_waiting_live_request_goes_before_an_older_one() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk", "tail-live"]);

        let claimed = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out");
        assert_eq!(
            claimed.request.key, "tail-live",
            "a request that follows the live feed goes before an older waiting one"
        );
    }

    #[test]
    fn a_waiting_request_goes_before_a_second_live_claim_in_a_row() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk", "tail-live"]);

        let live = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out");
        assert_eq!(live.request.key, "tail-live");
        slots
            .take_awaited(&live.request_id)
            .expect("the live tail was awaited");
        slots.queue(request("tail-live"));

        let walk = slots
            .claim_next(&next_request_id, now)
            .expect("the waiting work goes out");
        assert_eq!(
            walk.request.key, "walk",
            "the live tail does not go twice in a row while other work waits"
        );
        slots
            .take_awaited(&walk.request_id)
            .expect("the waiting work was awaited");

        let live_again = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out again");
        assert_eq!(
            live_again.request.key, "tail-live",
            "the live tail follows the work it let go before it"
        );
    }

    #[test]
    fn a_live_request_alone_is_claimed_again_after_its_answer() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["tail-live"]);

        let live = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out");
        slots
            .take_awaited(&live.request_id)
            .expect("the live tail was awaited");
        slots.queue(request("tail-live"));

        let live_again = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out again");
        assert_eq!(
            live_again.request.key, "tail-live",
            "a live tail with no other work waiting follows its own answer"
        );
    }

    #[test]
    fn a_lane_claims_only_its_own_requests_and_keeps_its_own_slot() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk", "tail-live"]);

        let history = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("the lane that does not follow the feed claims its own request");
        assert_eq!(history.request.key, "walk");
        assert!(slots.is_awaited_where(|request| !request.follows_feed()));
        assert!(!slots.is_awaited_where(|request| request.follows_feed()));
        assert!(
            slots.is_awaited(),
            "the single-lane form sees every awaited entry"
        );

        let live = slots
            .claim_next_where(&next_request_id, now, |request| request.follows_feed())
            .expect("the live lane claims its own request while the other one is in flight");
        assert_eq!(live.request.key, "tail-live");
        assert!(slots.is_awaited_where(|request| request.follows_feed()));
        assert!(
            slots.claim_next(&next_request_id, now).is_none(),
            "the single-lane form waits for every entry"
        );
    }

    #[test]
    fn a_lane_waits_for_its_own_awaited_request_while_the_other_lane_moves() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["first", "second", "tail-live"]);

        let first = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("the oldest request of the lane goes out");
        assert_eq!(first.request.key, "first");
        assert!(
            slots
                .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
                .is_none(),
            "a second request of the lane waits for the first answer"
        );

        let live = slots
            .claim_next_where(&next_request_id, now, |request| request.follows_feed())
            .expect("the other lane is not blocked by the first lane's request");
        assert_eq!(live.request.key, "tail-live");

        slots
            .take_awaited(&first.request_id)
            .expect("the lane's request was awaited");
        let second = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("the lane moves once its answer arrived");
        assert_eq!(second.request.key, "second");
    }

    #[test]
    fn the_awaited_ids_of_a_lane_are_the_ids_of_its_requests_on_the_wire() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk", "still-queued", "tail-live"]);

        let history = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("the history lane's request goes out");
        assert_eq!(
            slots.awaited_ids_where(|request| !request.follows_feed()),
            vec![history.request_id.clone()],
            "a request that still waits for the wire names no id"
        );
        assert!(slots
            .awaited_ids_where(|request| request.follows_feed())
            .is_empty());

        let live = slots
            .claim_next_where(&next_request_id, now, |request| request.follows_feed())
            .expect("the live lane's request goes out");
        assert_eq!(
            slots.awaited_ids_where(|request| request.follows_feed()),
            vec![live.request_id.clone()]
        );

        slots
            .take_awaited(&history.request_id)
            .expect("the history lane's request was awaited");
        assert!(
            slots
                .awaited_ids_where(|request| !request.follows_feed())
                .is_empty(),
            "an answered request names no id"
        );
        assert_eq!(
            slots.awaited_ids_where(|request| request.follows_feed()),
            vec![live.request_id],
            "the other lane keeps its own awaited id"
        );
    }

    #[test]
    fn releasing_an_awaited_request_lets_its_lane_write_it_again() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk"]);

        let sent = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("claimed for the wire");
        assert!(slots.awaits(&sent.request_id));
        assert!(!slots.awaits("rust-test-unknown"));

        assert!(slots.release_awaited(&sent.request_id));
        assert!(
            !slots.is_awaited_where(|_| true),
            "the handed-back request no longer holds the slot"
        );
        assert!(
            !slots.release_awaited(&sent.request_id),
            "a request is released once"
        );

        let again = slots
            .claim_next_where(&next_request_id, now, |request| !request.follows_feed())
            .expect("the handed-back request goes out again");
        assert_eq!(again.request.key, "walk");
        assert_eq!(
            again.request, sent.request,
            "the handed-back request keeps what it asked for"
        );
        assert_ne!(
            again.request_id, sent.request_id,
            "the second write stamps a fresh id"
        );
    }

    #[test]
    fn taking_the_waiting_requests_an_answer_accepts_leaves_the_awaited_and_the_rest() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["tail-live"]);
        let awaited = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out");
        slots.queue(request("other-live"));
        slots.queue(request("walk"));
        slots.queue(request("second-live"));

        let taken = slots.take_waiting(|request| request.follows_feed());

        assert_eq!(
            taken,
            vec![request("other-live"), request("second-live")],
            "the waiting live requests go, in the order they were queued"
        );
        assert!(
            slots.is_awaited(),
            "the live request on the wire keeps its slot"
        );
        assert_eq!(
            slots.take_awaited(&awaited.request_id),
            Some(request("tail-live"))
        );
        let waiting = slots
            .claim_next(&next_request_id, now)
            .expect("the refused request keeps waiting");
        assert_eq!(waiting.request.key, "walk");
    }
}
