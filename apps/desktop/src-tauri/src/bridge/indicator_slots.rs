//! Bounded latest-per-key request slots shared by the desktop's read-only
//! indicator routes ([`super::indicator_series`], [`super::indicator_ticks`]):
//! one entry per caller key, ordered oldest first, and a newer request for a key
//! replaces the older one together with the response it still awaited.
//!
//! A route whose requests the history reader serves one at a time claims one
//! entry and asks for the next only once that one was answered or failed, letting
//! a feed-following request go before the other waiting ones but never twice in a
//! row while another one waits ([`LatestPerKeySlots::claim_next`]); the series
//! route, which the history reader serves several pages of at once, claims every
//! waiting entry ([`LatestPerKeySlots::claim_waiting`]).
//!
//! Each route keeps its slots apart from the chart's own slots and from the tick
//! profile's request, so a read can neither displace those requests nor be
//! consumed as one.
//!
//! The slots of the open charts are shared by what two charts ask for: a waiting
//! request that asks the same question as one a claim just put on the wire takes
//! that request's id and claim time ([`join_claimed_reads`]), so one write and
//! one answer serve both. Only a read that was already waiting when the request
//! was claimed may join it: it asked before the write went out, while a read
//! queued after the claim must be answered by data read after it. The answer of
//! an id — the page, the correlated error or the counted footprint page — reaches
//! every read that awaits it, on every open chart and also when two reads of one
//! chart await it ([`take_awaited_reads`], [`answer_every_read`]).

use super::{claim_for_session, BridgeState, Inbound, InboundOutcome};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        MutexGuard,
    },
    time::{Duration, Instant},
};

