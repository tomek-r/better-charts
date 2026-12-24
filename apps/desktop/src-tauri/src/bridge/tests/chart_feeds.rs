//! Tests for the feeds the EA is asked to follow: the full list of every open
//! chart's feed once the EA negotiated following several, the single active
//! chart's feed otherwise, and the quote a second chart of a quoted symbol
//! takes instead of waiting for the EA to repeat it.

use super::common::*;
use super::*;
use crate::bridge::inbound_market::answer_history_window;
use rust_decimal::Decimal;
use trading_core::protocol::{
    ChartFeedRequest, ChartFeedsRequest, HistoryRequest, HistorySnapshot, OrderSide,
    RiskQuoteRequest, RiskQuoteResult,
};

const MAIN_CHART: &str = "main";
const SECOND_CHART: &str = "second-chart";
const SESSION: &str = "session-1";

/// A bridge with a live session whose EA negotiated following every open
/// chart's feed.
fn bridge_following_every_chart() -> BridgeState {
    let bridge = BridgeState::default();
    *bridge.chart_feeds.lock().unwrap() = true;
    *bridge.current_session.lock().unwrap() = Some(SESSION.into());
    bridge
}

/// A bridge with a live session whose EA follows one feed.
fn bridge_following_one_chart() -> BridgeState {
    let bridge = BridgeState::default();
    *bridge.current_session.lock().unwrap() = Some(SESSION.into());
    bridge
}

fn show_both_charts(bridge: &BridgeState, active: &str) {
    show_charts_inner(
        bridge,
        vec![MAIN_CHART.into(), SECOND_CHART.into()],
        active.into(),
    )
    .expect("showing both charts should succeed");
}

fn chart_handle(bridge: &BridgeState, chart_id: &str) -> BridgeState {
    bridge
        .for_chart(Some(chart_id))
        .expect("the chart should be open")
}

fn give_market(
    bridge: &BridgeState,
    chart_id: &str,
    symbol: Option<&str>,
    timeframe: Option<&str>,
) {
    let chart = chart_handle(bridge, chart_id);
    let mut market = chart.market.lock().unwrap();
    market.symbol = symbol.map(str::to_owned);
    market.timeframe = timeframe.map(str::to_owned);
}

fn feed(symbol: &str, timeframe: &str) -> ChartFeedRequest {
    ChartFeedRequest {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
    }
}

fn quote_view(symbol: &str) -> QuoteView {
    QuoteView {
        symbol: symbol.into(),
        time_ms: 1_000,
        bid: "1.10000".into(),
        ask: "1.10020".into(),
        last: "1.10010".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    }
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
    *bridge.last_risk_quote.lock().unwrap() = Some((SESSION.into(), risk_result(symbol)));
}

/// Answers the chart's window for `symbol` on `timeframe`, returning whether
/// the bridge queued a feed for the EA.
fn answer_window(
    bridge: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    chart: &BridgeState,
    symbol: &str,
    timeframe: &str,
) -> bool {
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = Inbound {
        events,
        state: bridge,
        adapter: &adapter,
        session_id: SESSION,
    };
    let expected = HistoryRequest {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
        bars: 100,
        before_ms: None,
    };
    let snapshot = HistorySnapshot {
        request_id: "rust-history-2".into(),
        symbol: symbol.into(),
        timeframe: timeframe.into(),
        complete: true,
        candles: Vec::new(),
        before_ms: None,
    };
    let (_, queued) = answer_history_window(&inbound, snapshot, chart, &expected);
    queued
}

#[test]
fn the_list_for_two_symbols_starts_with_the_active_charts_feed() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    give_market(&bridge, SECOND_CHART, Some("GBPUSD"), Some("M1"));
    show_both_charts(&bridge, SECOND_CHART);

    let list = open_chart_feeds(&bridge).expect("both charts show a window");

    assert_eq!(
        list,
        ChartFeedsRequest {
            feeds: vec![feed("GBPUSD", "M1"), feed("EURUSD", "M5")],
            active_symbol: Some("GBPUSD".into()),
        }
    );
}

#[test]
fn two_charts_of_one_feed_list_one_entry() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    give_market(&bridge, SECOND_CHART, Some("EURUSD"), Some("M5"));

    let list = open_chart_feeds(&bridge).expect("the charts show a window");

    assert_eq!(list.feeds, vec![feed("EURUSD", "M5")]);
    assert_eq!(list.active_symbol.as_deref(), Some("EURUSD"));
}

#[test]
fn an_active_chart_without_a_window_lists_a_null_active_symbol() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), None);
    give_market(&bridge, SECOND_CHART, Some("GBPUSD"), Some("M5"));

    let list = open_chart_feeds(&bridge).expect("the background chart shows a window");

    assert_eq!(list.feeds, vec![feed("GBPUSD", "M5")]);
    assert_eq!(list.active_symbol, None);
}

