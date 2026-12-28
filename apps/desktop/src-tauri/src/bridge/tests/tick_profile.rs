//! Tick-history to fixed-range volume profile conversion tests.
use super::common::*;
use super::*;
use crate::bridge::commands::{request_tick_profile_inner, ProfileStart};
use crate::bridge::tests::profile_bars::{bar, bars_every, seed_symbol};
use crate::execution_adapter::ExecutionAdapterState;
use crate::execution_journal::ExecutionSafetyState;
use trading_core::protocol::{HistorySnapshot, MarketTick};
use trading_core::volume_profile::{RowLayout, DEFAULT_VALUE_AREA_PERCENT};

#[test]
fn tick_snapshot_builds_frontend_profile_shape() {
    let wire = TickHistoryRequest {
        symbol: "NAS100".into(),
        from_ms: 100,
        to_ms: 200,
        max_ticks: 5000,
    };
    let request = TickProfileRequest {
        wire: wire.clone(),
        settings: ProfileSettings::default(),
    };
    let tick = |time_ms, bid: &str, ask: &str, flags| trading_core::protocol::MarketTick {
        time_ms,
        bid: bid.into(),
        ask: ask.into(),
        last: "0".into(),
        volume: 0,
        volume_real: "0".into(),
        flags,
    };
    let state = BridgeState::with_symbol_cache_path(None);
    let result = build_tick_profile(
        &state,
        TickHistorySnapshot {
            request_id: "rust-ticks-1".into(),
            symbol: wire.symbol.clone(),
            from_ms: wire.from_ms,
            to_ms: wire.to_ms,
            tick_size: "0.1".into(),
            complete: true,
            synchronized: true,
            ticks: vec![
                tick(110, "100.0", "100.2", 2),
                tick(120, "100.1", "100.3", 6),
            ],
        },
        &request,
    )
    .unwrap();
    assert_eq!(result.total_weight, 2);
    assert_eq!(result.actual_rows, result.bins.len());
    assert_eq!(result.bins.iter().map(|bin| bin.bid).sum::<u64>(), 2);
    assert_eq!(result.bins.iter().map(|bin| bin.ask).sum::<u64>(), 1);
    let value = serde_json::to_value(result).unwrap();
    assert_eq!(value["fromMs"], 100);
    assert_eq!(value["endMs"], 200);
    assert_eq!(value["totalWeight"], 2);
    assert!(value.get("from_ms").is_none());
    assert!(value["bins"][0].get("ask").is_some(), "bins expose ask");
    assert_eq!(value["bins"][0]["bid"], 1);
    assert_eq!(value["poc"], "100.05");
    assert_eq!(value["bidLevels"]["poc"], "100.05");
    assert_eq!(value["bidLevels"]["vah"], "100.2");
    assert_eq!(value["bidLevels"]["val"], "100");
    assert_eq!(value["askLevels"]["poc"], "100.35");
    assert_eq!(value["askLevels"]["vah"], "100.4");
    assert_eq!(value["askLevels"]["val"], "100.3");
}

fn nas100_profile_request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: "NAS100".into(),
            from_ms: 100,
            to_ms: 200,
            max_ticks: 5000,
        },
        settings: ProfileSettings::default(),
    }
}

#[test]
fn tick_profile_follows_the_requested_ticks_per_row_and_value_area() {
    let state = BridgeState::with_symbol_cache_path(None);
    let mut request = nas100_profile_request();
    request.settings.layout = trading_core::volume_profile::RowLayout::TicksPerRow { ticks: 2 };
    request.settings.value_area = rust_decimal::Decimal::ONE;
    let ticks = vec![
        profile_tick(110, "100.0", "100.1", 2),
        profile_tick(120, "100.1", "100.2", 2),
        profile_tick(130, "100.2", "100.3", 2),
        profile_tick(140, "100.2", "100.3", 2),
        profile_tick(150, "100.3", "100.4", 2),
    ];
    let result = build_tick_profile(&state, profile_snapshot(ticks), &request).unwrap();
    // The grid falls back to the 0.1 bid gap: 2 ticks per row is 0.2 high.
    let edges = result
        .bins
        .iter()
        .map(|bin| (bin.low.as_str(), bin.high.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(edges, [("100", "100.2"), ("100.2", "100.4")]);
    assert_eq!(result.actual_rows, 2);
    // A 100% value area spans every row.
    assert_eq!(result.val.as_deref(), Some("100"));
    assert_eq!(result.vah.as_deref(), Some("100.4"));
}

fn profile_tick(
    time_ms: i64,
    bid: &str,
    ask: &str,
    flags: u32,
) -> trading_core::protocol::MarketTick {
    trading_core::protocol::MarketTick {
        time_ms,
        bid: bid.into(),
        ask: ask.into(),
        last: "0".into(),
        volume: 0,
        volume_real: "0".into(),
        flags,
    }
}

fn profile_snapshot(ticks: Vec<trading_core::protocol::MarketTick>) -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: "rust-ticks-1".into(),
        symbol: "NAS100".into(),
        from_ms: 100,
        to_ms: 200,
        tick_size: "0.1".into(),
        complete: true,
        synchronized: true,
        ticks,
    }
}

