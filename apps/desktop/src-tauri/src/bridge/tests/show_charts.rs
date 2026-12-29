//! Tests for showing the open charts and switching the active chart.

use super::common::*;
use super::dispatch::temp_adapter_state;
use super::*;
use crate::bridge::chart_registry::{ChartId, MAX_OPEN_CHARTS};
use rust_decimal::Decimal;
use trading_core::protocol::{
    ChartFeedRequest, HistoryRequest, OrderSide, RiskQuoteRequest, RiskQuoteResult,
    SymbolInfoRequest,
};

const MAIN_CHART: &str = "main";
const SECOND_CHART: &str = "second-chart";
const PROFILE_SYMBOL: &str = "EURUSD";
const OTHER_SYMBOL: &str = "GBPUSD";

fn chart_feed(symbol: &str, timeframe: &str) -> ChartFeedRequest {
    ChartFeedRequest {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
    }
}

fn show_both_charts(
    bridge: &BridgeState,
    active_chart_id: &str,
) -> Result<Option<TickProfileCancelledView>, String> {
    show_charts_inner(
        bridge,
        vec![MAIN_CHART.into(), SECOND_CHART.into()],
        active_chart_id.into(),
    )
}

/// Shows both charts with the second inactive; a `None` slot stays empty until a window arrives.
fn open_background_chart(bridge: &BridgeState, symbol: Option<&str>, timeframe: Option<&str>) {
    show_both_charts(bridge, MAIN_CHART).expect("opening a second chart should succeed");
    let chart = bridge.for_chart(Some(SECOND_CHART)).unwrap();
    let mut market = chart.market.lock().unwrap();
    market.symbol = symbol.map(str::to_owned);
    market.timeframe = timeframe.map(str::to_owned);
}

fn risk_result(symbol: &str) -> RiskQuoteResult {
    RiskQuoteResult {
        draft_id: "draft-7-1".into(),
        symbol: symbol.into(),
        side: OrderSide::Buy,
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: None,
        reference_volume: "1".into(),
        loss_at_reference: "10".into(),
        reward_at_reference: None,
        margin_at_reference: "10".into(),
        currency: "USD".into(),
        tick_size: "0.1".into(),
        volume_min: "0.01".into(),
        volume_max: "100".into(),
        volume_step: "0.01".into(),
        quoted_at_ms: 1,
    }
}

fn quote_view(symbol: &str) -> QuoteView {
    QuoteView {
        symbol: symbol.into(),
        time_ms: 1,
        bid: "100".into(),
        ask: "100.1".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    }
}

fn populate_risk_state(bridge: &BridgeState, symbol: &str) {
    let request = RiskQuoteRequest {
        draft_id: "draft-7-1".into(),
        symbol: symbol.into(),
        side: OrderSide::Buy,
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: None,
    };
    let pending = (request.clone(), Decimal::from(10), Decimal::from(100), 7);
    *bridge.pending_risk.lock().unwrap() = Some(pending);
    let expected = (
        "risk-1".into(),
        request,
        Decimal::from(10),
        Decimal::from(100),
        7,
    );
    *bridge.expected_risk.lock().unwrap() = Some(expected);
    *bridge.last_risk_quote.lock().unwrap() = Some(("session-1".into(), risk_result(symbol)));
}

fn begin_profile_load(chart: &BridgeState, symbol: &str) {
    let request = TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: symbol.into(),
            from_ms: 0,
            to_ms: 1_000,
            max_ticks: 5_000,
        },
        settings: ProfileSettings::default(),
    };
    chart.tick_controller.lock().unwrap().begin(request);
}

fn profile_generation(chart: &BridgeState) -> u64 {
    chart.tick_controller.lock().unwrap().generation
}

fn holds_profile_load(chart: &BridgeState) -> bool {
    chart.tick_controller.lock().unwrap().active.is_some()
}

