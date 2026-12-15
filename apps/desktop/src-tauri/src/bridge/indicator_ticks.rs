//! Desktop-only raw tick history for indicators calculated on N-tick bars: a
//! range of the chart symbol, fetched with the EA's existing tick history page
//! message so there is no wire change (see `docs/protocol/bridge-v1.md`,
//! "Indicator ticks").
//!
//! The route has slots of its own, kept apart from the tick profile's request,
//! cache and events, so an indicator read never displaces a profile page (and
//! vice versa). Requests are keyed by the caller, and the latest request per key
//! wins. The EA serves one `tick_history_request` at a time and silently cancels
//! the one it was serving, so the host keeps one request in flight at once, across
//! this route and the tick profile together (see [`claim_next_tick_request`]).
//! While a history connection is bound, that one slot is really one per program:
//! the EA socket keeps only the requests that follow the live feed in flight and
//! the history socket the rest (see [`claim_next_feed_tick_request`] and
//! [`claim_next_history_tick_request`]).
//! Price counts are never asked for: the indicator nests its own bars from the raw
//! ticks. The host's own footprint reads ask this route for MT5's counted pages
//! once the handshake negotiated `tick_footprint_counts`, and keep the raw page for
//! an EA that did not.

use super::{
    drop_chart_tick_read, drop_footprint_feed, drop_live_profile,
    indicator_series::is_valid_series_key, log_warn, BridgeState, KeyedRoute, LatestPerKeySlots,
    OutboundSlot,
};
use serde::Serialize;
use std::{
    fmt::Display,
    ops::Range,
    sync::{atomic::AtomicU64, MutexGuard},
    time::{Duration, Instant},
};
use trading_core::protocol::{TickFootprintHistoryRequest, TickHistoryRequest};

/// Caller keys this route keeps at once, queued or awaited; a request for a new
/// key beyond the bound drops the oldest one.
pub(crate) const MAX_INDICATOR_TICK_KEYS: usize = 8;
/// Request-id family of the ticks route. The EA echoes it on the tick snapshot
/// and on a correlated error, which is how a frame finds the key it answers.
pub(crate) const INDICATOR_TICKS_ID_PREFIX: &str = "rust-indicator-ticks-";
/// How long the host waits for the answer to one tick history request. The EA
/// fails a read of its own after 120 s, so a request unanswered past this can no
/// longer be served and must not hold the host's one wire slot.
pub(crate) const TICK_ANSWER_TIMEOUT: Duration = Duration::from_secs(150);
/// The reserved reads that follow the live feed, one page after every quote: the
/// chart's tick bar tail, the chart footprint's forming bar and the open price
/// profile. The single-flight claim lets them go before the other waiting reads,
/// though never twice in a row while another read waits.
const FEED_FOLLOWING_KEYS: [&str; 3] = [
    super::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY,
    super::footprint_ticks::CHART_FOOTPRINT_LIVE_KEY,
    super::profile_live::PROFILE_LIVE_KEY,
];

/// The payload one ticks request writes: the raw tick page, or the counted page of a footprint read.
/// Both are `tick_history_request` frames, so the wire's message type never changes.
#[derive(Debug, Clone, Serialize)]
#[serde(untagged)]
pub(crate) enum TicksWireRequest {
    Raw(TickHistoryRequest),
    Counts(TickFootprintHistoryRequest),
}

/// One caller's request for a range of raw ticks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct IndicatorTicksRequest {
    /// The caller's routing key; the response carries it back unchanged.
    pub(crate) key: String,
    /// The tick page that fetches the range.
    pub(crate) page: TickHistoryRequest,
    /// Set when the read asks for the trades counted per price instead of the raw ticks; the stored
    /// request carries `footprint_counts` set, which its own validation enforces.
    pub(crate) footprint_counts: Option<TickFootprintHistoryRequest>,
}