#[test]
fn frontend_profile_bins_carry_total_bid_and_ask_weights() {
    let state = BridgeState::with_symbol_cache_path(None);
    let result = build_tick_profile(
        &state,
        profile_snapshot(vec![
            profile_tick(110, "100.0", "100.2", 6), // both sides: total+bid @100.0, ask @100.2
            profile_tick(120, "100.0", "100.2", 2), // bid only: total+bid @100.0
            profile_tick(130, "100.1", "100.3", 4), // ask only: total @100.1, ask @100.3
        ]),
        &nas100_profile_request(),
    )
    .unwrap();

    assert_eq!(
        result.total_weight, 3,
        "one total weight per flagged tick, at the bid price"
    );
    assert_eq!(result.rejected_ticks, 0);
    assert_eq!(result.bins.iter().map(|bin| bin.total).sum::<u64>(), 3);
    assert_eq!(result.bins.iter().map(|bin| bin.bid).sum::<u64>(), 2);
    assert_eq!(
        result.bins.iter().map(|bin| bin.ask).sum::<u64>(),
        2,
        "bid+ask may exceed total: the both-sides tick adds 2 vs total 1"
    );
    assert_eq!(result.bins[0].low, "100");
    assert_eq!(
        (result.bins[0].total, result.bins[0].bid, result.bins[0].ask),
        (2, 2, 0),
        "total and bid weights sit at the bid price"
    );
    assert_eq!(
        result.bins[1].total, 1,
        "ask-only tick's total weight at its bid"
    );
    assert_eq!(
        result.bins[2].total, 0,
        "ask weight lands at the ask price, away from the total weight"
    );
    assert_eq!(result.bins[2].ask, 1);
    assert_eq!(result.bins[3].ask, 1);

    let value = serde_json::to_value(&result).unwrap();
    assert_eq!(value["bins"][2]["ask"], 1);
    assert_eq!(value["poc"], "100.05");
    assert_eq!(value["vah"], "100.2");
    assert_eq!(value["val"], "100");
    assert_eq!(value["bidLevels"]["poc"], "100.05");
    assert_eq!(value["bidLevels"]["vah"], "100.1");
    assert_eq!(value["bidLevels"]["val"], "100");
    assert_eq!(value["askLevels"]["poc"], "100.25");
    assert_eq!(value["askLevels"]["vah"], "100.4");
    assert_eq!(value["askLevels"]["val"], "100.2");
}

#[test]
fn tick_profile_grid_prefers_cached_symbol_tick_size() {
    let state = BridgeState::with_symbol_cache_path(None);
    let mut symbol = broker_symbol("NAS100");
    symbol.tick_size = "0.25".into();
    state.remember_symbols([symbol]);
    let result = build_tick_profile(
        &state,
        profile_snapshot(vec![
            // Adjacent bids are 0.05 apart; the cached 0.25 grid wins.
            profile_tick(110, "100.00", "100.01", 2),
            profile_tick(120, "100.05", "100.06", 2),
            profile_tick(130, "100.10", "100.11", 2),
        ]),
        &nas100_profile_request(),
    )
    .unwrap();

    assert_eq!(result.total_weight, 3);
    assert_eq!(
        result.actual_rows, 1,
        "a 0.10 span on the cached 0.25 grid fits one bin"
    );
    assert_eq!(result.bins.len(), 1);
    assert_eq!(result.bins[0].low, "100");
    assert_eq!(result.bins[0].high, "100.25");
    assert_eq!(result.bins[0].total, 3);
}

