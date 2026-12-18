//! Live volume profile windows advanced from shared tick history reads.
//!
//! Windows in a slot share one history read per interval because their ranges
//! overlap: one request from the oldest profile edge to the latest live end
//! advances them together without issuing overlapping history requests. A
//! window whose edge falls outside the page waits for a read that covers its
//! edge, because folding a page that does not begin at that edge would skip
//! ticks.

use super::{
    log_warn, profile_result, TickHistorySnapshot, TickProfileRequest, TickProfileResult,
    MAX_PROFILE_PRICES,
};
use rust_decimal::Decimal;
use serde::Serialize;
use std::time::{Duration, Instant};
use trading_core::protocol::MarketTick;
use trading_core::volume_profile::{FixedRangeProfileAccumulator, Tick, TickRange};

/// The quiet period between two live profile reads.
pub(crate) const LIVE_READ_INTERVAL: Duration = Duration::from_millis(250);

/// Why 4: the calculation holds the session gate, so it may use at most a fifth of the time.
pub(crate) const LIVE_CALCULATION_REST_FACTOR: u32 = 4;

/// One open live window: its target key, its request and when it stops being live.
#[derive(Debug, Clone)]
pub(crate) struct LiveTarget {
    pub(crate) key: String,
    pub(crate) request: TickProfileRequest,
    pub(crate) live_until_ms: i64,
}

impl LiveTarget {
    /// Whether `request` addresses the same window; `max_ticks` may change on a retry.
    fn matches_request(&self, request: &TickProfileRequest) -> bool {
        self.request.wire.symbol == request.wire.symbol
            && self.request.wire.from_ms == request.wire.from_ms
            && self.request.wire.to_ms == request.wire.to_ms
            && self.request.settings == request.settings
    }
}

/// The history read in flight: the symbol and the page it asks for.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LiveRead {
    pub(crate) symbol: String,
    pub(crate) range: TickRange,
}

impl Eq for LiveRead {}

/// One live window's profile, as the frontend receives it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LiveProfileView {
    pub(crate) live_key: String,
    #[serde(flatten)]
    pub(crate) profile: TickProfileResult,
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
#[derive(Debug, Clone)]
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

#[derive(Debug)]
struct LiveWindow {
    target: LiveTarget,
    profile: Option<LiveProfile>,
}

#[derive(Debug)]
struct LiveProfile {
    request: TickProfileRequest,
    live_until_ms: i64,
    edge_ms: i64,
    counts: FixedRangeProfileAccumulator,
    complete: bool,
}

impl LiveProfile {
    fn new(request: TickProfileRequest, live_until_ms: i64, seed: &LiveSeed) -> Self {
        let edge_ms = request.wire.to_ms;
        Self {
            request,
            live_until_ms,
            edge_ms,
            counts: seed.counts.clone(),
            complete: seed.complete,
        }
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

    fn fold(&mut self, read: TickRange, ticks: &[MarketTick], page_edge_ms: i64) -> LiveFold {
        if self.edge_ms < read.start_ms || self.edge_ms >= page_edge_ms {
            return LiveFold::Waiting;
        }
        let end_ms = page_edge_ms.min(self.live_until_ms);
        let first = ticks.partition_point(|tick| tick.time_ms < self.edge_ms);
        let last = ticks.partition_point(|tick| tick.time_ms < end_ms);
        if push_counts(&mut self.counts, &ticks[first..last]).is_err() {
            return LiveFold::Ended;
        }
        self.edge_ms = end_ms;
        if self.edge_ms >= self.live_until_ms {
            LiveFold::Closed
        } else {
            LiveFold::Folded
        }
    }
}

#[derive(Debug)]
enum LiveFold {
    /// The page does not reach the window's edge yet.
    Waiting,
    /// The page moved the window on and a view is due.
    Folded,
    /// The window reached its live end.
    Closed,
    /// The window ends on a rejected tick.
    Ended,
}

/// The live windows of the bridge and the read they share.
#[derive(Debug, Default)]
pub(crate) struct LiveProfileSlot {
    windows: Vec<LiveWindow>,
    in_flight: Option<LiveRead>,
    next_read_at: Option<Instant>,
}

impl LiveProfileSlot {
    pub(crate) fn replace(&mut self, key: &str, target: Option<LiveTarget>) {
        self.release(key);
        let Some(target) = target else {
            return;
        };
        self.keep_symbol(&target.request.wire.symbol);
        self.windows.push(LiveWindow {
            target,
            profile: None,
        });
    }

    pub(crate) fn release(&mut self, key: &str) {
        self.windows
            .retain(|window| window.target.key.as_str() != key);
    }

    pub(crate) fn keep_symbol(&mut self, symbol: &str) {
        self.windows
            .retain(|window| window.target.request.wire.symbol.as_str() == symbol);
    }

    pub(crate) fn wants(&self, request: &TickProfileRequest) -> bool {
        self.windows
            .iter()
            .any(|window| window.target.matches_request(request))
    }

    /// The targets whose request `request` addresses, for the bar windows following them.
    pub(crate) fn targets_of(&self, request: &TickProfileRequest) -> Vec<LiveTarget> {
        self.windows
            .iter()
            .filter(|window| window.target.matches_request(request))
            .map(|window| window.target.clone())
            .collect()
    }

