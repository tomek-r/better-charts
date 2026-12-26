//! The market commands the frontend calls, on Tauri's managed state: each read answers what the bridge holds and
//! each request waits for the terminal.
//!
//! Not on Windows, for the reason `order_commands` gives.
use super::common::*;
use super::*;
use crate::bridge::indicator_series::series_slots;
use crate::bridge::indicator_ticks::ticks_slots;
use crate::bridge::state::MarketSnapshot;
use std::time::Instant;
use tauri::test::{mock_app, MockRuntime};
use tauri::{App, Manager};
use trading_core::protocol::PortfolioSnapshot;

/// An app over `bridge`, connected to a terminal that serves M5 on NAS.
fn app_over(bridge: &BridgeState) -> App<MockRuntime> {
    bridge.status.lock().unwrap().supported_timeframes = vec!["M5".into()];
    let app = mock_app();
    app.manage(bridge.clone());
    app
}

#[test]
fn the_read_commands_answer_what_the_bridge_holds() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    *bridge.market.lock().unwrap() = MarketSnapshot {
        symbol: Some("NAS".into()),
        timeframe: Some("M5".into()),
        ..MarketSnapshot::default()
    };
    *bridge.quote.lock().unwrap() = Some(QuoteView {
        symbol: "NAS".into(),
        time_ms: 1,
        bid: "100".into(),
        ask: "101".into(),
        last: "100".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    });
    *bridge.portfolio.lock().unwrap() = Some(PortfolioView::from(PortfolioSnapshot {
        account_login: "123".into(),
        captured_at_ms: 1,
        positions: vec![],
        orders: vec![],
    }));
    let app = app_over(&bridge);

    let status = get_bridge_status(app.state());
    assert_eq!(status.state, BridgeConnectionState::Connected);
    assert_eq!(status.account.as_deref(), Some("123"));
    let market = get_market_snapshot(app.state(), None).unwrap();
    assert_eq!(market.timeframe.as_deref(), Some("M5"));
    let quote = get_quote_snapshot(app.state(), None).unwrap().unwrap();
    assert_eq!(quote.ask, "101");
    assert_eq!(get_account_snapshot(app.state()).unwrap().equity, "1000");
    assert!(get_portfolio_snapshot(app.state()).is_some());
}

#[test]
fn an_older_history_page_waits_for_the_terminal() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    request_history_page(app.state(), None, "NAS".into(), "M5".into(), 300, 60_000).unwrap();

    let page = bridge.pending_history_page.lock().unwrap().clone().unwrap();
    assert_eq!(page.symbol, "NAS");
    assert_eq!(page.timeframe, "M5");
    assert_eq!(page.before_ms, Some(60_000));
}

#[test]
fn indicator_reads_wait_for_the_terminal_under_their_key() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    request_indicator_series(
        app.state(),
        None,
        "macd-m5".into(),
        "NAS".into(),
        "M5".into(),
        300,
        None,
    )
    .unwrap();
    let series = series_slots(&bridge).claim_waiting(&bridge.next_request_id);
    assert_eq!(series.len(), 1);
    assert_eq!(series[0].request.key, "macd-m5");

    request_indicator_ticks(
        app.state(),
        None,
        "volume-100".into(),
        "NAS".into(),
        1_000,
        2_000,
        500,
    )
    .unwrap();
    let ticks = ticks_slots(&bridge)
        .claim_next(&bridge.next_request_id, Instant::now())
        .expect("the queued ticks go out");
    assert_eq!(ticks.request.key, "volume-100");
}