/// Both charts open and loading `PROFILE_SYMBOL`; generations: main chart, second chart.
fn bridge_with_two_profile_loads() -> (BridgeState, u64, u64) {
    let bridge = ready_bridge_for(PROFILE_SYMBOL);
    open_background_chart(&bridge, Some(PROFILE_SYMBOL), Some("M5"));
    let second = bridge.for_chart(Some(SECOND_CHART)).unwrap();
    begin_profile_load(&bridge, PROFILE_SYMBOL);
    begin_profile_load(&second, PROFILE_SYMBOL);
    let main_generation = profile_generation(&bridge);
    let second_generation = profile_generation(&second);
    (bridge, main_generation, second_generation)
}

#[test]
fn switching_to_another_symbol_clears_the_order_check_risk_and_the_newly_active_charts_quote() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    populate_risk_state(&bridge, "NAS");
    let second = bridge.for_chart(Some(SECOND_CHART)).unwrap();
    *bridge.quote.lock().unwrap() = Some(quote_view("NAS"));
    *second.quote.lock().unwrap() = Some(quote_view("EURUSD"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.validated_order_check.lock().unwrap().is_none());
    assert!(bridge.pending_risk.lock().unwrap().is_none());
    assert!(bridge.expected_risk.lock().unwrap().is_none());
    assert!(bridge.last_risk_quote.lock().unwrap().is_none());
    assert!(
        second.quote.lock().unwrap().is_none(),
        "the newly active chart's quote is cleared"
    );
    assert_eq!(
        bridge
            .quote
            .lock()
            .unwrap()
            .as_ref()
            .map(|quote| quote.symbol.clone()),
        Some("NAS".to_owned()),
        "the chart the switch leaves keeps its own quote"
    );
}

#[test]
fn switching_to_the_same_symbol_clears_the_order_check_too() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("NAS"), Some("M5"));
    assert!(bridge.validated_order_check.lock().unwrap().is_some());

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.validated_order_check.lock().unwrap().is_none());
}

#[test]
fn switching_queues_the_new_charts_feed() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert_eq!(
        bridge.pending_chart_feed.lock().unwrap().clone(),
        Some(chart_feed("EURUSD", "M5"))
    );
}

#[test]
fn switching_looks_up_the_symbol_the_new_chart_selected() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    let second = bridge.for_chart(Some(SECOND_CHART)).unwrap();
    let lookup = second.pending_symbol_info.lock().unwrap().clone();
    assert_eq!(
        lookup.map(|request| request.symbol).as_deref(),
        Some("EURUSD")
    );
}

#[test]
fn switching_after_the_session_ended_drops_the_queued_feed() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    *bridge.current_session.lock().unwrap() = None;
    *bridge.pending_chart_feed.lock().unwrap() = Some(chart_feed("NAS", "M5"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
}

#[test]
fn switching_to_a_chart_without_a_window_drops_the_previous_feed() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, None, None);
    *bridge.pending_chart_feed.lock().unwrap() = Some(chart_feed("NAS", "M5"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
}

#[test]
fn re_showing_the_same_active_chart_keeps_the_order_check() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));

    assert!(show_both_charts(&bridge, MAIN_CHART).unwrap().is_none());
    assert!(bridge.validated_order_check.lock().unwrap().is_some());
}

#[test]
fn a_refused_show_changes_nothing() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    populate_risk_state(&bridge, "NAS");
    let feed = chart_feed("NAS", "M5");
    *bridge.pending_chart_feed.lock().unwrap() = Some(feed.clone());

    let refused = show_both_charts(&bridge, "closed-chart");

    assert_eq!(
        refused.err(),
        Some("the active chart is not open".to_string())
    );
    assert_eq!(bridge.active_chart().chart_id, ChartId::default());
    assert_eq!(bridge.open_charts().len(), 2);
    assert!(bridge.validated_order_check.lock().unwrap().is_some());
    assert!(bridge.pending_risk.lock().unwrap().is_some());
    assert_eq!(
        bridge.pending_chart_feed.lock().unwrap().clone(),
        Some(feed)
    );
}

