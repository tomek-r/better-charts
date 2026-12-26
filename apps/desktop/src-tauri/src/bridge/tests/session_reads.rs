//! What a session keeps, hands back and forgets: requests the history reader left unanswered, live bars, the
//! symbols a broker does not serve, and everything a session's end clears.
use super::common::*;
use super::*;
use crate::bridge::accept::disconnect;
use crate::bridge::endpoint::BridgeEndpoint;
use crate::bridge::handshake::{reported_component_version, token_matches};
use crate::bridge::indicator_series::{
    is_unavailable_other_symbol, mark_unavailable_other_symbol, series_anchor_ms, series_slots,
    IndicatorSeriesRequest, MAX_UNAVAILABLE_OTHER_SYMBOLS,
};
use crate::bridge::indicator_slots::KeyedRoute;
use crate::bridge::indicator_ticks::ticks_slots;
use crate::bridge::symbol_cache::account_symbol_cache_path;
use crate::bridge::transport::{hand_back_history_requests, prune_written_history_ids};
use std::collections::HashSet;
use std::path::Path;
use std::time::Instant;
use trading_core::protocol::{HistoryRequest, MarketCandle};

fn bar_page() -> HistoryRequest {
    HistoryRequest {
        symbol: "NAS".into(),
        timeframe: "M1".into(),
        bars: 300,
        before_ms: Some(1_000),
    }
}

fn tick_page() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: "NAS".into(),
            from_ms: 0,
            to_ms: 1_000,
            max_ticks: 500,
        },
        settings: ProfileSettings::default(),
    }
}

/// A live session whose chart loads a profile and awaits its tick page as `rust-ticks-1` and a bar page as
/// `rust-profile-bars-1`, both asked for `generations_ago` loads before the running one.
fn awaiting_profile_pages(generations_ago: u64) -> BridgeState {
    let state = ready_state_with_result(order_check_result_for_test());
    let generation = {
        let mut controller = state.tick_controller.lock().unwrap();
        controller.begin(tick_page());
        controller.generation - generations_ago
    };
    *state.expected_tick_profile.lock().unwrap() =
        Some((generation, "rust-ticks-1".into(), tick_page()));
    *state.expected_profile_bars.lock().unwrap() =
        Some((generation, "rust-profile-bars-1".into(), bar_page()));
    state
}

fn written(ids: &[&str]) -> HashSet<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

#[test]
fn an_unanswered_profile_page_waits_again_only_while_its_load_runs() {
    for (generations_ago, waits_again) in [(0, true), (1, false)] {
        let state = awaiting_profile_pages(generations_ago);
        hand_back_history_requests(&state, "session-1", &written(&["rust-ticks-1"]));
        assert!(state.expected_tick_profile.lock().unwrap().is_none());
        assert_eq!(
            state.pending_tick_profile.lock().unwrap().is_some(),
            waits_again
        );
        assert!(
            state.expected_profile_bars.lock().unwrap().is_some(),
            "a page that was not written on this connection is still awaited"
        );
    }
}

#[test]
fn an_unanswered_bar_page_of_a_finished_job_is_dropped() {
    let state = awaiting_profile_pages(0);
    hand_back_history_requests(&state, "session-1", &written(&["rust-profile-bars-1"]));
    assert!(state.expected_profile_bars.lock().unwrap().is_none());
    assert!(state.pending_profile_bars.lock().unwrap().is_none());
    assert!(state.expected_tick_profile.lock().unwrap().is_some());
}

#[test]
fn only_awaited_requests_stay_on_the_written_list() {
    let state = awaiting_profile_pages(0);
    let series =
        IndicatorSeriesRequest::build("macd".into(), "NAS".into(), "M5".into(), 300, None, 0)
            .unwrap();
    series_slots(&state).queue(series);
    let series_id = series_slots(&state).claim_waiting(&state.next_request_id)[0]
        .request_id
        .clone();
    let ticks =
        IndicatorTicksRequest::build("vol".into(), "NAS".into(), 1_000, 2_000, 500, 500).unwrap();
    ticks_slots(&state).queue(ticks);
    let ticks_id = ticks_slots(&state)
        .claim_next(&state.next_request_id, Instant::now())
        .unwrap()
        .request_id
        .clone();

    let awaited = written(&["rust-ticks-1", "rust-profile-bars-1", &series_id, &ticks_id]);
    let mut listed = awaited.clone();
    listed.insert("rust-history-answered".into());
    prune_written_history_ids(&state, &mut listed);
    assert_eq!(listed, awaited);
}

