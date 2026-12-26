//! The order commands as the frontend calls them, on Tauri's managed state: a command that answers without
//! doing its work fails here.
//!
//! Not on Windows: a test binary that builds a Tauri app imports a dialog function only a binary with the app's
//! manifest can load, so no test there would start. The commands hold no platform code.
use super::common::*;
use super::dispatch::temp_adapter_state;
use super::*;
use tauri::test::{mock_app, MockRuntime};
use tauri::{App, Manager};

/// The app state the order commands read: a connected bridge on NAS and an adapter that accepts commands.
struct CommandHost {
    app: App<MockRuntime>,
    bridge: BridgeState,
    adapter: ExecutionAdapterState,
    journal: std::path::PathBuf,
}

impl CommandHost {
    fn new() -> Self {
        let bridge = ready_state_with_result(order_check_result_for_test());
        let (journal, adapter) = temp_adapter_state();
        let app = mock_app();
        app.manage(bridge.clone());
        app.manage(adapter.clone());
        Self {
            app,
            bridge,
            adapter,
            journal,
        }
    }

    fn queued(&self) -> usize {
        self.adapter.queue_status().pending
    }

    fn check(&self, order: OrderDraft) -> Result<(), String> {
        request_order_check(
            self.app.state(),
            order.account_login.into(),
            order.broker_server.into(),
            order.symbol.into(),
            order.side.into(),
            order.order_kind.into(),
            "0.1".into(),
            "100".into(),
            Some(order.stop_loss.into()),
            None,
            None,
            order.limit_price.map(str::to_owned),
            8,
        )
    }

    /// The check waiting for the terminal, with the draft version it was asked under.
    fn pending_check(&self) -> Option<(OrderCheckRequest, u64)> {
        self.bridge.pending_order_check.lock().unwrap().clone()
    }

    fn request_risk(&self, symbol: &str) -> Result<(), String> {
        request_risk_preview(
            self.app.state(),
            symbol.into(),
            "buy".into(),
            "100".into(),
            "90".into(),
            None,
            "25".into(),
            None,
            None,
            8,
        )
    }
}

impl Drop for CommandHost {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.journal);
    }
}

/// The parts of an order check the cases vary.
#[derive(Clone, Copy)]
struct OrderDraft {
    account_login: &'static str,
    broker_server: &'static str,
    symbol: &'static str,
    side: &'static str,
    order_kind: &'static str,
    stop_loss: &'static str,
    limit_price: Option<&'static str>,
}

const BUY_LIMIT: OrderDraft = OrderDraft {
    account_login: "123",
    broker_server: "Demo",
    symbol: "NAS",
    side: "buy",
    order_kind: "limit",
    stop_loss: "90",
    limit_price: None,
};

#[test]
fn each_order_command_queues_its_own_command() {
    let host = CommandHost::new();

    submit_order(
        host.app.state(),
        host.app.state(),
        "draft-7-1".into(),
        "123".into(),
        "Demo".into(),
        "NAS".into(),
        "buy".into(),
        "limit".into(),
        "0.1".into(),
        "100".into(),
        Some("90".into()),
        None,
        None,
        None,
    )
    .unwrap();
    assert_eq!(host.queued(), 1, "submit_order");

    modify_order(
        host.app.state(),
        host.app.state(),
        "123".into(),
        "Demo".into(),
        "position".into(),
        "9001".into(),
        Some("99".into()),
        None,
        None,
    )
    .unwrap();
    assert_eq!(host.queued(), 2, "modify_order");

    let close_id = close_position(
        host.app.state(),
        host.app.state(),
        "123".into(),
        "Demo".into(),
        "9001".into(),
        None,
    )
    .unwrap();
    assert!(
        close_id.starts_with("cmd-"),
        "close_position answers the id of the command it queued: {close_id}"
    );
    assert_eq!(host.queued(), 3, "close_position");

    cancel_order(
        host.app.state(),
        host.app.state(),
        "123".into(),
        "Demo".into(),
        "7001".into(),
    )
    .unwrap();
    assert_eq!(host.queued(), 4, "cancel_order");
}