#[test]
fn a_background_history_request_changes_only_its_own_window_slots() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    show_both_charts(&bridge, SECOND_CHART).unwrap();
    bridge.status.lock().unwrap().supported_timeframes = vec!["M5".into()];
    *bridge.validated_order_check.lock().unwrap() = Some(ValidatedOrderCheck {
        result: OrderCheckResult {
            symbol: "EURUSD".into(),
            ..order_check_result_for_test()
        },
        draft_version: 7,
    });
    let active = bridge.active_chart();
    let pending_symbol_info = SymbolInfoRequest {
        symbol: "EURUSD".into(),
    };
    *active.pending_symbol_info.lock().unwrap() = Some(pending_symbol_info.clone());
    let expected_symbol_info = (
        "req-7".to_string(),
        SymbolInfoRequest {
            symbol: "NAS".into(),
        },
    );
    *active.expected_symbol_info.lock().unwrap() = Some(expected_symbol_info.clone());
    let background = bridge.for_chart(Some(MAIN_CHART)).unwrap();

    let cancelled = request_history_inner(&background, "GBPUSD".into(), "M5".into(), 100).unwrap();

    assert!(cancelled.is_none());
    assert_eq!(
        *background.pending_history.lock().unwrap(),
        Some(HistoryRequest {
            symbol: "GBPUSD".into(),
            timeframe: "M5".into(),
            bars: 100,
            before_ms: None,
        })
    );
    assert!(background.pending_history_page.lock().unwrap().is_none());
    assert!(background.expected_history_page.lock().unwrap().is_none());
    assert!(bridge.validated_order_check.lock().unwrap().is_some());
    assert_eq!(
        *background.pending_symbol_info.lock().unwrap(),
        Some(SymbolInfoRequest {
            symbol: "GBPUSD".into(),
        })
    );
    assert!(background.expected_symbol_info.lock().unwrap().is_none());
    assert_eq!(
        *active.pending_symbol_info.lock().unwrap(),
        Some(pending_symbol_info)
    );
    assert_eq!(
        *active.expected_symbol_info.lock().unwrap(),
        Some(expected_symbol_info)
    );
    assert!(active.pending_history.lock().unwrap().is_none());
}