#[test]
fn the_end_of_a_session_clears_every_profile_and_quote() {
    let state = awaiting_profile_pages(0);
    *state.quote.lock().unwrap() = Some(QuoteView {
        symbol: "NAS".into(),
        time_ms: 1,
        bid: "100".into(),
        ask: "101".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    });
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());

    disconnect(&events, &state, &adapter, "session-1");

    assert!(state.tick_controller.lock().unwrap().active.is_none());
    assert!(state.expected_profile_bars.lock().unwrap().is_none());
    assert!(state.quote.lock().unwrap().is_none());
}

fn candle(time_ms: i64, close: &str) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: "1".into(),
        high: "9".into(),
        low: "1".into(),
        close: close.into(),
        tick_volume: 1,
        spread: 0,
        real_volume: 0,
    }
}

fn accept_bar(state: &BridgeState, candle: MarketCandle) {
    let update = BarUpdate {
        symbol: "NAS".into(),
        timeframe: "M1".into(),
        candle,
    };
    assert_eq!(
        accept_bar_update(state, "session-1", &update),
        BarUpdateAcceptance::Applied
    );
}

#[test]
fn a_late_bar_replaces_its_own_candle() {
    let state = ready_state_with_result(order_check_result_for_test());
    {
        let mut market = state.market.lock().unwrap();
        market.timeframe = Some("M1".into());
        market.candles = [60_000, 120_000, 180_000]
            .map(|time| candle(time, "2"))
            .into();
    }
    accept_bar(&state, candle(120_000, "5"));
    let market = state.market.lock().unwrap();
    let closes: Vec<_> = market
        .candles
        .iter()
        .map(|bar| bar.close.as_str())
        .collect();
    assert_eq!(closes, ["2", "5", "2"]);
}

#[test]
fn a_window_holds_a_thousand_bars() {
    let state = ready_state_with_result(order_check_result_for_test());
    {
        let mut market = state.market.lock().unwrap();
        market.timeframe = Some("M1".into());
        market.candles = (1..1_000).map(|bar| candle(bar * 60_000, "2")).collect();
    }
    let first_bar = || state.market.lock().unwrap().candles[0].time_ms;
    accept_bar(&state, candle(1_000 * 60_000, "2"));
    assert_eq!(first_bar(), 60_000, "the thousandth bar still fits");
    accept_bar(&state, candle(1_001 * 60_000, "2"));
    assert_eq!(first_bar(), 120_000);
}

#[test]
fn a_broker_is_remembered_not_to_serve_at_most_64_symbols() {
    let state = BridgeState::default();
    for index in 0..=MAX_UNAVAILABLE_OTHER_SYMBOLS {
        mark_unavailable_other_symbol(&state, &format!("S{index}"));
    }
    assert!(is_unavailable_other_symbol(&state, "S63"));
    assert!(!is_unavailable_other_symbol(&state, "S64"));
}

#[test]
fn the_newest_bars_are_asked_for_a_year_past_today() {
    const DAY_MS: i64 = 86_400_000;
    assert_eq!(series_anchor_ms(None, 0), 365 * DAY_MS);
    assert_eq!(series_anchor_ms(None, DAY_MS - 1), 365 * DAY_MS);
    assert_eq!(series_anchor_ms(None, DAY_MS), 366 * DAY_MS);
    assert_eq!(series_anchor_ms(Some(5), DAY_MS), 5);
}

