//! Keeps an open Fixed Range Volume Profile live between full loads.
//!
//! A live profile is seeded from a finished tick profile of a range that is
//! still open. After each accepted quote of the chart symbol the bridge reads
//! only the ticks after the profile's edge, up to the quote's millisecond and
//! never past the range end, under the reserved [`PROFILE_LIVE_KEY`], at most
//! once per [`LIVE_READ_INTERVAL`] and one read at a time. Each answered page
//! is folded into the kept price counts and published as
//! [`TICK_PROFILE_LIVE_EVENT`]. A page it cannot fold ends the live profile,
//! so the frontend's periodic full reload takes over. Bar-sourced profiles are
//! never live: their bid/ask series are down/up bar volume, not quote sides.

use super::{
    bridge_emit, cached_tick_size, log_warn, profile_result, queue_indicator_ticks, BridgeEvents,
    BridgeState, IndicatorTicksRequest, TickHistorySnapshot, TickProfileRequest, TickProfileResult,
    MAX_PROFILE_PRICES,
};

use rust_decimal::Decimal;
use std::sync::{Arc, MutexGuard};
use std::time::{Duration, Instant};
use trading_core::protocol::MarketTick;
use trading_core::volume_profile::{FixedRangeProfileAccumulator, Tick, TickRange};

/// Reserved request key of the incremental reads that keep a profile live.
pub(crate) const PROFILE_LIVE_KEY: &str = "profile-live";

/// Event carrying a freshly folded live profile to the frontend.
pub(crate) const TICK_PROFILE_LIVE_EVENT: &str = "tick-profile-live";

/// Quiet period before the same live profile reads the tape again.
pub(crate) const LIVE_READ_INTERVAL: Duration = Duration::from_millis(250);

/// Largest distinct-price count kept live: every live result recomputes the
/// whole histogram under the session gate, so a profile with more distinct
/// prices stays on the periodic reload.
pub(crate) const MAX_LIVE_PROFILE_PRICES: usize = 50_000;

/// What the frontend asked to keep live: the request window plus the range's
/// own end, which decides when the reads stop.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LiveTarget {
    pub(crate) symbol: String,
    pub(crate) from_ms: i64,
    pub(crate) to_ms: i64,
    pub(crate) live_until_ms: i64,
}

impl LiveTarget {
    fn matches(&self, request: &TickProfileRequest) -> bool {
        self.symbol == request.wire.symbol
            && self.from_ms == request.wire.from_ms
            && self.to_ms == request.wire.to_ms
    }
}

/// The counts of one open profile, advanced page by page from `edge_ms` to
/// the range end.
#[derive(Debug)]
pub(crate) struct LiveProfile {
    request: TickProfileRequest,
    live_until_ms: i64,
    edge_ms: i64,
    counts: FixedRangeProfileAccumulator,
    complete: bool,
    in_flight: Option<TickRange>,
    next_read_at: Option<Instant>,
}

impl LiveProfile {
    /// Seeds a live profile from a finished profile of the same range: the
    /// kept counts reach `request.wire.to_ms`, so the first read starts there.
    pub(crate) fn new(
        request: TickProfileRequest,
        live_until_ms: i64,
        counts: FixedRangeProfileAccumulator,
        complete: bool,
    ) -> Self {
        Self {
            edge_ms: request.wire.to_ms,
            request,
            live_until_ms,
            counts,
            complete,
            in_flight: None,
            next_read_at: None,
        }
    }

    /// The ticks to read next, or `None` while a page is in flight, before the
    /// quiet period elapsed, or when the quote brought no new time.
    pub(crate) fn next_read(&mut self, quote_time_ms: i64, now: Instant) -> Option<TickRange> {
        if self.in_flight.is_some() {
            return None;
        }
        if matches!(self.next_read_at, Some(due) if now < due) {
            return None;
        }
        let end_ms = quote_time_ms.min(self.live_until_ms);
        if end_ms <= self.edge_ms {
            return None;
        }
        let range = TickRange {
            start_ms: self.edge_ms,
            end_ms,
        };
        self.in_flight = Some(range);
        self.next_read_at = Some(now + LIVE_READ_INTERVAL);
        Some(range)
    }