#[test]
fn tick_profile_grid_falls_back_to_tick_stream_when_symbol_unknown() {
    let state = BridgeState::with_symbol_cache_path(None);
    let result = build_tick_profile(
        &state,
        profile_snapshot(vec![
            profile_tick(110, "100.00", "100.01", 2),
            profile_tick(120, "100.05", "100.02", 2),
            profile_tick(130, "100.10", "100.11", 2),
        ]),
        &nas100_profile_request(),
    )
    .unwrap();

    // The smallest gap between distinct bids (0.05) defines the grid,
    // even though the snapshot itself carries tick_size "0.1".
    assert_eq!(result.total_weight, 3);
    assert_eq!(result.bins.len(), 3);
    assert_eq!(
        result
            .bins
            .iter()
            .map(|bin| bin.low.as_str())
            .collect::<Vec<_>>(),
        ["100", "100.05", "100.1"]
    );
    for bin in &result.bins {
        let low: rust_decimal::Decimal = bin.low.parse().unwrap();
        let high: rust_decimal::Decimal = bin.high.parse().unwrap();
        let width_ticks = (high - low) / rust_decimal::Decimal::new(5, 2);
        assert_eq!(
            width_ticks.fract(),
            rust_decimal::Decimal::ZERO,
            "bin width {high} - {low} must stay on the 0.05 grid"
        );
    }

    // Fewer than two distinct bids: the whole input's min/max price
    // span (both quote sides) becomes the grid instead.
    let one_bid = build_tick_profile(
        &state,
        profile_snapshot(vec![
            profile_tick(110, "100.0", "100.1", 4),
            profile_tick(120, "100.0", "100.3", 4),
        ]),
        &nas100_profile_request(),
    )
    .unwrap();
    assert_eq!(one_bid.total_weight, 2);
    assert_eq!(one_bid.bins.len(), 2, "0.3 span over 128 rows is two bins");
    assert_eq!(one_bid.bins[0].low, "99.9");
    assert_eq!(one_bid.bins[0].high, "100.2");
    assert_eq!(one_bid.bins[1].high, "100.5");
}

#[test]
fn fallback_grid_deduplicates_decimal_scales_without_changing_invalid_quote_semantics() {
    use rust_decimal::Decimal;
    let state = BridgeState::with_symbol_cache_path(None);
    let ticks = (0..100_000)
        .map(|index| trading_core::volume_profile::Tick {
            time_millis: index,
            bid: ["100.00", "100.000", "100.10", "100.15", "0"][index as usize % 5]
                .parse()
                .unwrap(),
            ask: Decimal::from(101),
            flags: 0,
        })
        .collect::<Vec<_>>();
    assert_eq!(
        resolve_tick_size(&state, "UNKNOWN", &ticks),
        Decimal::new(5, 2)
    );
}

