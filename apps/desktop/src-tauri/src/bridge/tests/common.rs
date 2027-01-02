//! Test fixtures shared across the bridge test modules.

use super::*;

/// `message` as the raw envelope the bridge's market-frame readers decode: the
/// payload stays the JSON text the wire carried.
pub(super) fn raw_envelope(message: Envelope) -> RawEnvelope {
    let payload = serde_json::to_string(&message.payload).expect("the payload encodes");
    RawEnvelope {
        v: message.v,
        message_type: message.message_type,
        id: message.id,
        session_id: message.session_id,
        sent_at_ms: message.sent_at_ms,
        payload: serde_json::value::RawValue::from_string(payload).expect("payload encodes"),
    }
}

pub(super) fn broker_symbol(symbol: &str) -> BrokerSymbol {
    BrokerSymbol {
        symbol: symbol.into(),
        description: "Nasdaq".into(),
        digits: 1,
        tick_size: "0.1".into(),
        point_size: "0.1".into(),
        contract_size: "1".into(),
        tick_value_profit: None,
        tick_value_loss: None,
        tick_value_currency: None,
        currency_profit: None,
        exchange: None,
        isin: None,
        currency_base: None,
        calc_mode: None,
        sector: None,
        chart_mode: None,
        quote_sessions: None,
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
    }
}

pub(super) fn order_check_result_for_test() -> OrderCheckResult {
    OrderCheckResult {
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
        margin_at_fill: None,
        account_margin_used: None,
        account_free_margin: None,
        account_equity: None,
    }
}

pub(super) fn ready_state_with_result(result: OrderCheckResult) -> BridgeState {
    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-1".into());
    *state.status.lock().unwrap() = BridgeStatus {
        state: BridgeConnectionState::Connected,
        account: Some("123".into()),
        server: Some("Demo".into()),
        // Open session for the active chart symbol so submission tests reach
        // the queue; market-session gate tests override this explicitly.
        market_session: Some(MarketSessionView {
            symbol: "NAS".into(),
            is_open: true,
            trade_mode: 4,
            server_time_ms: crate::test_clock::broker_morning_ms(),
        }),
        ..BridgeStatus::default()
    };
    *state.account.lock().unwrap() = Some(AccountView {
        account_login: "123".into(),
        broker_server: "Demo".into(),
        currency: "USD".into(),
        currency_digits: 2,
        balance: "1000".into(),
        equity: "1000".into(),
        margin: "10".into(),
        free_margin: "990".into(),
        margin_level: "10000".into(),
        leverage: 100,
        margin_mode: 0,
        trade_allowed: true,
        expert_allowed: true,
        account_trade_mode: 0,
        account_trade_mode_name: "demo".into(),
        account_company: None,
        account_name: None,
        margin_call_level: None,
        stop_out_level: None,
        margin_levels_mode: None,
        margin_levels_unit: "unknown".into(),
    });
    *state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some("NAS".into()),
        ..MarketSnapshot::default()
    };
    *state.validated_order_check.lock().unwrap() = Some(ValidatedOrderCheck {
        result,
        draft_version: 7,
    });
    state
}

/// A connected bridge whose validated draft is a valid limit order for `symbol`.
pub(super) fn ready_bridge_for(symbol: &str) -> BridgeState {
    ready_state_with_result(OrderCheckResult {
        symbol: symbol.into(),
        ..order_check_result_for_test()
    })
}

/// Reports the market session the EA last observed for `symbol`.
pub(super) fn report_market_session(bridge: &BridgeState, symbol: &str, is_open: bool) {
    bridge.status.lock().unwrap().market_session = Some(MarketSessionView {
        symbol: symbol.into(),
        is_open,
        trade_mode: 4,
        server_time_ms: crate::test_clock::broker_morning_ms(),
    });
}

/// Submits a valid buy limit order for `symbol` through the path that reaches
/// the queue once every gate passes.
pub(super) fn submit_valid_order(
    bridge: &BridgeState,
    adapter: &ExecutionAdapterState,
    symbol: &str,
) -> Result<(), String> {
    queue_submit_order(
        bridge,
        adapter,
        "draft-7-1".into(),
        "123".into(),
        "Demo".into(),
        symbol.into(),
        "buy".into(),
        "limit".into(),
        "0.1".into(),
        "100".into(),
        Some("90".into()),
        None,
        None,
        None,
    )
}

/// Records every event the bridge would emit to the frontend, in emission order.
#[derive(Default)]
pub(super) struct RecordedEvents {
    emitted: Mutex<Vec<(String, serde_json::Value)>>,
}

impl RecordedEvents {
    /// Every payload published under `name`, in emission order.
    pub(super) fn named(&self, name: &str) -> Vec<serde_json::Value> {
        self.emitted
            .lock()
            .expect("events mutex poisoned")
            .iter()
            .filter(|(event, _)| event == name)
            .map(|(_, payload)| payload.clone())
            .collect()
    }
}

/// Parses one emitted payload and appends it to `emitted`, the way every test
/// event recorder stores what the bridge published.
pub(super) fn push_emitted_payload(
    emitted: &Mutex<Vec<(String, serde_json::Value)>>,
    event: &str,
    json: String,
) {
    let payload = serde_json::from_str(&json).expect("event payload is valid JSON");
    emitted
        .lock()
        .expect("events mutex poisoned")
        .push((event.to_owned(), payload));
}

impl BridgeEvents for RecordedEvents {
    fn emit_json(&self, event: &str, json: String) {
        push_emitted_payload(&self.emitted, event, json);
    }
}