/// A request a read-only indicator route routes back by its caller key: the
/// answer arrives under an id family of the route, and the route keeps only a
/// bounded number of keys at once.
pub(crate) trait KeyedRoute: Clone {
    /// Keys this route keeps at once, queued or awaited; a request for a new key
    /// beyond the bound drops the oldest one.
    const MAX_KEYS: usize;
    /// Request-id family of the route. The history reader echoes it on the
    /// answer and on a correlated error, which is how a frame finds the key it
    /// answers.
    const ID_PREFIX: &'static str;
    /// The caller's routing key, echoed back unchanged on the answer.
    fn key(&self) -> &str;
    /// Whether `other` asks the same question, so one write and one answer serve
    /// both: only what goes on the wire counts, never the caller key or the chart
    /// that asked.
    fn asks_the_same(&self, other: &Self) -> bool;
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
        self.forget(request.key());
        if self.entries.len() >= Request::MAX_KEYS {
            self.entries.remove(0);
        }
        self.entries.push(Slot {
            request,
            request_id: None,
            claimed_at: None,
        });
    }

    /// Drops the queued or awaited request of `key`; an unknown key changes
    /// nothing.
    pub(crate) fn forget(&mut self, key: &str) {
        self.entries.retain(|entry| entry.request.key() != key);
    }

    /// Assigns an id to every queued request and returns them for the wire. The
    /// id is recorded before the write on purpose: a request queued for the same
    /// key meanwhile supersedes it, and its response then finds no id to answer.
    /// A route the EA serves several pages of at once keeps no claim time for
    /// them, so a read that joins one of them never expires.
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

    /// Claims the next waiting request for the wire and stamps the claim with
    /// `now`, or answers `None` while a request still awaits its answer: a route
    /// a peer serves one request at a time asks for nothing more until that
    /// answer arrives, or the awaited request fails.
    ///
    /// A request that follows the live feed goes before the other waiting ones,
    /// so the chart's forming tick bar is not held behind a queued history page,
    /// but never twice in a row while another one waits, so a live tail that
    /// re-queues after every answer starves no history page. Without a
    /// feed-following request waiting, the oldest goes first.
    pub(crate) fn claim_next(
        &mut self,
        next_request_id: &AtomicU64,
        now: Instant,
    ) -> Option<OutboundSlot<Request>> {
        if self.is_awaited() {
            return None;
        }
        let index = self.next_waiting_index()?;
        self.last_claim_followed_feed = self.entries[index].request.follows_feed();
        let entry = &mut self.entries[index];
        Some(stamp(entry, next_request_id, Some(now)))
    }

    /// The index of the entry the next claim takes: the oldest waiting one whose
    /// feed-following is the opposite of the request claimed last, so a
    /// feed-following request goes first and, once it went, the work waiting
    /// behind it follows; or else the oldest waiting one.
    fn next_waiting_index(&self) -> Option<usize> {
        let wanted_follows_feed = !self.last_claim_followed_feed;
        self.entries
            .iter()
            .position(|entry| {
                entry.request_id.is_none() && entry.request.follows_feed() == wanted_follows_feed
            })
            .or_else(|| {
                self.entries
                    .iter()
                    .position(|entry| entry.request_id.is_none())
            })
    }

    /// Whether one of the route's requests is written and still awaits its
    /// answer.
    pub(crate) fn is_awaited(&self) -> bool {
        self.entries.iter().any(|entry| entry.request_id.is_some())
    }

    /// Whether `request_id` is the id of one of the route's awaited requests.
    pub(crate) fn awaits(&self, request_id: &str) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.request_id.as_deref() == Some(request_id))
    }

    /// Joins every waiting request that asks the same question as one of the
    /// `claimed` requests, which a claim just put on the wire: it takes that
    /// request's id, so the same answer reaches both reads, and `claimed_at` for
    /// the routes that expire a claim, so on a route the EA serves one request at
    /// a time both expire together — `None` for a route it serves several
    /// requests of at once. Only an entry still waiting joins: a read queued
    /// after the claim asked after the write went out, so the answer of that
    /// write cannot serve it.
    fn join_claimed(&mut self, claimed: &[OutboundSlot<Request>], claimed_at: Option<Instant>) {
        for entry in self
            .entries
            .iter_mut()
            .filter(|entry| entry.request_id.is_none())
        {
            let Some(sent) = claimed
                .iter()
                .find(|sent| sent.request.asks_the_same(&entry.request))
            else {
                continue;
            };
            entry.request_id = Some(sent.request_id.clone());
            entry.claimed_at = claimed_at;
        }
    }

    /// Clears the claim of every request awaited under `request_id` — two reads
    /// and two charts may await one write — so they wait for the wire again and
    /// the next claim writes them under fresh ids; `false` for an id this route no
    /// longer awaits. A connection that ends hands back the requests it wrote with
    /// this, so a read it was carrying never strands.
    pub(crate) fn release_awaited(&mut self, request_id: &str) -> bool {
        let mut released = false;
        for entry in &mut self.entries {
            if entry.request_id.as_deref() != Some(request_id) {
                continue;
            }
            entry.request_id = None;
            entry.claimed_at = None;
            released = true;
        }
        released
    }

    /// Removes and returns the waiting requests — those not on the wire yet —
    /// that `answerable` accepts, in the order they were queued. An awaited
    /// request is never touched: its answer is still on its way to it.
    pub(crate) fn take_waiting(
        &mut self,
        mut answerable: impl FnMut(&Request) -> bool,
    ) -> Vec<Request> {
        self.take_entries(|entry| entry.request_id.is_none() && answerable(&entry.request))
    }

    /// Removes and returns every request awaited under `request_id`: two reads of
    /// one chart, and two charts, may await one write, and the same answer
    /// answers all of them. Empty for an id this route no longer awaits, which
    /// the caller ignores.
    pub(crate) fn take_awaited(&mut self, request_id: &str) -> Vec<Request> {
        self.take_entries(|entry| entry.request_id.as_deref() == Some(request_id))
    }

    /// The one request awaited under `request_id`, taken out of the slots, for a
    /// test whose route wrote and answered one read at a time: panics when more
    /// than one read awaited the id, and answers `None` for an id this route no
    /// longer awaits.
    #[cfg(test)]
    pub(crate) fn take_only_awaited(&mut self, request_id: &str) -> Option<Request> {
        let mut taken = self.take_awaited(request_id);
        assert!(
            taken.len() <= 1,
            "{request_id} was awaited by {} reads",
            taken.len()
        );
        taken.pop()
    }

    /// Splits the entries in two, returning the request of every entry `accepted`
    /// takes — waiting or awaited — and keeping the rest in the order they were
    /// queued.
    fn take_entries(&mut self, mut accepted: impl FnMut(&Slot<Request>) -> bool) -> Vec<Request> {
        let mut taken = Vec::new();
        let mut kept = Vec::with_capacity(self.entries.len());
        for entry in self.entries.drain(..) {
            if accepted(&entry) {
                taken.push(entry.request);
            } else {
                kept.push(entry);
            }
        }
        self.entries = kept;
        taken
    }

    /// Removes and returns one awaited request once it has waited `timeout` or
    /// longer: its answer can no longer come, and the route's wire slot must be
    /// freed for the requests queued behind it. The caller takes them until none
    /// is left, so a read that joined another's claim expires with it.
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

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
        self.last_claim_followed_feed = false;
    }
}