#[test]
fn empty_profile_modes_serialize_null_bid_and_ask_levels() {
    let state = BridgeState::with_symbol_cache_path(None);
    let request = nas100_profile_request();

    let bid_only = serde_json::to_value(
        build_tick_profile(
            &state,
            profile_snapshot(vec![
                profile_tick(110, "100.0", "100.2", 2),
                profile_tick(120, "100.1", "100.3", 2),
            ]),
            &request,
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(bid_only["bidLevels"]["poc"], "100.05");
    assert_eq!(
        bid_only.get("askLevels"),
        Some(&serde_json::Value::Null),
        "an empty ask mode must send the field as null, not omit it"
    );
    assert_eq!(bid_only["bins"][0]["ask"], 0);

    let empty = serde_json::to_value(
        build_tick_profile(&state, profile_snapshot(vec![]), &request).unwrap(),
    )
    .unwrap();
    assert_eq!(empty.get("bidLevels"), Some(&serde_json::Value::Null));
    assert_eq!(empty.get("askLevels"), Some(&serde_json::Value::Null));
    assert_eq!(empty.get("poc"), Some(&serde_json::Value::Null));
    assert_eq!(empty["totalWeight"], 0);
    assert_eq!(
        empty["complete"], true,
        "complete keeps reporting tick fetching, not computation"
    );
    assert!(empty["bins"].as_array().unwrap().is_empty());
}

// ---- Live refresh of a fixed range whose end lies in the future ----
//
// Such a range is refreshed every couple of seconds: the frontend asks again
// with the same `fromMs` and a later `endMs` (the newest quote time) and waits
// for one terminal event (`tick-profile` / `tick-profile-error` /
// `tick-profile-cancelled`) of that exact identity before it asks again.
//
// These tests drive that loop through the real request path:
// `request_tick_profile_inner` queues the work exactly as the `request_tick_profile`
// command does, the two `flush_outbound` helpers below turn a queued request into
// the page the bridge writes to the EA (and expect the answer under a fresh id),
// and the real inbound handlers consume the EA's answers. Every test ends by
// asserting that the newest request got a terminal event carrying its own end.

pub(super) const LIVE_SYMBOL: &str = "NAS100";
const LIVE_SESSION: &str = "session-live";
pub(super) const LIVE_FROM_MS: i64 = 1_721_000_000_000;
/// The end of the first load: the newest quote when the profile was placed.
pub(super) const FIRST_END_MS: i64 = LIVE_FROM_MS + 60_000;
/// Two seconds later the newest quote moved the end a minute further.
const SECOND_END_MS: i64 = LIVE_FROM_MS + 120_000;
const MINUTE_MS: i64 = 60_000;

/// A connected bridge with the chart on [`LIVE_SYMBOL`]. With symbol metadata
/// cached (`true`) the request runs the bar estimate first, exactly as it does
/// for a real chart symbol; without it the tick load starts directly.
pub(super) fn live_state(with_symbol_metadata: bool) -> BridgeState {
    let state = BridgeState::with_symbol_cache_path(None);
    *state.current_session.lock().unwrap() = Some(LIVE_SESSION.into());
    state.market.lock().unwrap().symbol = Some(LIVE_SYMBOL.into());
    state.status.lock().unwrap().supported_timeframes = ["M1", "M5", "M15", "H1", "D1"]
        .iter()
        .map(|code| (*code).to_owned())
        .collect();
    if with_symbol_metadata {
        seed_symbol(&state, LIVE_SYMBOL);
    }
    state
}

/// One tick of the live feed: a bid change, so one unit of profile weight.
fn live_tick(time_ms: i64) -> MarketTick {
    profile_tick(time_ms, "100.00", "100.10", 2)
}

/// Starts the profile the way the frontend does and returns how it started.
pub(super) fn start_profile(state: &BridgeState, end_ms: i64) -> ProfileStart {
    request_tick_profile_inner(
        state,
        LIVE_SYMBOL.into(),
        LIVE_FROM_MS,
        end_ms,
        RowLayout::default(),
        DEFAULT_VALUE_AREA_PERCENT,
    )
    .expect("the live request is valid")
}

/// What `flush_outbound` does with a queued profile request: take it, ask the
/// controller for the page it maps to, and expect that page under a fresh id.
/// Returns the page as the EA sees it.
fn queued_tick_page(state: &BridgeState, request_id: &str) -> TickHistoryRequest {
    assert!(
        state.pending_tick_profile.lock().unwrap().take().is_some(),
        "the request must be queued for the wire"
    );
    let (generation, page) = state
        .tick_controller
        .lock()
        .unwrap()
        .next_page()
        .expect("a queued request maps to the next page");
    *state.expected_tick_profile.lock().unwrap() =
        Some((generation, request_id.to_owned(), page.clone()));
    page.wire
}

/// The same for the profile's own bar-history page (the load estimate and the
/// approximate profile's pages).
fn queued_bar_page(state: &BridgeState, request_id: &str) -> HistoryRequest {
    let (generation, page) = state
        .pending_profile_bars
        .lock()
        .unwrap()
        .take()
        .expect("the profile queued a bar page");
    *state.expected_profile_bars.lock().unwrap() =
        Some((generation, request_id.to_owned(), page.clone()));
    page
}

/// Feeds the EA's answer to an awaited tick-profile page through the real
/// `tick_history_snapshot` handler.
async fn answer_tick_page(
    inbound: &Inbound<'_>,
    request_id: &str,
    wire: &TickHistoryRequest,
    ticks: Vec<MarketTick>,
    complete: bool,
) -> InboundOutcome {
    let snapshot = TickHistorySnapshot {
        request_id: request_id.to_owned(),
        symbol: wire.symbol.clone(),
        from_ms: wire.from_ms,
        to_ms: wire.to_ms,
        tick_size: "0.1".into(),
        complete,
        synchronized: true,
        ticks,
    };
    let envelope = raw_envelope(Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::TickHistorySnapshot,
        id: request_id.to_owned(),
        session_id: Some(LIVE_SESSION.to_owned()),
        sent_at_ms: 0,
        payload: serde_json::to_value(snapshot).unwrap(),
    });
    tick_history(inbound, envelope).await
}

/// Feeds the EA's answer to an awaited profile bar page through the real
/// `history_snapshot` handler.
async fn answer_bar_page(
    inbound: &Inbound<'_>,
    request_id: &str,
    page: &HistoryRequest,
    complete: bool,
    candles: Vec<MarketCandle>,
) -> InboundOutcome {
    let snapshot = HistorySnapshot {
        request_id: request_id.to_owned(),
        symbol: page.symbol.clone(),
        timeframe: page.timeframe.clone(),
        complete,
        candles,
        before_ms: page.before_ms,
    };
    let envelope = raw_envelope(Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::HistorySnapshot,
        id: request_id.to_owned(),
        session_id: Some(LIVE_SESSION.to_owned()),
        sent_at_ms: 0,
        payload: serde_json::to_value(snapshot).unwrap(),
    });
    history_snapshot(inbound, envelope).await
}