#[test]
fn an_order_check_queues_the_side_and_kind_it_was_asked_for() {
    let cases = [
        (
            "buy",
            "market",
            "90",
            None,
            OrderSide::Buy,
            OrderKind::Market,
        ),
        (
            "sell",
            "limit",
            "110",
            None,
            OrderSide::Sell,
            OrderKind::Limit,
        ),
        ("buy", "stop", "90", None, OrderSide::Buy, OrderKind::Stop),
        (
            "sell",
            "stop_limit",
            "110",
            Some("100"),
            OrderSide::Sell,
            OrderKind::StopLimit,
        ),
    ];
    for (side, order_kind, stop_loss, limit_price, expected_side, expected_kind) in cases {
        let host = CommandHost::new();
        host.check(OrderDraft {
            side,
            order_kind,
            stop_loss,
            limit_price,
            ..BUY_LIMIT
        })
        .unwrap();
        let (request, draft_version) = host.pending_check().expect("the check waits for MT5");
        assert_eq!(request.side, expected_side, "{side} {order_kind}");
        assert_eq!(request.order_kind, expected_kind, "{side} {order_kind}");
        assert_eq!(request.account_login, "123");
        assert_eq!(request.broker_server, "Demo");
        assert_eq!(request.symbol, "NAS");
        assert_eq!(draft_version, 8);
    }
}

/// Asserts that an order check is refused with `expected` and leaves nothing for the terminal.
fn assert_check_refused(host: &CommandHost, order: OrderDraft, expected: &str) {
    assert_eq!(host.check(order).unwrap_err(), expected);
    assert!(
        host.pending_check().is_none(),
        "a refused check never reaches MT5: {expected}"
    );
}

#[test]
fn an_order_check_needs_a_live_session() {
    let without_session = CommandHost::new();
    *without_session.bridge.current_session.lock().unwrap() = None;
    assert_check_refused(&without_session, BUY_LIMIT, "bridge is not connected");

    let disconnected = CommandHost::new();
    disconnected.bridge.status.lock().unwrap().state = BridgeConnectionState::Disconnected;
    assert_check_refused(&disconnected, BUY_LIMIT, "bridge is not connected");
}

#[test]
fn an_order_check_is_refused_when_only_the_login_or_only_the_server_differs() {
    let snapshot_mismatch = "account snapshot does not match connected account";
    let other_login = CommandHost::new();
    other_login.bridge.status.lock().unwrap().account = Some("999".into());
    assert_check_refused(&other_login, BUY_LIMIT, snapshot_mismatch);
    let other_server = CommandHost::new();
    other_server.bridge.status.lock().unwrap().server = Some("Live".into());
    assert_check_refused(&other_server, BUY_LIMIT, snapshot_mismatch);

    let request_mismatch = "requested account does not match account snapshot";
    let host = CommandHost::new();
    let for_other_login = OrderDraft {
        account_login: "999",
        ..BUY_LIMIT
    };
    assert_check_refused(&host, for_other_login, request_mismatch);
    let for_other_server = OrderDraft {
        broker_server: "Live",
        ..BUY_LIMIT
    };
    assert_check_refused(&host, for_other_server, request_mismatch);
}

#[test]
fn checks_and_risk_previews_are_refused_for_a_symbol_the_chart_does_not_show() {
    let host = CommandHost::new();
    let other_symbol = OrderDraft {
        symbol: "EURUSD",
        ..BUY_LIMIT
    };
    assert_check_refused(
        &host,
        other_symbol,
        "order check symbol does not match active chart",
    );
    assert_eq!(
        host.request_risk("EURUSD").unwrap_err(),
        "risk symbol does not match active chart"
    );
    assert!(host.bridge.pending_risk.lock().unwrap().is_none());
}

#[test]
fn a_risk_preview_request_waits_for_the_terminal() {
    let host = CommandHost::new();
    host.request_risk("NAS").unwrap();

    let (request, risk, _, draft_version) = host
        .bridge
        .pending_risk
        .lock()
        .unwrap()
        .clone()
        .expect("the risk request waits for MT5");
    assert_eq!(request.symbol, "NAS");
    assert_eq!(request.side, OrderSide::Buy);
    assert_eq!(risk, rust_decimal::Decimal::from(25));
    assert_eq!(draft_version, 8);
}

#[test]
fn a_risk_projection_sizes_the_moved_stop_from_the_last_quote() {
    let host = CommandHost::new();
    *host.bridge.last_risk_quote.lock().unwrap() =
        Some(("session-1".into(), super::risk_sizing::quote()));

    let view = project_risk_preview(
        host.app.state(),
        "NAS".into(),
        "buy".into(),
        "100".into(),
        "80".into(),
        None,
        "100".into(),
        None,
        "100".into(),
        8,
        None,
    )
    .unwrap()
    .expect("the last quote covers this draft");
    assert_eq!(view.volume, "0.2");
    assert_eq!(view.estimated_risk, "96");
}