#[test]
fn two_series_reads_are_one_only_for_the_same_page_and_anchor() {
    let read = |timeframe: &str, before_ms: Option<i64>| {
        IndicatorSeriesRequest::build(
            "macd".into(),
            "NAS".into(),
            timeframe.into(),
            300,
            before_ms,
            0,
        )
        .unwrap()
    };
    let newest = read("M5", None);
    assert!(newest.asks_the_same(&read("M5", None)));
    assert!(!newest.asks_the_same(&read("H1", None)), "another page");
    let same_page = read("M5", newest.page.before_ms);
    assert!(!newest.asks_the_same(&same_page), "another anchor");
    assert!(!newest.follows_feed());
}

#[test]
fn an_account_file_name_is_safe_and_stable() {
    let path = account_symbol_cache_path(Path::new("/data/base.json"), "10 01@Broker/A");
    assert_eq!(
        path,
        Path::new("/data/symbol-cache-10_01@Broker_A-b6a30281b1bafa18-v2.json")
    );
}

#[test]
fn a_component_version_is_two_or_three_numbers() {
    let accepts = |version: &str| {
        reported_component_version(Some(&serde_json::json!(version))) == Some(version)
    };
    assert!(accepts("1.23") && accepts("1.2.3"));
    let too_long = format!("1.{}", "2".repeat(31));
    for version in ["1", "1.2.3.4", "1..2", "1.a", "", &too_long] {
        assert!(!accepts(version), "{version}");
    }
}

#[test]
fn an_unset_token_admits_a_peer_only_in_a_development_build() {
    let endpoint = |token: &str| BridgeEndpoint {
        address: "127.0.0.1:0".into(),
        token: token.into(),
        max_frame_bytes: 1,
    };
    assert!(token_matches(&endpoint("secret"), "secret"));
    assert!(!token_matches(&endpoint("secret"), ""));
    assert!(!token_matches(&endpoint(""), "secret"));
    assert_eq!(token_matches(&endpoint(""), ""), cfg!(debug_assertions));
}

#[test]
fn the_app_starts_with_its_saved_chart_and_symbol_file() {
    let folder = crate::execution_journal::app_data_dir();
    assert_eq!(
        crate::bridge::symbol_cache::symbol_cache_path(),
        folder.map(|folder| folder.join("symbol-cache-v1.json"))
    );
    let saved = crate::bridge::chart_registry::ChartId::parse("saved-chart").unwrap();
    let state = BridgeState::with_first_chart(saved.clone(), Default::default());
    assert_eq!(state.active_chart().chart_id, saved);
}

#[test]
fn ticks_are_kept_only_up_to_the_start_of_the_broker_day() {
    let state = BridgeState::with_symbol_cache_path(None);
    assert!(tick_save_scope(&state).is_none(), "no account is bound");
    state.bind_symbol_cache_account("123", "Demo");
    assert!(
        tick_save_scope(&state).is_none(),
        "the broker's clock is unknown"
    );
    report_market_session(&state, "NAS", true);
    state
        .status
        .lock()
        .unwrap()
        .market_session
        .as_mut()
        .unwrap()
        .server_time_ms = 5 * 86_400_000 + 3_600_000;
    let scope = tick_save_scope(&state).unwrap();
    assert_eq!(scope.account_key, "123@Demo");
    assert_eq!(scope.settled_before_ms, 432_000_000);
}

#[test]
fn a_symbol_answers_its_own_quote_hours_and_a_zero_tick_size_is_none() {
    let state = BridgeState::with_symbol_cache_path(None);
    let mut symbol = broker_symbol("NAS");
    symbol.quote_sessions = Some(vec![trading_core::protocol::QuoteSession {
        day: 1,
        from_s: 3_600,
        to_s: 7_200,
    }]);
    state.remember_symbols([symbol.clone()]);
    symbol.tick_size = "0".into();
    assert_eq!(mirrored_tick_size(&symbol), None);
    assert_ne!(cached_quote_schedule(&state, "NAS"), Default::default());
    assert_eq!(cached_quote_schedule(&state, "DAX"), Default::default());
}