/// `count` one-minute bars from `first_ms`, each carrying `volume` ticks.
fn minute_bars(first_ms: i64, count: i64, volume: u64) -> Vec<MarketCandle> {
    bars_every(first_ms, MINUTE_MS, count, volume)
}

/// The first load of the open range: one complete page ending at `end_ms`,
/// answered with `ticks`.
async fn load_range(
    inbound: &Inbound<'_>,
    state: &BridgeState,
    request_id: &str,
    end_ms: i64,
    ticks: Vec<MarketTick>,
) {
    start_profile(state, end_ms);
    let page = queued_tick_page(state, request_id);
    assert_eq!((page.from_ms, page.to_ms), (LIVE_FROM_MS, end_ms));
    answer_tick_page(inbound, request_id, &page, ticks, true).await;
}

#[tokio::test]
async fn a_tick_refresh_asks_only_for_the_new_gap_and_emits_the_newer_end() {
    let state = live_state(false);
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let recorded = Arc::new(RecordedEvents::default());
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let inbound = Inbound {
        events: &events,
        state: &state,
        adapter: &adapter,
        session_id: LIVE_SESSION,
    };

    // The first load of the open range: the whole range, one complete page.
    load_range(
        &inbound,
        &state,
        "rust-ticks-1",
        FIRST_END_MS,
        vec![
            live_tick(LIVE_FROM_MS + 10_000),
            live_tick(LIVE_FROM_MS + 20_000),
            live_tick(LIVE_FROM_MS + 30_000),
        ],
    )
    .await;
    let profiles = recorded.named("tick-profile");
    assert_eq!(profiles.len(), 1, "the load must end with one profile");
    assert_eq!(profiles[0]["fromMs"], LIVE_FROM_MS);
    assert_eq!(profiles[0]["endMs"], FIRST_END_MS);
    assert_eq!(profiles[0]["totalWeight"], 3);

    // The ~2 s refresh: the same start, the newest quote later.
    let refresh = start_profile(&state, SECOND_END_MS);
    assert!(matches!(refresh, ProfileStart::Loading(_)));
    let page = queued_tick_page(&state, "rust-ticks-2");
    assert_eq!(
        (page.from_ms, page.to_ms),
        (FIRST_END_MS, SECOND_END_MS),
        "only the ticks the cache does not hold are asked for"
    );
    answer_tick_page(
        &inbound,
        "rust-ticks-2",
        &page,
        vec![
            live_tick(FIRST_END_MS + 5_000),
            live_tick(FIRST_END_MS + 15_000),
        ],
        true,
    )
    .await;

    let profiles = recorded.named("tick-profile");
    assert_eq!(
        profiles.len(),
        2,
        "the refresh must end with its own profile"
    );
    assert_eq!(profiles[1]["fromMs"], LIVE_FROM_MS);
    assert_eq!(profiles[1]["endMs"], SECOND_END_MS);
    assert_eq!(
        profiles[1]["totalWeight"], 5,
        "the refresh adds the new ticks to the ones the cache holds"
    );
    assert!(recorded.named("tick-profile-error").is_empty());
    assert!(
        state.pending_tick_profile.lock().unwrap().is_none(),
        "the refresh is answered, not left queued"
    );
}