impl IndicatorTicksRequest {
    /// Validates one caller order into the tick page that fetches it;
    /// `page_ticks_limit` is the negotiated `max_ticks_per_page`, the largest
    /// page the connected EA accepts.
    pub(crate) fn build(
        key: String,
        symbol: String,
        from_ms: i64,
        to_ms: i64,
        max_ticks: u32,
        page_ticks_limit: u32,
    ) -> Result<Self, String> {
        check_order(&key, max_ticks, page_ticks_limit)?;
        let page = TickHistoryRequest {
            symbol,
            from_ms,
            to_ms,
            max_ticks,
        };
        page.validate().map_err(str::to_owned)?;
        Ok(Self {
            key,
            page,
            footprint_counts: None,
        })
    }

    /// Validates one footprint read's counted page, which the peer answers with
    /// `tick_footprint_history_snapshot`; `page_ticks_limit` is the negotiated
    /// `max_ticks_per_page`.
    pub(crate) fn build_footprint_counts(
        key: String,
        request: TickFootprintHistoryRequest,
        page_ticks_limit: u32,
    ) -> Result<Self, String> {
        check_order(&key, request.history.max_ticks, page_ticks_limit)?;
        request.validate().map_err(str::to_owned)?;
        Ok(Self {
            key,
            page: request.history.clone(),
            footprint_counts: Some(request),
        })
    }

    /// The counted request this slot answers, when it is a footprint read's.
    pub(crate) fn counts_request(&self) -> Option<TickFootprintHistoryRequest> {
        self.footprint_counts.clone()
    }

    /// The payload this request writes.
    pub(crate) fn wire_request(&self) -> TicksWireRequest {
        self.counts_request().map_or_else(
            || TicksWireRequest::Raw(self.page.clone()),
            TicksWireRequest::Counts,
        )
    }
}

/// The key rule and the page bounds one caller order must meet; the page's own
/// range is the page's to validate.
fn check_order(key: &str, max_ticks: u32, page_ticks_limit: u32) -> Result<(), String> {
    if !is_valid_series_key(key) {
        return Err("invalid indicator ticks key".to_owned());
    }
    if max_ticks > page_ticks_limit {
        return Err("invalid tick history request".to_owned());
    }
    Ok(())
}

impl KeyedRoute for IndicatorTicksRequest {
    const MAX_KEYS: usize = MAX_INDICATOR_TICK_KEYS;
    const ID_PREFIX: &'static str = INDICATOR_TICKS_ID_PREFIX;

    fn key(&self) -> &str {
        &self.key
    }

    fn follows_feed(&self) -> bool {
        FEED_FOLLOWING_KEYS.contains(&self.key.as_str())
    }
}

/// Queued and awaited tick requests, one entry per caller key and bounded to
/// [`MAX_INDICATOR_TICK_KEYS`], apart from the tick profile's own request. A
/// newer request for a key replaces the older one together with the response it
/// still awaited, so the latest request per key wins.
pub(crate) type IndicatorTicksState = LatestPerKeySlots<IndicatorTicksRequest>;

/// The tick slots of `state`: the single place naming the poisoned-mutex
/// expectation shared by the command, the outbound flush and the handlers.
pub(crate) fn ticks_slots(state: &BridgeState) -> MutexGuard<'_, IndicatorTicksState> {
    state
        .indicator_ticks
        .lock()
        .expect("indicator ticks mutex poisoned")
}

/// Claims the next queued tick request for the wire — a request that follows the live
/// feed before the older ones, unless the claim before it followed the feed already —
/// or answers `None` while a tick history request is awaited at the EA — this route's
/// or the tick profile's. The EA serves one at a time and silently cancels the one it
/// was serving, so a second request must stay queued until the first is answered or
/// failed.
pub(crate) fn claim_next_tick_request(
    state: &BridgeState,
    next_request_id: &AtomicU64,
    now: Instant,
) -> Option<OutboundSlot<IndicatorTicksRequest>> {
    if tick_profile_awaits(state) {
        return None;
    }
    ticks_slots(state).claim_next(next_request_id, now)
}

