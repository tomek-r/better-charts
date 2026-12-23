//! Desktop-only raw tick history for indicators calculated on N-tick bars: a
//! range of the chart symbol, fetched with the EA's existing tick history page
//! message so there is no wire change (see `docs/protocol/bridge-v1.md`,
//! "Indicator ticks").
//!
//! Every open chart has slots of its own for the route, kept apart from the tick
//! profile's request, cache and events, so an indicator read never displaces a
//! profile page (and vice versa). Requests are keyed by the caller, and the
//! latest request per key wins. The history reader serves one
//! `tick_history_request` at a time and silently cancels the one it was serving,
//! so the host keeps one request in flight at once across every open chart and
//! the tick profile together (see [`claim_next_tick_request`]), and only on the
//! history connection: the EA's socket carries no tick read.
//! Price counts are never asked for: the indicator nests its own bars from the raw
//! ticks. The host's own footprint reads ask this route for MT5's counted pages
//! once the bound history reader negotiated `tick_footprint_counts`, and keep the
//! raw page for one that did not.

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
/// The keys the host's own reads travel under: the chart's tick bars walk and its
/// live tail, the chart footprint's window and its forming bar, and the open price
/// profile's live read. They are forgotten on every open chart whenever the reads
/// behind them are dropped, so a late answer to one never reaches the read that
/// follows it.
const RESERVED_TICK_KEYS: [&str; 5] = [
    super::chart_tick_bars::CHART_TICK_BARS_KEY,
    super::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY,
    super::footprint_ticks::CHART_FOOTPRINT_KEY,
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

/// Queued and awaited tick requests of one chart, one entry per caller key and
/// bounded to [`MAX_INDICATOR_TICK_KEYS`], apart from the tick profile's own
/// request. A newer request for a key replaces the older one together with the
/// response it still awaited, so the latest request per key wins.
pub(crate) type IndicatorTicksState = LatestPerKeySlots<IndicatorTicksRequest>;

/// The tick slots of the chart `state` works on: the single place naming the
/// poisoned-mutex expectation shared by the command, the outbound flush and the
/// handlers.
pub(crate) fn ticks_slots(state: &BridgeState) -> MutexGuard<'_, IndicatorTicksState> {
    state
        .indicator_ticks
        .lock()
        .expect("indicator ticks mutex poisoned")
}

/// Claims the next queued tick request for the wire — a request that follows the live
/// feed before the older ones of its chart, unless the claim before it followed the feed
/// already — or answers `None` while a tick history request is awaited — a read of any
/// open chart or the tick profile's own page. MT5 serves one at a time and silently
/// cancels the one it was serving, so a second request must stay queued until the first
/// is answered or failed. The chart whose read goes out is the first one with work in
/// the turn order of [`super::tick_turns::TickTurns`]: the active chart takes every
/// second turn while another chart waits, and the background charts take turns after the
/// one served last.
pub(crate) fn claim_next_tick_request(
    state: &BridgeState,
    next_request_id: &AtomicU64,
    now: Instant,
) -> Option<OutboundSlot<IndicatorTicksRequest>> {
    if tick_read_awaited(state) {
        return None;
    }
    let mut turns = state.tick_turns.lock().expect("tick turns mutex poisoned");
    for chart in turns.order(state.open_charts()) {
        let claimed = ticks_slots(&chart).claim_next(next_request_id, now);
        if claimed.is_some() {
            turns.served(&chart);
            return claimed;
        }
    }
    None
}

/// Whether any tick answer the host waits for is outstanding: a read of any open
/// chart, or the tick profile's own page. The profile's page and the charts'
/// requests share the one tick history slot of the wire.
pub(crate) fn tick_read_awaited(state: &BridgeState) -> bool {
    tick_profile_awaits(state)
        || state
            .open_charts()
            .iter()
            .any(|chart| ticks_slots(chart).is_awaited())
}

/// Whether the tick profile's own page is awaited: the profile's page and this
/// route's requests share the one tick history slot.
fn tick_profile_awaits(state: &BridgeState) -> bool {
    state
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned")
        .is_some()
}

/// Queues `request` for the outbound flush. The caller holds `session_work` and has already refused
/// anything the route does not serve; the host's own footprint, tick bars and live profile reads
/// queue through here too. They are the active chart's reads — the shared build they feed follows
/// the active chart — so they queue on `state.active_chart()`, whichever chart the caller's handle
/// works on.
pub(crate) fn queue_indicator_ticks(state: &BridgeState, request: IndicatorTicksRequest) {
    let chart = state.active_chart();
    ticks_slots(&chart).queue(request);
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

/// Forgets every queued and awaited tick request of `chart`, and only of that
/// chart: a new session or another chart symbol makes its reads stale, whichever
/// chart asked for them, while another chart's reads stay.
pub(crate) fn clear_indicator_ticks(chart: &BridgeState) {
    ticks_slots(chart).clear();
}

/// Drops the reads the host shares across charts and queues on the active one: the
/// chart's footprint feed, the chart's tick bars read and the live profile following
/// that symbol, and the streamed live ticks, which a new session or another chart
/// symbol makes stale. The reserved keys go with them on every open chart, so a late
/// answer to a read queued before can never reach the read that follows it; the
/// frontend's own reads stay.
pub(crate) fn drop_active_tick_reads(state: &BridgeState) {
    drop_footprint_feed(state);
    drop_chart_tick_read(state);
    drop_live_profile(state);
    state
        .live_ticks
        .lock()
        .expect("live ticks mutex poisoned")
        .reset();
    for chart in state.open_charts() {
        forget_reserved_tick_reads(&chart);
    }
}

/// Forgets the host's reserved reads of `chart`; a frontend read under a key of its
/// own stays.
fn forget_reserved_tick_reads(chart: &BridgeState) {
    let mut slots = ticks_slots(chart);
    for key in RESERVED_TICK_KEYS {
        slots.forget(key);
    }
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
