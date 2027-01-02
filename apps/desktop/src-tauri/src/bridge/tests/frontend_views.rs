//! Frontend wire-shape tests for bridge status, symbol, quote, risk and account views.
use super::common::*;
use super::*;
use trading_core::protocol::{PortfolioSnapshot, PriceBasis};

#[test]
fn status_uses_frontend_wire_shape() {
    let value = serde_json::to_value(BridgeStatus::default()).unwrap();
    assert_eq!(value["state"], "connecting");
    assert_eq!(value["protocolVersion"], "1");
    assert!(value.get("current_session").is_none());
}

#[test]
fn symbol_search_view_uses_frontend_camel_case_shape() {
    let view = SymbolSearchResultView {
        source: "live".into(),
        query: "nas".into(),
        symbols: vec![BrokerSymbolView {
            symbol: "NAS100".into(),
            description: "Nasdaq".into(),
            digits: 1,
            tick_size: "0.1".into(),
            point_size: "0.1".into(),
            contract_size: "1".into(),
            tick_value_profit: Some("0.4".into()),
            tick_value_loss: Some("0.42".into()),
            tick_value_currency: Some("PLN".into()),
            currency_profit: Some("USD".into()),
            exchange: Some("NASDAQ".into()),
            isin: None,
            currency_base: Some("USD".into()),
            calc_mode: Some(2),
            sector: None,
            price_basis: PriceBasis::Last,
            volume_min: "0.01".into(),
            volume_max: "100".into(),
            volume_step: "0.01".into(),
            trade_mode: 4,
            stops_level: 10,
            freeze_level: 5,
            filling_mode: 3,
            order_mode: 127,
            expiration_mode: 15,
            trade_execution: 2,
        }],
    };
    let json = serde_json::to_value(view).unwrap();
    assert_eq!(json["source"], "live");
    assert!(json["symbols"][0].get("volumeMin").is_some());
    assert!(json["symbols"][0].get("volume_min").is_none());
    assert_eq!(json["symbols"][0]["pointSize"], "0.1");
    assert_eq!(json["symbols"][0]["contractSize"], "1");
    assert_eq!(json["symbols"][0]["stopsLevel"], 10);
    assert_eq!(json["symbols"][0]["tradeExecution"], 2);
    assert_eq!(json["symbols"][0]["tickValueProfit"], "0.4");
    assert_eq!(json["symbols"][0]["tickValueLoss"], "0.42");
    assert_eq!(json["symbols"][0]["tickValueCurrency"], "PLN");
    assert_eq!(json["symbols"][0]["exchange"], "NASDAQ");
    assert_eq!(json["symbols"][0]["currencyBase"], "USD");
    assert_eq!(json["symbols"][0]["calcMode"], 2);
    assert_eq!(json["symbols"][0]["priceBasis"], "last");
    assert!(json["symbols"][0]["isin"].is_null());
    assert!(json["symbols"][0]["sector"].is_null());
    assert!(json["symbols"][0].get("currency_base").is_none());
    assert!(json["symbols"][0].get("calc_mode").is_none());
}

#[test]
fn symbol_info_accepts_only_the_current_expected_request() {
    let state = BridgeState::with_symbol_cache_path(None);
    let request = SymbolInfoRequest {
        symbol: "NAS100".into(),
    };
    *state.expected_symbol_info.lock().unwrap() = Some(("info-1".into(), request.clone()));
    let result = SymbolInfoResult {
        request_id: "info-1".into(),
        symbol_info: broker_symbol("NAS100"),
    };
    let accepted = accept_symbol_info(&state, result.clone()).unwrap();
    assert_eq!(accepted.len(), 1, "the awaiting chart is answered");
    let accepted = accepted
        .into_iter()
        .next()
        .expect("the awaited chart is answered");
    assert_eq!(accepted.chart.chart_id, state.chart_id);
    let json = serde_json::to_value(&accepted.view).unwrap();
    assert_eq!(json["symbol"], "NAS100");
    assert_eq!(json["contractSize"], "1");
    assert!(state.expected_symbol_info.lock().unwrap().is_none());
    assert!(
        cached_tick_size(&state, "NAS100").is_some(),
        "the answered symbol is remembered"
    );

    *state.expected_symbol_info.lock().unwrap() = Some(("info-2".into(), request));
    assert!(accept_symbol_info(&state, result).unwrap().is_empty());
    assert!(state.expected_symbol_info.lock().unwrap().is_some());
    *state.pending_symbol_info.lock().unwrap() = Some(SymbolInfoRequest {
        symbol: "NAS100".into(),
    });
    assert!(accept_symbol_info(
        &state,
        SymbolInfoResult {
            request_id: "info-2".into(),
            symbol_info: broker_symbol("NAS100"),
        }
    )
    .unwrap()
    .is_empty());
}