    /// Folds an answered page into the kept counts.
    pub(crate) fn fold(&mut self, snapshot: &TickHistorySnapshot) -> LiveFold {
        let Some(range) = self.in_flight else {
            return LiveFold::Stale;
        };
        if snapshot.symbol != self.request.wire.symbol
            || snapshot.from_ms != range.start_ms
            || snapshot.to_ms != range.end_ms
        {
            return LiveFold::Stale;
        }
        self.in_flight = None;
        let Some((ticks, edge_ms)) = page_advance(snapshot) else {
            return LiveFold::Ended;
        };
        if push_counts(&mut self.counts, ticks).is_err() {
            return LiveFold::Ended;
        }
        self.edge_ms = edge_ms;
        if self.edge_ms >= self.live_until_ms {
            LiveFold::Closed
        } else {
            LiveFold::Folded
        }
    }

    /// Forgets the page in flight so the next quote can ask for it again; the
    /// quiet period still applies.
    pub(crate) fn abandon_read(&mut self) {
        self.in_flight = None;
    }

    /// The oldest instant the profile's next read may ask for: the edge the
    /// counts it kept reached.
    pub(crate) fn live_edge_ms(&self) -> Option<i64> {
        Some(self.edge_ms)
    }

    /// The histogram the frontend receives, on the grid step a full reload of
    /// the range would use.
    pub(crate) fn result(&self, cached_tick_size: Option<Decimal>) -> TickProfileResult {
        let tick_size = cached_tick_size.unwrap_or_else(|| self.counts.inferred_tick_size());
        let config = self.request.config(tick_size);
        profile_result(
            self.request.wire.symbol.clone(),
            self.request.wire.from_ms,
            self.edge_ms,
            self.complete,
            self.counts.calculate(&config),
        )
    }
}

/// The live profile of the chart symbol and the window it was asked for.
#[derive(Debug, Default)]
pub(crate) struct LiveProfileSlot {
    target: Option<LiveTarget>,
    live: Option<LiveProfile>,
}

/// What folding a page did to a live profile.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum LiveFold {
    /// The page belongs to no read of this profile; nothing changed.
    Stale,
    /// The page advanced the edge and the range is still open.
    Folded,
    /// The page reached the range end; the profile is finished.
    Closed,
    /// The page could not be folded; the profile must be dropped.
    Ended,
}

/// Price counts of a whole seed profile, `None` on any tick the accumulator
/// rejects.
pub(crate) fn live_counts_from_snapshot(
    snapshot: &TickHistorySnapshot,
) -> Option<FixedRangeProfileAccumulator> {
    let mut counts = FixedRangeProfileAccumulator::new(MAX_PROFILE_PRICES);
    push_counts(&mut counts, &snapshot.ticks).ok()?;
    Some(counts)
}

/// The counts a finished profile of a live window hands over, with whether
/// that profile counted every tick of the window.
#[derive(Debug)]
pub(crate) struct LiveSeed {
    counts: FixedRangeProfileAccumulator,
    complete: bool,
}

impl LiveSeed {
    /// The seed of a streamed profile: its page set kept the whole window's
    /// counts, so they are taken as they are.
    pub(crate) fn from_counts(counts: FixedRangeProfileAccumulator, complete: bool) -> Self {
        Self { counts, complete }
    }

    /// The seed of a raw profile: its ticks are folded once, `None` when one
    /// of them is not a number.
    pub(crate) fn from_snapshot(snapshot: &TickHistorySnapshot) -> Option<Self> {
        Some(Self {
            counts: live_counts_from_snapshot(snapshot)?,
            complete: snapshot.complete,
        })
    }
}

/// Replaces the live target of `state` and drops the profile a previous
/// request left behind, since a new request supersedes it.
pub(crate) fn target_live_profile(state: &BridgeState, target: Option<LiveTarget>) {
    let mut slot = live_slot(state);
    slot.target = target;
    slot.live = None;
}

/// Stops following the chart symbol until a new target arrives.
pub(crate) fn drop_live_profile(state: &BridgeState) {
    target_live_profile(state, None);
}