/// Claims the next queued tick request for the EA's lane while a history
/// connection is bound: only the requests that follow the live feed, so the
/// chart's live bars never queue behind a history read. The history connection
/// serves the tick profile's own page, so that page never blocks this lane.
///
/// Nothing is claimed while the EA still serves a tick read it wrote itself:
/// the EA cancels the one it was serving when a second request arrives, so a
/// read the EA wrote under the single lane before the history connection bound
/// would otherwise be cancelled and stranded.
pub(crate) fn claim_next_feed_tick_request(
    state: &BridgeState,
    next_request_id: &AtomicU64,
    now: Instant,
) -> Option<OutboundSlot<IndicatorTicksRequest>> {
    if ea_awaits_own_tick_read(state) {
        return None;
    }
    ticks_slots(state).claim_next_where(next_request_id, now, |request| request.follows_feed())
}

/// Whether the EA still awaits a tick read it wrote itself: a request of the
/// history lane or the tick profile's page awaited under an id the history
/// connection never wrote. Each lock is taken briefly and none while another is
/// held.
fn ea_awaits_own_tick_read(state: &BridgeState) -> bool {
    let awaited_ticks = ticks_slots(state).awaited_ids_where(|request| !request.follows_feed());
    let awaited_profile = expected_tick_profile_id(state);
    if awaited_ticks.is_empty() && awaited_profile.is_none() {
        return false;
    }
    let history_lane = state
        .history_lane_requests
        .lock()
        .expect("history lane mutex poisoned");
    awaited_ticks
        .iter()
        .any(|request_id| !history_lane.contains(request_id))
        || awaited_profile.is_some_and(|request_id| !history_lane.contains(&request_id))
}

/// The id the tick profile's own page is awaited under, while it is awaited.
fn expected_tick_profile_id(state: &BridgeState) -> Option<String> {
    state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned")
        .as_ref()
        .map(|(_, request_id, _)| request_id.clone())
}

/// Claims the next queued tick request for the history connection's lane: the
/// requests that do not follow the live feed, or `None` while one of them or the
/// tick profile's page is awaited. The history service is a separate MT5 program,
/// so it serves its own tick requests one at a time, apart from the EA's feed.
pub(crate) fn claim_next_history_tick_request(
    state: &BridgeState,
    next_request_id: &AtomicU64,
    now: Instant,
) -> Option<OutboundSlot<IndicatorTicksRequest>> {
    if tick_profile_awaits(state) {
        return None;
    }
    ticks_slots(state).claim_next_where(next_request_id, now, |request| !request.follows_feed())
}

/// Whether a tick request of the history lane — one that does not follow the
/// live feed — is awaited: the tick profile's own page waits for it, because the
/// two share the one tick slot the history service serves at a time.
pub(crate) fn history_tick_request_awaited(state: &BridgeState) -> bool {
    ticks_slots(state).is_awaited_where(|request| !request.follows_feed())
}

/// Whether the tick profile's own page is awaited: the profile's page and this
/// route's requests share the EA's one tick history slot.
fn tick_profile_awaits(state: &BridgeState) -> bool {
    state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned")
        .is_some()
}

/// Queues `request` for the outbound flush. The caller holds `session_work` and has already refused
/// anything the route does not serve; the host's own footprint reads queue through here too.
pub(crate) fn queue_indicator_ticks(state: &BridgeState, request: IndicatorTicksRequest) {
    ticks_slots(state).queue(request);
    state.wake_outbound();
}

/// Queues one page of a reserved read on the indicator ticks route, or logs why the peer was never
/// asked for it, the page named with `label`. `window_ms` is the page's half-open tick window.
pub(crate) fn queue_tick_page(
    state: &BridgeState,
    key: &str,
    symbol: String,
    window_ms: Range<i64>,
    max_ticks: u32,
    page_bound: u32,
    label: impl Display,
) {
    let request = IndicatorTicksRequest::build(
        key.to_owned(),
        symbol,
        window_ms.start,
        window_ms.end,
        max_ticks,
        page_bound,
    );
    match request {
        Ok(request) => queue_indicator_ticks(state, request),
        Err(error) => log_warn(&format!(
            "{label} {}..{} were not asked for: {error}",
            window_ms.start, window_ms.end
        )),
    }
}

