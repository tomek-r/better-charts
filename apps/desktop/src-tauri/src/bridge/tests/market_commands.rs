//! The market commands the frontend calls, on Tauri's managed state: each read answers what the bridge holds and
//! each request waits for the terminal.
//!
//! Not on Windows, for the reason `order_commands` gives.
use super::common::*;
use super::*;
use crate::bridge::indicator_series::series_slots;
use crate::bridge::indicator_ticks::ticks_slots;
use crate::bridge::state::{tauri_events, MarketSnapshot};
use crate::chart_footprint::footprint_settings;
use crate::chart_footprint::set_chart_footprint;
use std::time::Instant;
use tauri::test::{mock_app, MockRuntime};
use tauri::{App, Listener, Manager};
use trading_core::protocol::PortfolioSnapshot;
use trading_core::volume_profile::RowLayout;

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

/// The payloads the frontend receives under `event` from here on.
fn received(app: &App<MockRuntime>, event: &str) -> Arc<Mutex<Vec<String>>> {
    let payloads = Arc::new(Mutex::new(Vec::new()));
    let sink = payloads.clone();
    app.listen_any(event, move |event| {
        sink.lock().unwrap().push(event.payload().to_owned());
    });
    payloads
}

#[test]
fn bridge_events_reach_the_frontend() {
    let app = mock_app();
    let received = received(&app, "bridge-status");
    tauri_events(app.handle()).emit_json("bridge-status", r#"{"state":"connected"}"#.into());
    assert_eq!(*received.lock().unwrap(), [r#"{"state":"connected"}"#]);
}

#[test]
fn a_new_chart_window_waits_for_the_terminal() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    request_history(
        app.handle().clone(),
        app.state(),
        None,
        "NAS".into(),
        "M5".into(),
        300,
    )
    .unwrap();
    let window = bridge.pending_history.lock().unwrap().clone().unwrap();
    assert_eq!((window.symbol.as_str(), window.bars), ("NAS", 300));
}

#[test]
fn a_tick_profile_loads_until_it_is_cancelled() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    let cancelled = received(&app, "tick-profile-cancelled");
    request_tick_profile(
        app.handle().clone(),
        app.state(),
        None,
        "NAS".into(),
        1_000,
        2_000,
        RowLayout::default(),
        70,
        None,
        None,
    )
    .unwrap();
    let loading = || bridge.tick_controller.lock().unwrap().active.is_some();
    assert!(loading());

    cancel_tick_profile(app.handle().clone(), app.state(), None).unwrap();
    assert!(!loading());
    assert_eq!(cancelled.lock().unwrap().len(), 1);
}

#[test]
fn a_symbol_search_waits_for_the_terminal() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    search_symbols(app.handle().clone(), app.state(), "eur".into(), 10).unwrap();
    let search = bridge.pending_symbol_search.lock().unwrap().clone();
    assert_eq!(search.unwrap().query, "eur");
}

#[test]
fn showing_charts_switches_the_active_chart() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    show_charts(
        app.handle().clone(),
        app.state(),
        vec!["main".into(), "second-chart".into()],
        "second-chart".into(),
    )
    .unwrap();
    assert!(bridge
        .for_chart(Some("second-chart"))
        .unwrap()
        .is_active_chart());
}

#[tokio::test]
async fn the_footprint_command_turns_the_footprint_on_and_off() {
    let bridge = ready_state_with_result(order_check_result_for_test());
    let app = app_over(&bridge);
    let settings = serde_json::from_value(serde_json::json!({
        "rowSize": { "kind": "manual", "ticksPerRow": 1 },
        "vaPercent": "70",
        "imbalancePercent": "300",
    }))
    .unwrap();
    for (settings, enabled) in [(Some(settings), true), (None, false)] {
        set_chart_footprint(app.handle().clone(), app.state(), None, settings)
            .await
            .unwrap();
        assert_eq!(footprint_settings(&bridge).is_some(), enabled);
    }
}
