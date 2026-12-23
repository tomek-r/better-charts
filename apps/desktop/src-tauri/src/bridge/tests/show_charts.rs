//! Tests for showing the open charts and switching the active chart.

use super::common::*;
use super::dispatch::temp_adapter_state;
use super::*;
use crate::bridge::chart_registry::ChartId;
use rust_decimal::Decimal;
use trading_core::protocol::{
    ChartFeedRequest, HistoryRequest, OrderSide, RiskQuoteRequest, RiskQuoteResult,
    SymbolInfoRequest,
};

const MAIN_CHART: &str = "main";
const SECOND_CHART: &str = "second-chart";

/// Opens a second chart without making it active, showing `symbol` and
/// `timeframe` (`None`: empty until the chart receives a window).
fn open_background_chart(bridge: &BridgeState, symbol: Option<&str>, timeframe: Option<&str>) {
    show_charts_inner(
        bridge,
        vec![MAIN_CHART.into(), SECOND_CHART.into()],
        MAIN_CHART.into(),
    )
    .expect("opening a second chart should succeed");
    let chart = bridge
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart should be open");
    let mut market = chart.market.lock().unwrap();
    market.symbol = symbol.map(str::to_owned);
    market.timeframe = timeframe.map(str::to_owned);
}

/// Shows both charts with `active_chart_id` active.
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

fn risk_request(symbol: &str) -> RiskQuoteRequest {
    RiskQuoteRequest {
        draft_id: "draft-7-1".into(),
        symbol: symbol.into(),
        side: OrderSide::Buy,
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: None,
    }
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
    let request = risk_request(symbol);
    *bridge.pending_risk.lock().unwrap() =
        Some((request.clone(), Decimal::from(10), Decimal::from(100), 7));
    *bridge.expected_risk.lock().unwrap() = Some((
        "risk-1".into(),
        request,
        Decimal::from(10),
        Decimal::from(100),
        7,
    ));
    *bridge.last_risk_quote.lock().unwrap() = Some(("session-1".into(), risk_result(symbol)));
}

#[test]
fn switching_to_another_symbol_clears_the_order_check_risk_and_quote() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    populate_risk_state(&bridge, "NAS");
    *bridge.quote.lock().unwrap() = Some(quote_view("NAS"));

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.validated_order_check.lock().unwrap().is_none());
    assert!(bridge.pending_risk.lock().unwrap().is_none());
    assert!(bridge.expected_risk.lock().unwrap().is_none());
    assert!(bridge.last_risk_quote.lock().unwrap().is_none());
    assert!(bridge.quote.lock().unwrap().is_none());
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
        Some(ChartFeedRequest {
            symbol: "EURUSD".into(),
            timeframe: "M5".into(),
        })
    );
}

#[test]
fn switching_to_a_chart_without_a_window_drops_the_previous_feed() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, None, None);
    *bridge.pending_chart_feed.lock().unwrap() = Some(ChartFeedRequest {
        symbol: "NAS".into(),
        timeframe: "M5".into(),
    });

    show_both_charts(&bridge, SECOND_CHART).unwrap();

    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
}

#[test]
fn re_showing_the_same_active_chart_keeps_the_order_check() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));

    let result = show_both_charts(&bridge, MAIN_CHART).unwrap();

    assert!(result.is_none());
    assert!(bridge.validated_order_check.lock().unwrap().is_some());
}

#[test]
fn a_refused_show_changes_nothing() {
    let bridge = ready_bridge_for("NAS");
    open_background_chart(&bridge, Some("EURUSD"), Some("M5"));
    populate_risk_state(&bridge, "NAS");
    let feed = ChartFeedRequest {
        symbol: "NAS".into(),
        timeframe: "M5".into(),
    };
    *bridge.pending_chart_feed.lock().unwrap() = Some(feed.clone());

    let result = show_both_charts(&bridge, "closed-chart");

    assert_eq!(
        result.err(),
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
    let pending_symbol_info = SymbolInfoRequest {
        symbol: "EURUSD".into(),
    };
    *bridge.pending_symbol_info.lock().unwrap() = Some(pending_symbol_info.clone());
    let expected_symbol_info = (
        "req-7".to_string(),
        SymbolInfoRequest {
            symbol: "NAS".into(),
        },
    );
    *bridge.expected_symbol_info.lock().unwrap() = Some(expected_symbol_info.clone());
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
        *bridge.pending_symbol_info.lock().unwrap(),
        Some(pending_symbol_info)
    );
    assert_eq!(
        *bridge.expected_symbol_info.lock().unwrap(),
        Some(expected_symbol_info)
    );
    let active = bridge.active_chart();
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

    assert_eq!(
        adapter.queue_status().pending,
        1,
        "switching the active chart leaves the submitted order queued"
    );
    let _ = std::fs::remove_file(path);
}