/// Forgets every queued and awaited tick request of `state`: a new session or
/// another chart symbol makes all of them stale. The chart's footprint reads travel through these
/// requests, so their feed goes with them, and so does the chart's tick bars read and the live
/// profile following that symbol. The streamed live ticks restart too: a new session or chart
/// symbol makes the ticks the EA pushed for the previous one stale.
pub(crate) fn clear_indicator_ticks(state: &BridgeState) {
    ticks_slots(state).clear();
    drop_footprint_feed(state);
    drop_chart_tick_read(state);
    drop_live_profile(state);
    state
        .live_ticks
        .lock()
        .expect("live ticks mutex poisoned")
        .reset();
}

#[cfg(test)]
mod tests {
    use super::*;
    use trading_core::protocol::{FootprintCarry, FootprintSide, PriceBasis};

    /// The counted page a footprint read asks for: a one-second range of `NAS100`, over the bar opening
    /// at `1_000` and the one opening at `1_500`.
    fn counts_request(
        real_volume: bool,
        price_basis: PriceBasis,
        carry: Option<FootprintCarry>,
    ) -> TickFootprintHistoryRequest {
        TickFootprintHistoryRequest {
            history: TickHistoryRequest {
                symbol: "NAS100".to_owned(),
                from_ms: 1_000,
                to_ms: 2_000,
                max_ticks: 500,
            },
            footprint_counts: true,
            real_volume,
            price_basis,
            carry,
            bar_opens: vec![1_500],
            first_open_ms: Some(1_000),
        }
    }

    #[test]
    fn a_counts_slot_writes_footprint_counts_real_volume_carry_and_its_bars() {
        let carry = Some(FootprintCarry {
            price: "25001.75".to_owned(),
            side: FootprintSide::Sell,
        });
        let request = IndicatorTicksRequest::build_footprint_counts(
            "chart-footprint".to_owned(),
            counts_request(true, PriceBasis::Last, carry.clone()),
            5_000,
        )
        .expect("a counts page the wire accepts");

        let wire = serde_json::to_value(request.wire_request()).expect("a wire payload");

        assert_eq!(wire["symbol"], "NAS100");
        assert_eq!(wire["from_ms"], 1_000);
        assert_eq!(wire["to_ms"], 2_000);
        assert_eq!(wire["max_ticks"], 500);
        assert_eq!(wire["footprint_counts"], true);
        assert_eq!(wire["real_volume"], true);
        assert_eq!(wire["price_basis"], "last");
        assert_eq!(
            wire["carry"],
            serde_json::json!({"price": "25001.75", "side": "sell"})
        );
        assert_eq!(wire["first_open_ms"], 1_000);
        assert_eq!(wire["bar_opens"], serde_json::json!([1_500]));
        assert_eq!(
            request.footprint_counts,
            Some(counts_request(true, PriceBasis::Last, carry)),
            "the slot keeps what it asks the peer for"
        );
    }

    #[test]
    fn a_counts_slot_refuses_a_page_the_ea_would_not_serve() {
        let too_many = IndicatorTicksRequest::build_footprint_counts(
            "chart-footprint".to_owned(),
            counts_request(false, PriceBasis::Bid, None),
            499,
        );
        assert_eq!(
            too_many.err().as_deref(),
            Some("invalid tick history request")
        );

        let raw = TickFootprintHistoryRequest {
            footprint_counts: false,
            ..counts_request(false, PriceBasis::Bid, None)
        };
        assert!(
            IndicatorTicksRequest::build_footprint_counts("chart-footprint".to_owned(), raw, 500)
                .is_err(),
            "a page without the counts flag is no footprint page"
        );
    }
}