/// Whether the frontend asked to keep this request's window live.
pub(crate) fn wants_live_profile(state: &BridgeState, request: &TickProfileRequest) -> bool {
    match live_slot(state).target.as_ref() {
        Some(target) => target.matches(request),
        None => false,
    }
}

/// Starts the live profile of a finished profile of an open range: only for
/// the window the frontend asked for, and only while the histogram is small
/// enough to be recomputed under the session gate. A missing seed leaves
/// nothing live.
pub(crate) fn start_live_profile(
    state: &BridgeState,
    request: &TickProfileRequest,
    seed: Option<LiveSeed>,
) {
    let Some(seed) = seed else {
        return;
    };
    let mut slot = live_slot(state);
    let Some(target) = slot.target.as_ref() else {
        return;
    };
    if !target.matches(request) || target.live_until_ms <= request.wire.to_ms {
        return;
    }
    let live_until_ms = target.live_until_ms;
    if seed.counts.price_count() > MAX_LIVE_PROFILE_PRICES {
        return;
    }
    slot.live = Some(LiveProfile::new(
        request.clone(),
        live_until_ms,
        seed.counts,
        seed.complete,
    ));
}

/// Asks for the ticks a new quote brought when the live profile is due for
/// them.
pub(crate) fn follow_profile_quote(state: &BridgeState, quote_time_ms: i64) {
    let Some((symbol, range)) = next_live_read(state, quote_time_ms) else {
        return;
    };
    let bound = live_read_bound(state);
    let request = IndicatorTicksRequest::build(
        PROFILE_LIVE_KEY.to_owned(),
        symbol.clone(),
        range.start_ms,
        range.end_ms,
        bound,
        bound,
    );
    match request {
        Ok(request) => queue_indicator_ticks(state, request),
        Err(reason) => {
            log_warn(&format!(
                "live profile read for {symbol} rejected: {reason}"
            ));
            drop_live_profile(state);
        }
    }
}

/// Folds an answered live page into the kept counts and publishes it. Returns
/// whether `key` belonged to the live profile at all.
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
    let published = {
        let mut slot = live_slot(state);
        let Some(live) = slot.live.as_mut() else {
            return true;
        };
        let fold = live.fold(snapshot);
        let published = match fold {
            LiveFold::Stale | LiveFold::Ended => None,
            LiveFold::Folded | LiveFold::Closed => Some(live.result(cached)),
        };
        if fold == LiveFold::Ended {
            log_warn(&format!(
                "live profile cannot fold {} page {}..{}",
                snapshot.symbol, snapshot.from_ms, snapshot.to_ms
            ));
        }
        if matches!(fold, LiveFold::Closed | LiveFold::Ended) {
            slot.live = None;
        }
        published
    };
    if let Some(result) = published {
        bridge_emit(events, TICK_PROFILE_LIVE_EVENT, result);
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
    if let Some(live) = live_slot(state).live.as_mut() {
        live.abandon_read();
    }
    true
}

/// The oldest instant the open profile's live read may still ask for, while a
/// profile is live.
pub(crate) fn profile_live_edge(state: &BridgeState) -> Option<i64> {
    live_slot(state).live.as_ref()?.live_edge_ms()
}

/// The ticks of `quote_time_ms` the live profile waits for, with the symbol
/// its request names.
fn next_live_read(state: &BridgeState, quote_time_ms: i64) -> Option<(String, TickRange)> {
    let mut slot = live_slot(state);
    let live = slot.live.as_mut()?;
    let symbol = live.request.wire.symbol.clone();
    live.next_read(quote_time_ms, Instant::now())
        .map(|range| (symbol, range))
}

/// The largest page the transfer limits accept, which also bounds one read.
fn live_read_bound(state: &BridgeState) -> u32 {
    let transfer_limits = state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned");
    transfer_limits.max_ticks_per_page
}

/// The ticks a page contributes and the edge it moves the profile to. An
/// incomplete page is the oldest prefix of its range, so only the ticks before
/// its last millisecond are final; `None` when the page cannot move the edge
/// (no ticks, or every tick inside the page's first millisecond).
fn page_advance(snapshot: &TickHistorySnapshot) -> Option<(&[MarketTick], i64)> {
    if snapshot.complete {
        return Some((&snapshot.ticks, snapshot.to_ms));
    }
    let last_ms = snapshot.ticks.last()?.time_ms;
    let final_ticks = snapshot
        .ticks
        .iter()
        .take_while(|tick| tick.time_ms < last_ms)
        .count();
    if final_ticks == 0 {
        return None;
    }
    Some((&snapshot.ticks[..final_ticks], last_ms))
}