/// The state with two open charts whose awaited symbol metadata requests are
/// distinct, returned with the active chart's handle first.
fn state_with_two_charts_awaiting_symbol_info() -> (BridgeState, [BridgeState; 2]) {
    let state = BridgeState::default();
    let first_id = crate::bridge::chart_registry::ChartId::default();
    let second_id = crate::bridge::chart_registry::ChartId::parse("second-chart")
        .expect("chart id should be valid");
    state
        .charts
        .lock()
        .unwrap()
        .show(vec![first_id.clone(), second_id], first_id)
        .expect("showing two charts should succeed");
    let first = state
        .for_chart(None)
        .expect("the active chart should be open");
    let second = state
        .for_chart(Some("second-chart"))
        .expect("the second chart should be open");
    *first.expected_symbol_info.lock().unwrap() = Some((
        "info-first".into(),
        SymbolInfoRequest {
            symbol: "EURUSD".into(),
        },
    ));
    *second.expected_symbol_info.lock().unwrap() = Some((
        "info-second".into(),
        SymbolInfoRequest {
            symbol: "GBPUSD".into(),
        },
    ));
    (state, [first, second])
}

/// Answers the two awaited symbol metadata requests in `arrivals` order and
/// checks each answer reaches its own chart under its own request id.
fn accept_symbol_info_answers(arrivals: [usize; 2]) {
    let (state, charts) = state_with_two_charts_awaiting_symbol_info();
    let requests = ["info-first", "info-second"];
    let symbols = ["EURUSD", "GBPUSD"];
    for index in arrivals {
        let mut accepted = accept_symbol_info(
            &state,
            SymbolInfoResult {
                request_id: requests[index].into(),
                symbol_info: broker_symbol(symbols[index]),
            },
        )
        .unwrap();
        assert_eq!(accepted.len(), 1, "only the awaiting chart is answered");
        let accepted = accepted
            .pop()
            .expect("the awaited request should be accepted");
        assert_eq!(accepted.chart.chart_id, charts[index].chart_id);
        let view = serde_json::to_value(&accepted.view).unwrap();
        assert_eq!(view["symbol"], symbols[index]);
    }
    for chart in &charts {
        assert!(chart.expected_symbol_info.lock().unwrap().is_none());
    }
}

#[test]
fn symbol_info_answers_reach_their_own_charts_active_first() {
    accept_symbol_info_answers([0, 1]);
}

#[test]
fn symbol_info_answers_reach_their_own_charts_background_first() {
    accept_symbol_info_answers([1, 0]);
}

#[test]
fn symbol_info_answer_to_a_closed_chart_is_ignored() {
    let (state, charts) = state_with_two_charts_awaiting_symbol_info();
    let first_id = crate::bridge::chart_registry::ChartId::default();
    state
        .charts
        .lock()
        .unwrap()
        .show(vec![first_id.clone()], first_id)
        .expect("closing the second chart should succeed");
    let closed_answer = SymbolInfoResult {
        request_id: "info-second".into(),
        symbol_info: broker_symbol("GBPUSD"),
    };

    let accepted = accept_symbol_info(&state, closed_answer).unwrap();

    assert!(accepted.is_empty());
    assert!(
        charts[0].expected_symbol_info.lock().unwrap().is_some(),
        "the open chart still awaits its own answer"
    );
}

#[test]
fn quote_view_uses_frontend_camel_case_shape() {
    let value = serde_json::to_value(QuoteView::from(QuoteUpdate {
        symbol: "NAS100".into(),
        time_ms: 1,
        bid: "1".into(),
        ask: "2".into(),
        last: "0".into(),
        volume: 3,
        volume_real: "0".into(),
        flags: 6,
    }))
    .unwrap();
    assert!(value.get("timeMs").is_some());
    assert!(value.get("volumeReal").is_some());
    assert!(value.get("time_ms").is_none());
}

#[test]
fn risk_preview_serializes_estimated_margin_in_camel_case() {
    let value = serde_json::to_value(RiskPreviewView {
        draft_version: 1,
        symbol: "NAS".into(),
        side: OrderSide::Buy,
        currency: "USD".into(),
        entry: "100".into(),
        stop_loss: "90".into(),
        take_profit: None,
        risk_budget: "100".into(),
        volume: "0.41".into(),
        estimated_risk: "98.4".into(),
        estimated_margin: "492".into(),
        estimated_reward: None,
        rr: None,
        quoted_at_ms: 1,
    })
    .unwrap();
    assert_eq!(value["estimatedMargin"], "492");
    assert!(value.get("estimated_margin").is_none());
}