    pub(crate) fn seed(&mut self, request: &TickProfileRequest, seed: &LiveSeed) {
        for window in &mut self.windows {
            if !window.target.matches_request(request)
                || window.target.live_until_ms <= request.wire.to_ms
            {
                continue;
            }
            let window_request = window.target.request.clone();
            let live_until_ms = window.target.live_until_ms;
            window.profile = Some(LiveProfile::new(window_request, live_until_ms, seed));
        }
    }

    pub(crate) fn next_read(&mut self, quote_time_ms: i64, now: Instant) -> Option<LiveRead> {
        if self.in_flight.is_some() {
            return None;
        }
        if matches!(self.next_read_at, Some(next_read_at) if now < next_read_at) {
            return None;
        }
        let (symbol, start_ms, end_ms) = {
            let mut candidates = self.windows.iter().filter_map(|window| {
                let profile = window.profile.as_ref()?;
                (profile.edge_ms < quote_time_ms && profile.edge_ms < profile.live_until_ms)
                    .then_some((window.target.request.wire.symbol.as_str(), profile))
            });
            let (symbol, first_profile) = candidates.next()?;
            let mut start_ms = first_profile.edge_ms;
            let mut highest_live_until_ms = first_profile.live_until_ms;
            for (_, profile) in candidates {
                start_ms = start_ms.min(profile.edge_ms);
                highest_live_until_ms = highest_live_until_ms.max(profile.live_until_ms);
            }
            (
                symbol.to_owned(),
                start_ms,
                quote_time_ms.min(highest_live_until_ms),
            )
        };
        let read = LiveRead {
            symbol,
            range: TickRange { start_ms, end_ms },
        };
        self.in_flight = Some(read.clone());
        self.next_read_at = Some(now + LIVE_READ_INTERVAL);
        Some(read)
    }

    pub(crate) fn accept(
        &mut self,
        snapshot: &TickHistorySnapshot,
        cached_tick_size: Option<Decimal>,
    ) -> Vec<LiveProfileView> {
        let Some(read) = self
            .in_flight
            .as_ref()
            .filter(|read| snapshot_matches(snapshot, read))
            .cloned()
        else {
            return Vec::new();
        };
        self.in_flight = None;
        let Some((ticks, page_edge_ms)) = page_advance(snapshot) else {
            log_warn(&fold_warning(&read.symbol, read.range));
            self.clear_profiles_in_range(read.range);
            return Vec::new();
        };
        let mut views = Vec::new();
        for window in &mut self.windows {
            if let Some(view) =
                fold_window(window, read.range, ticks, page_edge_ms, cached_tick_size)
            {
                views.push(view);
            }
        }
        views
    }

    pub(crate) fn rest(&mut self, finished_at: Instant, calculation: Duration) {
        self.next_read_at = Some(rest_until(self.next_read_at, finished_at, calculation));
    }

    pub(crate) fn end_read(&mut self) {
        let Some(read) = self.in_flight.take() else {
            return;
        };
        self.clear_profiles_in_range(read.range);
    }

    pub(crate) fn abandon_read(&mut self) {
        self.in_flight = None;
    }

    pub(crate) fn live_edge_ms(&self) -> Option<i64> {
        self.windows
            .iter()
            .filter_map(|window| window.profile.as_ref().map(|profile| profile.edge_ms))
            .min()
    }

    fn clear_profiles_in_range(&mut self, range: TickRange) {
        for window in &mut self.windows {
            let Some(edge_ms) = window.profile.as_ref().map(|profile| profile.edge_ms) else {
                continue;
            };
            if (range.start_ms..range.end_ms).contains(&edge_ms) {
                window.profile = None;
            }
        }
    }
}

/// The next read waits for the later of the scheduled quiet period and the calculation rest.
pub(crate) fn rest_until(
    next_read_at: Option<Instant>,
    finished_at: Instant,
    calculation: Duration,
) -> Instant {
    let earliest = finished_at + calculation * LIVE_CALCULATION_REST_FACTOR;
    next_read_at.map_or(earliest, |scheduled| scheduled.max(earliest))
}

fn snapshot_matches(snapshot: &TickHistorySnapshot, read: &LiveRead) -> bool {
    snapshot.symbol == read.symbol
        && snapshot.from_ms == read.range.start_ms
        && snapshot.to_ms == read.range.end_ms
}

/// The warning of a page a live window cannot fold.
fn fold_warning(symbol: &str, read: TickRange) -> String {
    format!(
        "live profile cannot fold {symbol} page {}..{}",
        read.start_ms, read.end_ms
    )
}

fn fold_window(
    window: &mut LiveWindow,
    read: TickRange,
    ticks: &[MarketTick],
    page_edge_ms: i64,
    cached_tick_size: Option<Decimal>,
) -> Option<LiveProfileView> {
    let (fold, view) = {
        let profile = window.profile.as_mut()?;
        let fold = profile.fold(read, ticks, page_edge_ms);
        let view = match fold {
            LiveFold::Folded | LiveFold::Closed => Some(LiveProfileView {
                live_key: window.target.key.clone(),
                profile: profile.result(cached_tick_size),
            }),
            LiveFold::Waiting | LiveFold::Ended => None,
        };
        (fold, view)
    };
    match fold {
        LiveFold::Closed => window.profile = None,
        LiveFold::Ended => {
            let window_from_ms = window.target.request.wire.from_ms;
            window.profile = None;
            log_warn(&format!(
                "{}: rejected tick ends the window starting at {window_from_ms}",
                fold_warning(&window.target.request.wire.symbol, read)
            ));
        }
        LiveFold::Waiting | LiveFold::Folded => {}
    }
    view
}