#[test]
fn an_order_already_in_the_adapter_queue_survives_a_switch() {
    let (path, adapter) = temp_adapter_state();
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    report_market_session(&bridge, "NAS", true);
    submit_valid_order(&bridge, &adapter, "NAS").unwrap();
    assert_eq!(adapter.queue_status().pending, 1);

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    let queued = adapter.queue_status().pending;
    assert_eq!(
        queued, 1,
        "switching the active chart leaves the submitted order queued"
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_switch_keeps_the_profile_load_of_both_charts() {
    let (bridge, main_generation, second_generation) = bridge_with_two_profile_loads();
    let second = bridge.for_chart(Some(SECOND_CHART)).unwrap();

    let cancelled = show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(cancelled.is_none(), "a switch cancels no profile load");
    let left_generation = profile_generation(&bridge);
    assert_eq!(
        left_generation, main_generation,
        "the chart the switch leaves keeps its load"
    );
    let new_generation = profile_generation(&second);
    assert_eq!(
        new_generation, second_generation,
        "the new active chart keeps its load"
    );
}

#[test]
fn closing_a_chart_cancels_its_profile_load() {
    let (bridge, main_generation, second_generation) = bridge_with_two_profile_loads();
    let second = bridge.for_chart(Some(SECOND_CHART)).unwrap();

    show_charts_inner(&bridge, vec![MAIN_CHART.into()], MAIN_CHART.into())
        .expect("closing the second chart should succeed");

    let closed_chart_loads = holds_profile_load(&second);
    assert!(
        !closed_chart_loads,
        "the chart the list closes has its load cancelled"
    );
    assert_ne!(
        profile_generation(&second),
        second_generation,
        "the cancel advances the closed chart's generation"
    );
    assert!(
        holds_profile_load(&bridge),
        "the chart the list keeps keeps its load"
    );
    assert_eq!(profile_generation(&bridge), main_generation);
}

#[test]
fn a_background_window_of_another_symbol_cancels_only_its_own_profile_load() {
    let (bridge, main_generation, _) = bridge_with_two_profile_loads();
    bridge.status.lock().unwrap().supported_timeframes = vec!["M5".into()];
    let background = bridge.for_chart(Some(SECOND_CHART)).unwrap();

    let cancelled = request_history_inner(&background, OTHER_SYMBOL.into(), "M5".into(), 100)
        .expect("the history request is queued");

    assert_eq!(
        cancelled.map(|view| view.symbol),
        Some(PROFILE_SYMBOL.to_owned()),
        "the background chart's own load is the one cancelled"
    );
    assert!(!holds_profile_load(&background));
    assert!(
        holds_profile_load(&bridge),
        "the other chart keeps its load"
    );
    assert_eq!(profile_generation(&bridge), main_generation);
}

/// The chart ids of the first of the two four-chart tabs the stress test switches between.
const STRESS_TAB_ONE: [&str; 4] = ["t1-c1", "t1-c2", "t1-c3", "t1-c4"];
/// The chart ids of the second of the two four-chart tabs.
const STRESS_TAB_TWO: [&str; 4] = ["t2-c1", "t2-c2", "t2-c3", "t2-c4"];
/// The symbols the stress test queues history for, one per surviving chart.
const STRESS_SYMBOLS: [&str; 4] = ["EURUSD", "GBPUSD", "USDJPY", "XAGUSD"];
/// The timeframes the stress test queues history for, one per surviving chart.
const STRESS_TIMEFRAMES: [&str; 4] = ["M5", "M15", "H1", "H4"];

fn chart_ids(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

/// The symbol and timeframe the chart's pending history was queued with.
fn pending_history_of(chart: &BridgeState) -> Option<(String, String)> {
    chart
        .pending_history
        .lock()
        .unwrap()
        .as_ref()
        .map(|request| (request.symbol.clone(), request.timeframe.clone()))
}

/// Whether the chart the bridge made active is one of the charts it holds open.
fn active_chart_is_open(bridge: &BridgeState) -> bool {
    let active = bridge.active_chart();
    bridge
        .open_charts()
        .iter()
        .any(|chart| chart.chart_id == active.chart_id)
}

#[test]
fn stress_two_tabs_four_charts_with_eviction_and_rapid_switches() {
    let bridge = ready_bridge_for("NAS");
    bridge.status.lock().unwrap().supported_timeframes =
        vec!["M5".into(), "M15".into(), "H1".into(), "H4".into()];

    // Tab 1 on its own: four charts.
    show_charts_inner(
        &bridge,
        chart_ids(&STRESS_TAB_ONE),
        STRESS_TAB_ONE[0].into(),
    )
    .expect("showing the first tab should succeed");
    assert_eq!(bridge.open_charts().len(), STRESS_TAB_ONE.len());
    assert!(active_chart_is_open(&bridge));

    // Tab 1 and Tab 2 together: eight charts, the whole budget.
    let mut both = chart_ids(&STRESS_TAB_ONE);
    both.extend(chart_ids(&STRESS_TAB_TWO));
    show_charts_inner(&bridge, both, STRESS_TAB_ONE[0].into())
        .expect("showing both tabs should succeed");
    assert_eq!(bridge.open_charts().len(), MAX_OPEN_CHARTS);
    assert!(active_chart_is_open(&bridge));

    // Tab 1 grown to five charts beside three of Tab 2's, which evicts the fourth.
    let mut grown = chart_ids(&STRESS_TAB_ONE);
    grown.push("t1-c5".into());
    grown.extend(chart_ids(&STRESS_TAB_TWO[..3]));
    show_charts_inner(&bridge, grown, "t1-c5".into())
        .expect("growing the first tab should succeed");
    assert_eq!(
        bridge.open_charts().len(),
        MAX_OPEN_CHARTS,
        "the chart left off the list is evicted, leaving the budget's eight"
    );
    assert!(active_chart_is_open(&bridge));

    // Back to Tab 2 on its own: four charts.
    show_charts_inner(
        &bridge,
        chart_ids(&STRESS_TAB_TWO),
        STRESS_TAB_TWO[0].into(),
    )
    .expect("showing the second tab should succeed");
    assert_eq!(bridge.open_charts().len(), STRESS_TAB_TWO.len());

    // Forty rapid active-chart switches, queueing history on the active and a background chart each turn.
    for round in 0..40 {
        let active = STRESS_TAB_TWO[round % STRESS_TAB_TWO.len()];
        show_charts_inner(&bridge, chart_ids(&STRESS_TAB_TWO), active.into())
            .expect("switching the active chart should succeed");
        assert!(bridge.open_charts().len() <= MAX_OPEN_CHARTS);
        assert!(active_chart_is_open(&bridge));

        let background_id = STRESS_TAB_TWO[(round + 1) % STRESS_TAB_TWO.len()];
        let background = bridge
            .for_chart(Some(background_id))
            .expect("the background chart is open");
        let background_symbol = STRESS_SYMBOLS[round % STRESS_SYMBOLS.len()];
        let background_timeframe = STRESS_TIMEFRAMES[round % STRESS_TIMEFRAMES.len()];
        request_history_inner(
            &background,
            background_symbol.into(),
            background_timeframe.into(),
            100,
        )
        .expect("queueing the background history should succeed");
        assert_eq!(
            pending_history_of(&background),
            Some((
                background_symbol.to_owned(),
                background_timeframe.to_owned()
            )),
            "the background chart keeps its own history"
        );

        let active_chart = bridge
            .for_chart(Some(active))
            .expect("the active chart is open");
        let next = round + 1;
        let active_symbol = STRESS_SYMBOLS[next % STRESS_SYMBOLS.len()];
        let active_timeframe = STRESS_TIMEFRAMES[next % STRESS_TIMEFRAMES.len()];
        request_history_inner(
            &active_chart,
            active_symbol.into(),
            active_timeframe.into(),
            100,
        )
        .expect("queueing the active chart history should succeed");
        assert_eq!(
            pending_history_of(&active_chart),
            Some((active_symbol.to_owned(), active_timeframe.to_owned())),
            "the active chart keeps its own history"
        );
    }

    // Every surviving chart of Tab 2 keeps the history queued last on it, none holding another's.
    for (index, id) in STRESS_TAB_TWO.iter().copied().enumerate() {
        let chart = bridge
            .for_chart(Some(id))
            .expect("every chart of the second tab is open");
        request_history_inner(
            &chart,
            STRESS_SYMBOLS[index].into(),
            STRESS_TIMEFRAMES[index].into(),
            100,
        )
        .expect("queueing the surviving chart history should succeed");
    }
    for (index, id) in STRESS_TAB_TWO.iter().copied().enumerate() {
        let chart = bridge
            .for_chart(Some(id))
            .expect("every chart of the second tab is open");
        assert_eq!(
            pending_history_of(&chart),
            Some((
                STRESS_SYMBOLS[index].to_owned(),
                STRESS_TIMEFRAMES[index].to_owned()
            )),
            "chart {id} keeps the history queued on it"
        );
    }
    assert!(bridge.open_charts().len() <= MAX_OPEN_CHARTS);
    assert!(active_chart_is_open(&bridge));
}