#[test]
fn order_check_result_serializes_ui_event_in_camel_case() {
    let value = serde_json::to_value(OrderCheckResultView {
        draft_version: 7,
        draft_id: "draft-7-1".into(),
        account_login: "123".into(),
        broker_server: "Demo".into(),
        symbol: "NAS".into(),
        side: OrderSide::Buy,
        order_kind: OrderKind::Limit,
        volume: "0.1".into(),
        requested_entry: "100".into(),
        check_price: "100".into(),
        stop_loss: Some("90".into()),
        take_profit: None,
        check_passed: true,
        retcode: 0,
        last_error: 0,
        balance: "1000".into(),
        equity: "1000".into(),
        profit: "0".into(),
        margin: "10".into(),
        free_margin: "990".into(),
        margin_level: "10000".into(),
        comment: "OK".into(),
        checked_at_ms: 1,
        time_in_force: None,
        limit_price: None,
        margin_at_fill: Some("5".into()),
        free_margin_after_fill: Some("985".into()),
        margin_level_after_fill: None,
        margin_risk: MarginRiskView::Unknown,
    })
    .unwrap();
    assert_eq!(value["marginAtFill"], "5");
    assert_eq!(value["freeMarginAfterFill"], "985");
    assert!(value["marginLevelAfterFill"].is_null());
    assert_eq!(value["marginRisk"], "unknown");
    assert!(value.get("margin_at_fill").is_none());
    assert!(value.get("margin_risk").is_none());
    assert_eq!(value["draftVersion"], 7);
    assert!(
        value.get("timeInForce").is_some(),
        "new echo fields are camelCase"
    );
    assert!(value.get("time_in_force").is_none());
    assert!(value.get("limitPrice").is_some());
    assert_eq!(value["draftId"], "draft-7-1");
    assert_eq!(value["lastError"], 0);
    assert_eq!(value["freeMargin"], "990");
    assert!(value.get("draft_version").is_none());
    assert!(value.get("last_error").is_none());
    assert!(value.get("free_margin").is_none());
}

#[test]
fn account_view_uses_frontend_camel_case_shape_and_identity_is_checked() {
    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-1".into());
    *state.status.lock().unwrap() = BridgeStatus {
        state: BridgeConnectionState::Connected,
        protocol_version: "1".into(),
        terminal: None,
        account: Some("123".into()),
        server: Some("Demo".into()),
        last_heartbeat: None,
        message: None,
        market_session: None,
        market_sessions: Vec::new(),
        broker_utc_offset_minutes: None,
        supported_timeframes: vec!["M1".into(), "M5".into()],
        partial_close: false,
        other_symbol_series: false,
        history_reader_connected: false,
        trading_enabled: false,
        component_outdated: false,
        token_mismatch: false,
    };
    let account = AccountSnapshot {
        account_login: "123".into(),
        broker_server: "Demo".into(),
        currency: "USD".into(),
        currency_digits: 2,
        balance: "1".into(),
        equity: "1".into(),
        margin: "0".into(),
        free_margin: "1".into(),
        margin_level: "0".into(),
        leverage: 1,
        margin_mode: 0,
        trade_allowed: true,
        expert_allowed: false,
        account_trade_mode: 0,
        account_trade_mode_name: "demo".into(),
        account_company: Some("Raw Trading Ltd".into()),
        account_name: None,
        margin_call_level: Some("100".into()),
        stop_out_level: Some("50".into()),
        margin_levels_mode: Some(0),
        margin_levels_unit: "percent".into(),
    };
    let view = accept_account(&state, "session-1", account.clone())
        .unwrap()
        .unwrap();
    let json = serde_json::to_value(view).unwrap();
    assert_eq!(json["marginCallLevel"], "100");
    assert_eq!(json["stopOutLevel"], "50");
    assert_eq!(json["marginLevelsMode"], 0);
    assert_eq!(json["marginLevelsUnit"], "percent");
    assert!(json.get("margin_call_level").is_none());
    assert!(json.get("margin_levels_unit").is_none());
    assert!(json.get("accountLogin").is_some());
    assert!(json.get("account_login").is_none());
    assert_eq!(json["accountTradeMode"], 0);
    assert_eq!(json["accountTradeModeName"], "demo");
    assert!(json.get("account_trade_mode").is_none());
    assert!(json.get("account_trade_mode_name").is_none());
    assert_eq!(json["accountCompany"], "Raw Trading Ltd");
    assert!(json.get("account_company").is_none());
    assert!(accept_account(&state, "old", account.clone())
        .unwrap()
        .is_none());
    assert!(accept_account(
        &state,
        "session-1",
        AccountSnapshot {
            broker_server: "Other".into(),
            ..account
        }
    )
    .is_err());
}

#[test]
fn portfolio_view_serializes_broker_server_only_when_present() {
    let snapshot = PortfolioSnapshot {
        account_login: "123".into(),
        captured_at_ms: 1,
        positions: vec![],
        orders: vec![],
    };
    let unbound = serde_json::to_value(PortfolioView::from(snapshot.clone())).unwrap();
    assert!(unbound.get("brokerServer").is_none());
    assert!(unbound.get("broker_server").is_none());

    let bound = serde_json::to_value(
        PortfolioView::from(snapshot).with_broker_server("Broker-Demo".into()),
    )
    .unwrap();
    assert_eq!(bound["brokerServer"], "Broker-Demo");
    assert!(bound.get("broker_server").is_none());
}