fn push_counts(
    counts: &mut FixedRangeProfileAccumulator,
    ticks: &[MarketTick],
) -> Result<(), &'static str> {
    for tick in ticks {
        counts.push(&profile_tick(tick).ok_or("invalid tick price")?)?;
    }
    Ok(())
}

/// The accumulator's view of a wire tick, `None` when its bid or ask is not a number.
pub(crate) fn profile_tick(tick: &MarketTick) -> Option<Tick> {
    Some(Tick {
        time_millis: tick.time_ms,
        bid: tick.bid.parse().ok()?,
        ask: tick.ask.parse().ok()?,
        flags: tick.flags,
    })
}

fn live_slot(state: &BridgeState) -> MutexGuard<'_, LiveProfileSlot> {
    state
        .profile_live
        .lock()
        .expect("live profile mutex poisoned")
}

#[cfg(test)]
mod tests {
    use super::super::{
        profile_result, BridgeState, ProfileSettings, TickHistoryRequest, TickProfileRequest,
    };
    use super::*;
    use trading_core::volume_profile::{self, TICK_FLAG_ASK, TICK_FLAG_BID};

    const SYMBOL: &str = "NAS100";
    const RANGE_FROM_MS: i64 = 1_000;
    const RANGE_TO_MS: i64 = 2_000;
    const LIVE_UNTIL_MS: i64 = 5_000;
    const BID_AND_ASK_CHANGED: u32 = TICK_FLAG_BID | TICK_FLAG_ASK;
    const BID_CHANGED: u32 = TICK_FLAG_BID;

    fn quote(time_ms: i64, bid: &str, ask: &str, flags: u32) -> MarketTick {
        MarketTick {
            time_ms,
            bid: bid.to_owned(),
            ask: ask.to_owned(),
            last: bid.to_owned(),
            volume: 1,
            volume_real: "1".to_owned(),
            flags,
        }
    }

    fn request() -> TickProfileRequest {
        TickProfileRequest {
            wire: TickHistoryRequest {
                symbol: SYMBOL.to_owned(),
                from_ms: RANGE_FROM_MS,
                to_ms: RANGE_TO_MS,
                max_ticks: 500,
            },
            settings: ProfileSettings::default(),
        }
    }

    fn seed_range() -> TickRange {
        TickRange {
            start_ms: RANGE_FROM_MS,
            end_ms: RANGE_TO_MS,
        }
    }

    fn snapshot(range: TickRange, complete: bool, ticks: Vec<MarketTick>) -> TickHistorySnapshot {
        TickHistorySnapshot {
            request_id: PROFILE_LIVE_KEY.to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms: range.start_ms,
            to_ms: range.end_ms,
            tick_size: "0.5".to_owned(),
            complete,
            ticks,
        }
    }

    fn seed_ticks() -> Vec<MarketTick> {
        vec![
            quote(1_100, "100.0", "100.5", BID_AND_ASK_CHANGED),
            quote(1_500, "101.0", "101.5", BID_CHANGED),
        ]
    }

    /// Quotes after the seed profile's edge, up to 2_500.
    fn later_ticks() -> Vec<MarketTick> {
        vec![
            quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
            quote(2_400, "102.5", "103.0", BID_CHANGED),
        ]
    }

    /// Quotes an incomplete page settles before the next millisecond starts.
    fn final_ticks() -> Vec<MarketTick> {
        vec![
            quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
            quote(2_100, "102.0", "102.5", BID_CHANGED),
        ]
    }

    /// The same quotes as [`final_ticks`] plus one the page must not settle.
    fn incomplete_page_ticks() -> Vec<MarketTick> {
        final_ticks()
            .into_iter()
            .chain(vec![quote(2_400, "102.5", "103.0", BID_AND_ASK_CHANGED)])
            .collect()
    }