/// The slots of one route on one chart, as the sharing across open charts reaches
/// them.
type ChartSlots<'a, Route> = MutexGuard<'a, LatestPerKeySlots<Route>>;

/// Joins every open chart's waiting request to the `claimed` request of the same
/// route that asks the same question, so two charts asking it share one write
/// and one answer. Only a read that was already waiting when the request was
/// claimed joins: it asked before the write went out, so the answer the write
/// brings can serve it, while a read queued after the claim must be answered by
/// data read after it. One chart's slots are locked at a time.
pub(crate) fn join_claimed_reads<Route: KeyedRoute>(
    state: &BridgeState,
    slots: for<'a> fn(&'a BridgeState) -> ChartSlots<'a, Route>,
    claimed: &[OutboundSlot<Route>],
    claimed_at: Option<Instant>,
) {
    if claimed.is_empty() {
        return;
    }
    for chart in state.open_charts() {
        slots(&chart).join_claimed(claimed, claimed_at);
    }
}

/// Every read of every open chart that awaits `request_id`, taken out of its
/// chart's slots together with the chart that asked; empty when no chart awaits
/// it. Two reads of one chart may await one id and both are taken, because the
/// same answer reaches both.
pub(crate) fn take_awaited_reads<Route: KeyedRoute>(
    state: &BridgeState,
    request_id: &str,
    slots: for<'a> fn(&'a BridgeState) -> ChartSlots<'a, Route>,
) -> Vec<(BridgeState, Route)> {
    let mut reads = Vec::new();
    for chart in state.open_charts() {
        for request in slots(&chart).take_awaited(request_id) {
            reads.push((chart.clone(), request));
        }
    }
    reads
}

/// Answers every read `reads` holds, one read at a time, and answers the first
/// frame error one of them met; `Continue` once every read was answered, and
/// `None` when no read awaited the id. `answer` handles one read and answers the
/// error outcome it met, `None` when it could answer the read.
pub(crate) fn answer_every_read<Route>(
    reads: Vec<(BridgeState, Route)>,
    answer: impl Fn(BridgeState, Route) -> Option<InboundOutcome>,
) -> Option<InboundOutcome> {
    if reads.is_empty() {
        return None;
    }
    let mut failure = None;
    for (chart, request) in reads {
        // Every read is answered: the error one of them met must not hold the
        // others' answers back.
        let outcome = answer(chart, request);
        if failure.is_none() {
            failure = outcome;
        }
    }
    Some(failure.unwrap_or(InboundOutcome::Continue))
}