#[tokio::test]
async fn a_refresh_the_tick_cache_already_covers_still_answers_with_its_own_end() {
    let state = live_state(false);
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let recorded = Arc::new(RecordedEvents::default());
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let inbound = Inbound {
        events: &events,
        state: &state,
        adapter: &adapter,
        session_id: LIVE_SESSION,
    };

    load_range(
        &inbound,
        &state,
        "rust-ticks-1",
        FIRST_END_MS,
        vec![
            live_tick(LIVE_FROM_MS + 10_000),
            live_tick(LIVE_FROM_MS + 20_000),
            live_tick(LIVE_FROM_MS + 30_000),
        ],
    )
    .await;
    assert_eq!(recorded.named("tick-profile").len(), 1);

    // The live edge did not advance, so the same range is asked again and the
    // cache answers it. `request_tick_profile` publishes a `Ready` result itself
    // (commands/market.rs:375-380); that is this refresh's terminal event.
    let repeat = start_profile(&state, FIRST_END_MS);
    let ProfileStart::Ready(result) = repeat else {
        panic!("a fully cached range must answer at once, not load again")
    };
    assert_eq!(
        result.end_ms, FIRST_END_MS,
        "the cached answer must name the end that was asked for"
    );
    bridge_emit(&events, "tick-profile", *result);
    assert!(
        state.pending_tick_profile.lock().unwrap().is_none(),
        "nothing is asked of the EA for a cached range"
    );
    let profiles = recorded.named("tick-profile");
    assert_eq!(
        profiles.len(),
        2,
        "the refresh must end with its own profile"
    );
    assert_eq!(profiles[1]["endMs"], FIRST_END_MS);
    assert_eq!(profiles[1]["totalWeight"], 3);

    // An end that lies inside the ticks the cache already holds: still answered,
    // still naming the requested end and counting only the ticks before it.
    let inside_end = LIVE_FROM_MS + 25_000;
    let inside = start_profile(&state, inside_end);
    let ProfileStart::Ready(result) = inside else {
        panic!("a range inside the cached ticks must answer at once, not load again")
    };
    assert_eq!(result.end_ms, inside_end);
    assert_eq!(result.from_ms, LIVE_FROM_MS);
    assert_eq!(result.total_weight, 2);
    bridge_emit(&events, "tick-profile", *result);
    let profiles = recorded.named("tick-profile");
    assert_eq!(profiles.len(), 3, "every refresh ends with its own profile");
    assert_eq!(profiles[2]["endMs"], inside_end);
    assert_eq!(profiles[2]["totalWeight"], 2);
    assert!(recorded.named("tick-profile-error").is_empty());
}