#[test]
fn no_window_lists_nothing() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), None);
    give_market(&bridge, SECOND_CHART, None, Some("M5"));

    assert_eq!(open_chart_feeds(&bridge), None);
}

#[test]
fn a_background_window_queues_the_list_when_the_ea_follows_every_chart() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    let background = chart_handle(&bridge, SECOND_CHART);
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());

    let queued = answer_window(&bridge, &events, &background, "GBPUSD", "M5");

    assert!(
        queued,
        "the EA's socket is woken for the background chart's feed"
    );
    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
    assert_eq!(
        *bridge.pending_chart_feeds.lock().unwrap(),
        Some(ChartFeedsRequest {
            feeds: vec![feed("EURUSD", "M5"), feed("GBPUSD", "M5")],
            active_symbol: Some("EURUSD".into()),
        })
    );
}

#[test]
fn a_background_window_queues_nothing_when_the_ea_follows_one_feed() {
    let bridge = bridge_following_one_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    let background = chart_handle(&bridge, SECOND_CHART);
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());

    let queued = answer_window(&bridge, &events, &background, "GBPUSD", "M5");

    assert!(!queued);
    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
    assert!(bridge.pending_chart_feeds.lock().unwrap().is_none());
}

#[test]
fn closing_a_chart_shortens_the_list_while_the_active_chart_stays() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    give_market(&bridge, SECOND_CHART, Some("GBPUSD"), Some("M5"));
    show_both_charts(&bridge, MAIN_CHART);
    assert_eq!(
        bridge
            .pending_chart_feeds
            .lock()
            .unwrap()
            .as_ref()
            .map(|list| list.feeds.len()),
        Some(2),
        "both open charts are listed before one closes"
    );

    show_charts_inner(&bridge, vec![MAIN_CHART.into()], MAIN_CHART.into())
        .expect("closing the background chart should succeed");

    assert_eq!(
        *bridge.pending_chart_feeds.lock().unwrap(),
        Some(ChartFeedsRequest {
            feeds: vec![feed("EURUSD", "M5")],
            active_symbol: Some("EURUSD".into()),
        })
    );
    assert!(bridge.pending_chart_feed.lock().unwrap().is_none());
}

#[test]
fn a_switch_keeps_the_newly_active_charts_quote_and_clears_the_order_and_risk_state() {
    let bridge = ready_bridge_for("EURUSD");
    *bridge.chart_feeds.lock().unwrap() = true;
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    give_market(&bridge, SECOND_CHART, Some("GBPUSD"), Some("M5"));
    let second = chart_handle(&bridge, SECOND_CHART);
    *bridge.quote.lock().unwrap() = Some(quote_view("EURUSD"));
    *second.quote.lock().unwrap() = Some(quote_view("GBPUSD"));
    populate_risk_state(&bridge, "EURUSD");

    show_both_charts(&bridge, SECOND_CHART);

    assert_eq!(
        second
            .quote
            .lock()
            .unwrap()
            .as_ref()
            .map(|quote| quote.symbol.clone()),
        Some("GBPUSD".into()),
        "the newly active chart keeps its quote because its feed never stopped"
    );
    assert_eq!(
        bridge
            .quote
            .lock()
            .unwrap()
            .as_ref()
            .map(|quote| quote.symbol.clone()),
        Some("EURUSD".into()),
        "the chart the switch leaves keeps its own quote"
    );
    assert!(bridge.validated_order_check.lock().unwrap().is_none());
    assert!(bridge.pending_risk.lock().unwrap().is_none());
    assert!(bridge.expected_risk.lock().unwrap().is_none());
    assert!(bridge.last_risk_quote.lock().unwrap().is_none());
}

#[test]
fn a_second_chart_of_a_quoted_symbol_takes_the_quote_and_emits_it() {
    let bridge = bridge_following_every_chart();
    show_both_charts(&bridge, MAIN_CHART);
    give_market(&bridge, MAIN_CHART, Some("EURUSD"), Some("M5"));
    *bridge.quote.lock().unwrap() = Some(quote_view("EURUSD"));
    let second = chart_handle(&bridge, SECOND_CHART);
    let events = Arc::new(RecordedEvents::default());
    let events_dyn: Arc<dyn BridgeEvents> = events.clone();

    let _ = answer_window(&bridge, &events_dyn, &second, "EURUSD", "M5");

    assert_eq!(
        second
            .quote
            .lock()
            .unwrap()
            .as_ref()
            .map(|quote| quote.symbol.clone()),
        Some("EURUSD".into()),
        "the second chart takes the quote the active chart holds"
    );
    assert_eq!(
        bridge
            .quote
            .lock()
            .unwrap()
            .as_ref()
            .map(|quote| quote.symbol.clone()),
        Some("EURUSD".into()),
        "the chart that held the quote keeps it"
    );
    let emitted = events.named("quote-update");
    assert_eq!(emitted.len(), 1, "the taken quote is published once");
    assert_eq!(emitted[0]["symbol"], "EURUSD");
}