    fn seed_counts() -> FixedRangeProfileAccumulator {
        live_counts_from_snapshot(&snapshot(seed_range(), true, seed_ticks())).expect("seed counts")
    }

    fn live_profile() -> LiveProfile {
        LiveProfile::new(request(), LIVE_UNTIL_MS, seed_counts(), false)
    }

    fn serialized(profile: &TickProfileResult) -> serde_json::Value {
        serde_json::to_value(profile).expect("serialized profile")
    }

    /// The profile a full reload of `ticks` up to `end_ms` would publish.
    fn expected_profile(ticks: Vec<MarketTick>, end_ms: i64) -> serde_json::Value {
        let profile_ticks = ticks.iter().filter_map(profile_tick).collect::<Vec<_>>();
        let all_counts = live_counts_from_snapshot(&snapshot(seed_range(), true, ticks))
            .expect("counts of the expected profile");
        let config = request().config(all_counts.inferred_tick_size());
        serialized(&profile_result(
            SYMBOL.to_owned(),
            RANGE_FROM_MS,
            end_ms,
            false,
            volume_profile::calculate_fixed_range_profile(&config, &profile_ticks),
        ))
    }

    #[test]
    fn read_follows_the_edge_once_per_interval_after_the_page_arrived() {
        let mut live = live_profile();
        let started = Instant::now();
        let range = TickRange {
            start_ms: RANGE_TO_MS,
            end_ms: 2_300,
        };
        assert_eq!(live.next_read(2_300, started), Some(range));
        assert_eq!(live.next_read(2_400, started), None, "read in flight");

        let page = vec![quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED)];
        assert_eq!(live.fold(&snapshot(range, true, page)), LiveFold::Folded);