/// Ends every read of `slots`' route that awaits `request_id` — of every open
/// chart, and two reads of one chart with them — each under `fail`, and answers
/// that the frame was handled: a stale id, whose reads were answered or replaced,
/// ends nothing, which the caller ignores.
pub(crate) fn fail_awaited_reads<Route: KeyedRoute>(
    inbound: &Inbound<'_>,
    request_id: &str,
    slots: for<'a> fn(&'a BridgeState) -> ChartSlots<'a, Route>,
    fail: impl Fn(&BridgeState, Route),
) -> InboundOutcome {
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        for (chart, request) in take_awaited_reads(inbound.state, request_id, slots) {
            fail(&chart, request);
        }
    });
    InboundOutcome::Continue
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMEOUT: Duration = Duration::from_secs(150);

    /// The suffix a test key names the live feed it follows with.
    const LIVE_SUFFIX: &str = "-live";

    /// A route that names its keys and the page each read asks for: enough to
    /// tell queued entries apart and to let two reads of one page ask the same
    /// question.
    #[derive(Debug, Clone, PartialEq, Eq)]
    struct NamedRequest {
        key: &'static str,
        page: &'static str,
    }

    impl KeyedRoute for NamedRequest {
        const MAX_KEYS: usize = 4;
        const ID_PREFIX: &'static str = "rust-test-";

        fn key(&self) -> &str {
            self.key
        }

        fn asks_the_same(&self, other: &Self) -> bool {
            self.page == other.page
        }

        fn follows_feed(&self) -> bool {
            self.key.ends_with(LIVE_SUFFIX)
        }
    }

    /// A read of `page` under the caller key `key`.
    fn reading(key: &'static str, page: &'static str) -> NamedRequest {
        NamedRequest { key, page }
    }

    /// A read whose key names the page it asks for.
    fn request(key: &'static str) -> NamedRequest {
        reading(key, key)
    }

    fn slots_with(keys: &[&'static str]) -> LatestPerKeySlots<NamedRequest> {
        let mut slots = LatestPerKeySlots::default();
        for key in keys {
            slots.queue(request(key));
        }
        slots
    }

    /// The slots of one chart with `page` on the wire under `key`, claimed at
    /// `claimed_at`, and the request it went out as.
    fn slots_awaiting(
        key: &'static str,
        page: &'static str,
        claimed_at: Instant,
    ) -> (LatestPerKeySlots<NamedRequest>, OutboundSlot<NamedRequest>) {
        let mut slots = LatestPerKeySlots::default();
        slots.queue(reading(key, page));
        let claimed = slots
            .claim_next(&AtomicU64::new(1), claimed_at)
            .expect("the first read goes out");
        (slots, claimed)
    }

    /// The one request a route awaited under `request_id`, taken out of its slots.
    fn take_awaited_request(
        slots: &mut LatestPerKeySlots<NamedRequest>,
        request_id: &str,
    ) -> NamedRequest {
        slots
            .take_only_awaited(request_id)
            .expect("one read awaited the id")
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

        let answered = take_awaited_request(&mut slots, &first.request_id);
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
            slots.take_awaited(&replaced.request_id).is_empty(),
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
        take_awaited_request(&mut slots, &live.request_id);
        slots.queue(request("tail-live"));

        let walk = slots
            .claim_next(&next_request_id, now)
            .expect("the waiting work goes out");
        assert_eq!(
            walk.request.key, "walk",
            "the live tail does not go twice in a row while other work waits"
        );
        take_awaited_request(&mut slots, &walk.request_id);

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
        take_awaited_request(&mut slots, &live.request_id);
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
    fn a_live_request_and_another_one_share_the_one_slot() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk", "tail-live"]);

        let live = slots
            .claim_next(&next_request_id, now)
            .expect("the live tail goes out");
        assert_eq!(live.request.key, "tail-live");
        assert!(
            slots.claim_next(&next_request_id, now).is_none(),
            "nothing else goes out while the live tail awaits its answer"
        );

        take_awaited_request(&mut slots, &live.request_id);
        let walk = slots
            .claim_next(&next_request_id, now)
            .expect("the waiting work follows the live tail's answer");
        assert_eq!(walk.request.key, "walk");
    }

    #[test]
    fn releasing_an_awaited_request_lets_it_write_again() {
        let next_request_id = AtomicU64::new(1);
        let now = Instant::now();
        let mut slots = slots_with(&["walk"]);

        let sent = slots
            .claim_next(&next_request_id, now)
            .expect("claimed for the wire");
        assert!(slots.awaits(&sent.request_id));
        assert!(!slots.awaits("rust-test-unknown"));

        assert!(slots.release_awaited(&sent.request_id));
        assert!(
            !slots.is_awaited(),
            "the handed-back request no longer holds the slot"
        );
        assert!(
            !slots.release_awaited(&sent.request_id),
            "a request is released once"
        );

        let again = slots
            .claim_next(&next_request_id, now)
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
            take_awaited_request(&mut slots, &awaited.request_id),
            request("tail-live"),
            "the live request on the wire was the one awaited"
        );
        let waiting = slots
            .claim_next(&next_request_id, now)
            .expect("the refused request keeps waiting");
        assert_eq!(waiting.request.key, "walk");
    }

    #[test]
    fn a_waiting_request_that_asks_the_same_joins_the_claimed_id_and_time() {
        let claimed_at = Instant::now();
        let (_, claimed) = slots_awaiting("chart-first", "one-page", claimed_at);
        let mut waiting = LatestPerKeySlots::default();
        waiting.queue(reading("chart-second", "one-page"));

        waiting.join_claimed(std::slice::from_ref(&claimed), Some(claimed_at));

        assert!(
            waiting.awaits(&claimed.request_id),
            "the equal waiting read takes the id on the wire"
        );
        let expired = waiting
            .take_expired(claimed_at + TIMEOUT, TIMEOUT)
            .expect("the joined read expires with the claim it joined");
        assert_eq!(expired.request, reading("chart-second", "one-page"));
    }

    #[test]
    fn a_waiting_request_that_asks_another_question_keeps_waiting() {
        let claimed_at = Instant::now();
        let (_, claimed) = slots_awaiting("chart-first", "one-page", claimed_at);
        let mut waiting = LatestPerKeySlots::default();
        waiting.queue(reading("chart-second", "another-page"));

        waiting.join_claimed(std::slice::from_ref(&claimed), Some(claimed_at));

        assert!(
            !waiting.is_awaited(),
            "a read asking another question waits for a write of its own"
        );
        let sent = waiting
            .claim_next(&AtomicU64::new(1), claimed_at)
            .expect("the read goes out for itself");
        assert_eq!(sent.request, reading("chart-second", "another-page"));
    }

    #[test]
    fn an_equal_read_queued_after_the_claim_keeps_waiting_and_goes_out_for_itself() {
        let claimed_at = Instant::now();
        let (mut chart, claimed) = slots_awaiting("chart-first", "one-page", claimed_at);
        chart.join_claimed(std::slice::from_ref(&claimed), Some(claimed_at));
        chart.queue(reading("chart-second", "one-page"));

        let answered = chart.take_awaited(&claimed.request_id);
        assert_eq!(
            answered,
            vec![reading("chart-first", "one-page")],
            "the equal read queued after the claim did not join it"
        );
        let later = chart
            .claim_next(&AtomicU64::new(9), claimed_at)
            .expect("the read queued after the claim goes out for itself");
        assert_eq!(later.request, reading("chart-second", "one-page"));
        assert_ne!(
            later.request_id, claimed.request_id,
            "the read queued after the claim writes its own request"
        );
    }

    #[test]
    fn releasing_an_awaited_id_hands_back_every_read_that_holds_it() {
        let claimed_at = Instant::now();
        let (mut awaiting, claimed) = slots_awaiting("chart-first", "one-page", claimed_at);
        awaiting.queue(reading("chart-second", "one-page"));
        awaiting.join_claimed(std::slice::from_ref(&claimed), Some(claimed_at));
        assert!(
            awaiting.awaits(&claimed.request_id),
            "two reads of one chart join the same write"
        );

        assert!(awaiting.release_awaited(&claimed.request_id));

        assert!(
            !awaiting.is_awaited(),
            "no read holds the id after the release"
        );
        assert!(
            !awaiting.release_awaited(&claimed.request_id),
            "the id is released once"
        );
        let rewrites = awaiting.claim_waiting(&AtomicU64::new(1));
        assert_eq!(
            rewrites
                .iter()
                .map(|written| written.request.key)
                .collect::<Vec<_>>(),
            vec!["chart-first", "chart-second"],
            "both reads are written again"
        );
    }
}