#[tokio::test]
async fn a_tick_refresh_through_the_bar_estimate_emits_the_newer_end() {
    // Cached symbol metadata makes every request run the bar estimate first,
    // which is the path a real chart symbol takes.
    let state = live_state(true);
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let recorded = Arc::new(RecordedEvents::default());
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let inbound = Inbound {
        events: &events,
        state: &state,
        adapter: &adapter,
        session_id: LIVE_SESSION,
    };

    // First load: the estimate page, then the exact ticks of the whole range.
    start_profile(&state, FIRST_END_MS);
    assert!(
        state.pending_tick_profile.lock().unwrap().is_none(),
        "the estimate runs before any tick is read"
    );
    let estimate = queued_bar_page(&state, "rust-profile-bars-1");
    assert_eq!(estimate.timeframe, "M1");
    assert_eq!(estimate.before_ms, Some(FIRST_END_MS));
    answer_bar_page(
        &inbound,
        "rust-profile-bars-1",
        &estimate,
        true,
        minute_bars(LIVE_FROM_MS, 1, 1),
    )
    .await;
    let page = queued_tick_page(&state, "rust-ticks-1");
    assert_eq!((page.from_ms, page.to_ms), (LIVE_FROM_MS, FIRST_END_MS));
    answer_tick_page(
        &inbound,
        "rust-ticks-1",
        &page,
        vec![
            live_tick(LIVE_FROM_MS + 10_000),
            live_tick(LIVE_FROM_MS + 20_000),
            live_tick(LIVE_FROM_MS + 30_000),
        ],
        true,
    )
    .await;
    assert_eq!(recorded.named("tick-profile").len(), 1);

    // The refresh repeats the estimate, then asks the ticks only for the gap.
    start_profile(&state, SECOND_END_MS);
    let estimate = queued_bar_page(&state, "rust-profile-bars-2");
    assert_eq!(estimate.timeframe, "M1");
    assert_eq!(estimate.before_ms, Some(SECOND_END_MS));
    answer_bar_page(
        &inbound,
        "rust-profile-bars-2",
        &estimate,
        true,
        minute_bars(LIVE_FROM_MS, 2, 1),
    )
    .await;
    let page = queued_tick_page(&state, "rust-ticks-2");
    assert_eq!(
        (page.from_ms, page.to_ms),
        (FIRST_END_MS, SECOND_END_MS),
        "the estimate must not make the refresh re-read the cached ticks"
    );
    answer_tick_page(
        &inbound,
        "rust-ticks-2",
        &page,
        vec![
            live_tick(FIRST_END_MS + 5_000),
            live_tick(FIRST_END_MS + 15_000),
        ],
        true,
    )
    .await;

    let profiles = recorded.named("tick-profile");
    assert_eq!(
        profiles.len(),
        2,
        "the refresh must end with its own profile"
    );
    assert_eq!(profiles[1]["endMs"], SECOND_END_MS);
    assert_eq!(profiles[1]["totalWeight"], 5);
    assert_eq!(profiles[1]["source"], "ticks");
    assert!(recorded.named("tick-profile-error").is_empty());
}

#[tokio::test]
async fn a_refresh_the_estimate_answers_with_bars_still_emits_a_profile() {
    let state = live_state(true);
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let recorded = Arc::new(RecordedEvents::default());
    let events: Arc<dyn BridgeEvents> = recorded.clone();
    let inbound = Inbound {
        events: &events,
        state: &state,
        adapter: &adapter,
        session_id: LIVE_SESSION,
    };

    // First load through the estimate and the exact ticks.
    start_profile(&state, FIRST_END_MS);
    let estimate = queued_bar_page(&state, "rust-profile-bars-1");
    answer_bar_page(
        &inbound,
        "rust-profile-bars-1",
        &estimate,
        true,
        minute_bars(LIVE_FROM_MS, 1, 1),
    )
    .await;
    let page = queued_tick_page(&state, "rust-ticks-1");
    answer_tick_page(
        &inbound,
        "rust-ticks-1",
        &page,
        vec![
            live_tick(LIVE_FROM_MS + 10_000),
            live_tick(LIVE_FROM_MS + 20_000),
            live_tick(LIVE_FROM_MS + 30_000),
        ],
        true,
    )
    .await;
    assert_eq!(recorded.named("tick-profile").len(), 1);

    // The refresh's estimate now calls the range too expensive for ticks, so the
    // approximate bar profile is collected for the whole range instead.
    start_profile(&state, SECOND_END_MS);
    let estimate = queued_bar_page(&state, "rust-profile-bars-2");
    let budget = trading_core::protocol::max_estimated_profile_ticks();
    answer_bar_page(
        &inbound,
        "rust-profile-bars-2",
        &estimate,
        true,
        vec![bar(LIVE_FROM_MS, budget + 1)],
    )
    .await;
    let page = queued_bar_page(&state, "rust-profile-bars-3");
    assert_eq!(page.timeframe, "M1");
    assert_eq!(page.before_ms, Some(SECOND_END_MS));
    answer_bar_page(
        &inbound,
        "rust-profile-bars-3",
        &page,
        true,
        minute_bars(LIVE_FROM_MS, 2, 10),
    )
    .await;

    let profiles = recorded.named("tick-profile");
    assert_eq!(
        profiles.len(),
        2,
        "the refresh must end with its own profile, from bars or ticks"
    );
    assert_eq!(profiles[1]["endMs"], SECOND_END_MS);
    assert_eq!(profiles[1]["source"], "bars");
    assert_eq!(profiles[1]["barTimeframe"], "M1");
    assert_eq!(profiles[1]["totalWeight"], 20);
    assert!(recorded.named("tick-profile-error").is_empty());
}