        let too_soon = started + LIVE_READ_INTERVAL / 2;
        assert_eq!(
            live.next_read(2_600, too_soon),
            None,
            "interval not elapsed"
        );
        assert_eq!(
            live.next_read(2_600, started + LIVE_READ_INTERVAL),
            Some(TickRange {
                start_ms: 2_300,
                end_ms: 2_600,
            })
        );
    }

    #[test]
    fn read_stops_at_the_live_end_and_at_the_edge() {
        let now = Instant::now();
        let mut capped = live_profile();
        assert_eq!(
            capped.next_read(LIVE_UNTIL_MS + 60_000, now),
            Some(TickRange {
                start_ms: RANGE_TO_MS,
                end_ms: LIVE_UNTIL_MS,
            })
        );
        assert_eq!(
            live_profile().next_read(RANGE_TO_MS, now),
            None,
            "at the edge"
        );
        assert_eq!(
            live_profile().next_read(RANGE_TO_MS - 1, now),
            None,
            "below edge"
        );
    }

    #[test]
    fn complete_page_moves_the_edge_and_matches_a_full_calculation() {
        let mut live = live_profile();
        let range = live.next_read(2_500, Instant::now()).expect("read asked");
        assert_eq!(
            live.fold(&snapshot(range, true, later_ticks())),
            LiveFold::Folded
        );

        let all_ticks = seed_ticks()
            .into_iter()
            .chain(later_ticks())
            .collect::<Vec<_>>();
        assert_eq!(
            serialized(&live.result(None)),
            expected_profile(all_ticks, 2_500)
        );
    }

    #[test]
    fn incomplete_page_keeps_ticks_before_its_last_millisecond() {
        let mut live = live_profile();
        let started = Instant::now();
        let range = live.next_read(2_500, started).expect("read asked");
        let page = snapshot(range, false, incomplete_page_ticks());
        assert_eq!(live.fold(&page), LiveFold::Folded);

        let kept_ticks = seed_ticks()
            .into_iter()
            .chain(final_ticks())
            .collect::<Vec<_>>();
        assert_eq!(
            serialized(&live.result(None)),
            expected_profile(kept_ticks, 2_400)
        );
        assert_eq!(
            live.next_read(3_000, started + LIVE_READ_INTERVAL),
            Some(TickRange {
                start_ms: 2_400,
                end_ms: 3_000,
            })
        );
    }

    #[test]
    fn incomplete_page_inside_one_millisecond_ends_the_live_profile() {
        let mut live = live_profile();
        let range = live.next_read(2_500, Instant::now()).expect("read asked");
        let page = vec![
            quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
            quote(2_100, "102.5", "103.0", BID_AND_ASK_CHANGED),
        ];
        assert_eq!(live.fold(&snapshot(range, false, page)), LiveFold::Ended);
    }

    #[test]
    fn pages_of_another_read_are_stale() {
        let mut live = live_profile();
        let untouched = serialized(&live.result(None));
        assert_eq!(
            live.fold(&snapshot(seed_range(), true, seed_ticks())),
            LiveFold::Stale,
            "nothing in flight"
        );

        let range = live.next_read(2_500, Instant::now()).expect("read asked");
        let other_range = TickRange {
            start_ms: RANGE_TO_MS,
            end_ms: 2_600,
        };
        assert_eq!(
            live.fold(&snapshot(other_range, true, Vec::new())),
            LiveFold::Stale,
            "another range"
        );

        let mut foreign_symbol = snapshot(range, true, Vec::new());
        foreign_symbol.symbol = "GER40".to_owned();
        assert_eq!(
            live.fold(&foreign_symbol),
            LiveFold::Stale,
            "another symbol"
        );
        assert_eq!(serialized(&live.result(None)), untouched);

        let page = vec![quote(2_100, "102.0", "102.5", BID_CHANGED)];
        assert_eq!(
            live.fold(&snapshot(range, true, page)),
            LiveFold::Folded,
            "read kept"
        );
    }

    #[test]
    fn folding_to_the_live_end_closes_the_profile() {
        let mut live = live_profile();
        let range = live
            .next_read(LIVE_UNTIL_MS, Instant::now())
            .expect("read asked");
        let page = vec![quote(2_500, "102.0", "102.5", BID_AND_ASK_CHANGED)];
        assert_eq!(live.fold(&snapshot(range, true, page)), LiveFold::Closed);
    }

    #[test]
    fn abandoned_read_asks_for_the_same_range_after_the_interval() {
        let mut live = live_profile();
        let started = Instant::now();
        let range = live.next_read(2_500, started).expect("read asked");
        live.abandon_read();
        assert_eq!(
            live.next_read(2_500, started + LIVE_READ_INTERVAL),
            Some(range)
        );
    }

    #[test]
    fn live_profile_starts_only_for_a_matching_open_target() {
        let state = BridgeState::with_symbol_cache_path(None);
        let request = request();
        let target = LiveTarget {
            symbol: SYMBOL.to_owned(),
            from_ms: RANGE_FROM_MS,
            to_ms: RANGE_TO_MS,
            live_until_ms: LIVE_UNTIL_MS,
        };
        start_live_profile(
            &state,
            &request,
            Some(LiveSeed::from_counts(seed_counts(), false)),
        );
        assert!(live_slot(&state).live.is_none(), "no target asked");

        target_live_profile(&state, Some(target.clone()));
        assert!(wants_live_profile(&state, &request));
        start_live_profile(
            &state,
            &request,
            Some(LiveSeed::from_counts(seed_counts(), false)),
        );
        assert!(live_slot(&state).live.is_some());

        let mut closed_target = target.clone();
        closed_target.live_until_ms = RANGE_TO_MS;
        target_live_profile(&state, Some(closed_target));
        start_live_profile(
            &state,
            &request,
            Some(LiveSeed::from_counts(seed_counts(), false)),
        );
        assert!(live_slot(&state).live.is_none(), "the range already ended");

        let mut foreign_target = target.clone();
        foreign_target.symbol = "GER40".to_owned();
        target_live_profile(&state, Some(foreign_target));
        start_live_profile(
            &state,
            &request,
            Some(LiveSeed::from_counts(seed_counts(), false)),
        );
        assert!(!wants_live_profile(&state, &request));
        assert!(live_slot(&state).live.is_none(), "another symbol");

        target_live_profile(&state, Some(target));
        start_live_profile(
            &state,
            &request,
            Some(LiveSeed::from_counts(seed_counts(), false)),
        );
        target_live_profile(&state, None);
        assert!(!wants_live_profile(&state, &request));
        assert!(live_slot(&state).live.is_none(), "target cleared");
    }
}
