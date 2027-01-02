use super::*;
use crate::protocol::test_cases::{assert_each_change_is_accepted, assert_each_change_is_rejected};
use crate::protocol::tests::{reconcile_request, reconcile_snapshot};

fn open_position(position_id: &str) -> OpenPosition {
    OpenPosition {
        position_id: position_id.to_owned(),
        ticket: "t1".to_owned(),
        symbol: "NAS100".to_owned(),
        side: OrderSide::Buy,
        volume: "1".to_owned(),
        price_open: "10".to_owned(),
        price_current: "11".to_owned(),
        stop_loss: None,
        take_profit: None,
        stop_loss_profit: None,
        take_profit_profit: None,
        profit: "1".to_owned(),
        swap: "0".to_owned(),
        time_ms: 1,
        magic: "42".to_owned(),
        volume_min: None,
        volume_step: None,
    }
}

fn pending_order(order_id: &str) -> PendingOrder {
    PendingOrder {
        order_id: order_id.to_owned(),
        symbol: "NAS100".to_owned(),
        order_type: "buy_limit".to_owned(),
        state: "placed".to_owned(),
        volume_initial: "1".to_owned(),
        volume_current: "1".to_owned(),
        price_open: "10".to_owned(),
        price_current: "11".to_owned(),
        stop_loss: None,
        take_profit: None,
        stop_loss_profit: None,
        take_profit_profit: None,
        time_setup_ms: 1,
        expiration_ms: None,
        magic: "42".to_owned(),
    }
}

fn portfolio() -> PortfolioSnapshot {
    PortfolioSnapshot {
        account_login: "123".to_owned(),
        captured_at_ms: 1,
        positions: vec![open_position("p1")],
        orders: vec![pending_order("a1")],
    }
}

fn snapshot_with_position() -> ReconcileSnapshot {
    let mut snapshot = reconcile_snapshot();
    snapshot.positions = vec![open_position("p1")];
    snapshot
}

fn snapshot_with_active_order() -> ReconcileSnapshot {
    let mut snapshot = reconcile_snapshot();
    snapshot.active_orders = vec![pending_order("a1")];
    snapshot
}

fn open_positions(count: usize) -> Vec<OpenPosition> {
    (0..count)
        .map(|index| open_position(&format!("p{index}")))
        .collect()
}

fn pending_orders(count: usize) -> Vec<PendingOrder> {
    (0..count)
        .map(|index| pending_order(&format!("a{index}")))
        .collect()
}

fn history_orders_like(template: &HistoryOrder, count: usize) -> Vec<HistoryOrder> {
    (0..count)
        .map(|index| HistoryOrder {
            order_id: format!("o{index}"),
            ..template.clone()
        })
        .collect()
}

fn history_deals_like(template: &HistoryDeal, count: usize) -> Vec<HistoryDeal> {
    (0..count)
        .map(|index| HistoryDeal {
            deal_id: format!("d{index}"),
            ..template.clone()
        })
        .collect()
}

fn reconcile_error(request: &ReconcileRequest) -> ReconcileError {
    ReconcileError {
        request_id: request.request_id.clone(),
        code: "HISTORY_UNAVAILABLE".to_owned(),
        message: "history not loaded".to_owned(),
    }
}

#[test]
fn open_position_rejects_invalid_position_identity() {
    assert_each_change_is_rejected(
        &open_position("p1"),
        &[
            ("position id empty", |position| position.position_id.clear()),
            ("ticket empty", |position| position.ticket.clear()),
            ("symbol blank", |position| position.symbol = " ".to_owned()),
            ("time before epoch", |position| position.time_ms = -1),
        ],
        OpenPosition::validate,
        "invalid position identity",
    );
}

#[test]
fn open_position_accepts_epoch_time() {
    assert_each_change_is_accepted(
        &open_position("p1"),
        &[("time at epoch", |position| position.time_ms = 0)],
        OpenPosition::validate,
    );
}

#[test]
fn pending_order_rejects_invalid_order_identity() {
    assert_each_change_is_rejected(
        &pending_order("a1"),
        &[
            ("order id empty", |order| order.order_id.clear()),
            ("symbol blank", |order| order.symbol = " ".to_owned()),
            ("unknown order type", |order| {
                order.order_type = "buy".to_owned()
            }),
            ("state blank", |order| order.state = " ".to_owned()),
            ("state too long", |order| order.state = "x".repeat(65)),
            ("setup time before epoch", |order| order.time_setup_ms = -1),
            ("expiration before epoch", |order| {
                order.expiration_ms = Some(-1)
            }),
        ],
        PendingOrder::validate,
        "invalid order identity",
    );
}

#[test]
fn pending_order_accepts_boundary_identity_values() {
    assert_each_change_is_accepted(
        &pending_order("a1"),
        &[
            ("buy limit", |order| {
                order.order_type = "buy_limit".to_owned()
            }),
            ("sell limit", |order| {
                order.order_type = "sell_limit".to_owned()
            }),
            ("buy stop", |order| order.order_type = "buy_stop".to_owned()),
            ("sell stop", |order| {
                order.order_type = "sell_stop".to_owned()
            }),
            ("buy stop limit", |order| {
                order.order_type = "buy_stop_limit".to_owned()
            }),
            ("sell stop limit", |order| {
                order.order_type = "sell_stop_limit".to_owned()
            }),
            ("state at limit", |order| order.state = "x".repeat(64)),
            ("setup time at epoch", |order| order.time_setup_ms = 0),
            ("expiration at epoch", |order| order.expiration_ms = Some(0)),
            ("current price zero", |order| {
                order.price_current = "0".to_owned()
            }),
        ],
        PendingOrder::validate,
    );
}

#[test]
fn pending_order_rejects_negative_current_price() {
    assert_each_change_is_rejected(
        &pending_order("a1"),
        &[("current price negative", |order| {
            order.price_current = "-1".to_owned();
        })],
        PendingOrder::validate,
        "decimal must be nonnegative",
    );
}

#[test]
fn pending_order_rejects_zero_stop_levels() {
    assert_each_change_is_rejected(
        &pending_order("a1"),
        &[
            ("stop loss zero", |order| {
                order.stop_loss = Some("0".to_owned());
            }),
            ("take profit zero", |order| {
                order.take_profit = Some("0".to_owned());
            }),
        ],
        PendingOrder::validate,
        "decimal must be positive",
    );
}

#[test]
fn reconcile_request_rejects_invalid_request() {
    assert_each_change_is_rejected(
        &reconcile_request(),
        &[
            ("request id empty", |request| request.request_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("history start before epoch", |request| {
                request.history_from_ms = -1
            }),
            ("no history orders", |request| {
                request.max_history_orders = 0
            }),
            ("too many history orders", |request| {
                request.max_history_orders = 1001
            }),
            ("no history deals", |request| request.max_history_deals = 0),
            ("too many history deals", |request| {
                request.max_history_deals = 1001
            }),
        ],
        ReconcileRequest::validate,
        "invalid reconciliation request",
    );
}

#[test]
fn reconcile_request_accepts_boundary_limits() {
    assert_each_change_is_accepted(
        &reconcile_request(),
        &[
            ("history start at epoch", |request| {
                request.history_from_ms = 0
            }),
            ("both maxima at lower bound", |request| {
                request.max_history_orders = 1;
                request.max_history_deals = 1;
            }),
            ("both maxima at upper bound", |request| {
                request.max_history_orders = 1000;
                request.max_history_deals = 1000;
            }),
        ],
        ReconcileRequest::validate,
    );
}

#[test]
fn reconcile_snapshot_rejects_invalid_snapshot() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[
            ("request id mismatch", |snapshot| {
                snapshot.request_id = "other".to_owned();
            }),
            ("account login mismatch", |snapshot| {
                snapshot.account_login = "other".to_owned();
            }),
            ("broker server mismatch", |snapshot| {
                snapshot.broker_server = "other".to_owned();
            }),
            ("snapshot id empty", |snapshot| snapshot.snapshot_id.clear()),
            ("history start mismatch", |snapshot| {
                snapshot.history_from_ms = 101;
            }),
            ("history end before start", |snapshot| {
                snapshot.history_to_ms = 99;
            }),
            ("window beyond lookahead", |snapshot| {
                snapshot.captured_at_ms = snapshot.history_to_ms - HISTORY_WINDOW_LOOKAHEAD_MS - 1;
            }),
            ("incomplete sequence regression", |snapshot| {
                snapshot.sequence_after = 3;
                snapshot.complete = false;
            }),
            ("complete sequence regression", |snapshot| {
                snapshot.sequence_after = 5;
                snapshot.complete = true;
            }),
            ("too many positions", |snapshot| {
                snapshot.positions = open_positions(501);
            }),
            ("too many active orders", |snapshot| {
                snapshot.active_orders = pending_orders(501);
            }),
            ("too many history orders", |snapshot| {
                let template = snapshot.history_orders[0].clone();
                snapshot.history_orders = history_orders_like(&template, 3);
            }),
            ("too many history deals", |snapshot| {
                let template = snapshot.history_deals[0].clone();
                snapshot.history_deals = history_deals_like(&template, 3);
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "invalid reconciliation snapshot",
    );
}

#[test]
fn reconcile_snapshot_accepts_boundary_limits() {
    let request = reconcile_request();
    assert_each_change_is_accepted(
        &reconcile_snapshot(),
        &[
            ("empty history window", |snapshot| {
                snapshot.history_to_ms = 100;
                snapshot.history_orders.clear();
                snapshot.history_deals.clear();
            }),
            ("five hundred positions and active orders", |snapshot| {
                snapshot.positions = open_positions(500);
                snapshot.active_orders = pending_orders(500);
            }),
            ("two history orders and deals", |snapshot| {
                let order_template = snapshot.history_orders[0].clone();
                snapshot.history_orders = history_orders_like(&order_template, 2);
                let deal_template = snapshot.history_deals[0].clone();
                snapshot.history_deals = history_deals_like(&deal_template, 2);
            }),
        ],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn reconcile_snapshot_accepts_maximum_history_within_request_limits() {
    let mut request = reconcile_request();
    request.max_history_orders = 1000;
    request.max_history_deals = 1000;
    assert_each_change_is_accepted(
        &reconcile_snapshot(),
        &[("one thousand history orders and deals", |snapshot| {
            let order_template = snapshot.history_orders[0].clone();
            snapshot.history_orders = history_orders_like(&order_template, 1000);
            let deal_template = snapshot.history_deals[0].clone();
            snapshot.history_deals = history_deals_like(&deal_template, 1000);
        })],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn reconcile_snapshot_rejects_invalid_position_identity() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &snapshot_with_position(),
        &[
            ("position id too long", |snapshot| {
                snapshot.positions[0].position_id = "x".repeat(129);
            }),
            ("ticket too long", |snapshot| {
                snapshot.positions[0].ticket = "x".repeat(129);
            }),
            ("symbol too long", |snapshot| {
                snapshot.positions[0].symbol = "x".repeat(129);
            }),
            ("magic empty", |snapshot| {
                snapshot.positions[0].magic.clear()
            }),
            ("duplicate position id", |snapshot| {
                snapshot.positions = vec![open_position("p1"), open_position("p1")];
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "invalid position identity",
    );
}

#[test]
fn reconcile_snapshot_rejects_invalid_active_order_identity() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &snapshot_with_active_order(),
        &[
            ("order id too long", |snapshot| {
                snapshot.active_orders[0].order_id = "x".repeat(129);
            }),
            ("symbol too long", |snapshot| {
                snapshot.active_orders[0].symbol = "x".repeat(129);
            }),
            ("state untrimmed", |snapshot| {
                snapshot.active_orders[0].state = " placed".to_owned();
            }),
            ("magic empty", |snapshot| {
                snapshot.active_orders[0].magic.clear()
            }),
            ("duplicate order id", |snapshot| {
                snapshot.active_orders = vec![pending_order("a1"), pending_order("a1")];
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "invalid active order identity",
    );
}

#[test]
fn reconcile_snapshot_rejects_invalid_history_order() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[
            ("order id empty", |snapshot| {
                snapshot.history_orders[0].order_id.clear();
            }),
            ("position id empty", |snapshot| {
                snapshot.history_orders[0].position_id = Some(String::new());
            }),
            ("symbol empty", |snapshot| {
                snapshot.history_orders[0].symbol.clear();
            }),
            ("magic empty", |snapshot| {
                snapshot.history_orders[0].magic.clear();
            }),
            ("order type empty", |snapshot| {
                snapshot.history_orders[0].order_type.clear();
            }),
            ("state empty", |snapshot| {
                snapshot.history_orders[0].state.clear();
            }),
            ("comment too long", |snapshot| {
                snapshot.history_orders[0].comment = Some("x".repeat(257));
            }),
            ("setup time before epoch", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = -1;
            }),
            ("setup time after done", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = 121;
            }),
            ("done before history window", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = 90;
                snapshot.history_orders[0].time_done_ms = 99;
            }),
            ("done after history window", |snapshot| {
                snapshot.history_orders[0].time_done_ms = 201;
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "invalid history order",
    );
}

#[test]
fn reconcile_snapshot_accepts_history_order_boundaries() {
    let request = reconcile_request();
    assert_each_change_is_accepted(
        &reconcile_snapshot(),
        &[
            ("position id absent", |snapshot| {
                snapshot.history_orders[0].position_id = None;
            }),
            ("comment empty", |snapshot| {
                snapshot.history_orders[0].comment = Some(String::new());
            }),
            ("comment at limit", |snapshot| {
                snapshot.history_orders[0].comment = Some("x".repeat(256));
            }),
            ("setup time at epoch", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = 0;
            }),
            ("setup time equal to done", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = 120;
            }),
            ("completion at window start", |snapshot| {
                snapshot.history_orders[0].time_setup_ms = 100;
                snapshot.history_orders[0].time_done_ms = 100;
            }),
            ("completion at window end", |snapshot| {
                snapshot.history_orders[0].time_done_ms = 200;
            }),
        ],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn reconcile_snapshot_rejects_zero_history_order_stop_levels() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[
            ("stop loss zero", |snapshot| {
                snapshot.history_orders[0].stop_loss = Some("0".to_owned());
            }),
            ("take profit zero", |snapshot| {
                snapshot.history_orders[0].take_profit = Some("0".to_owned());
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "decimal must be positive",
    );
}

#[test]
fn reconcile_snapshot_rejects_duplicate_history_order_id() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[("duplicate history order", |snapshot| {
            let duplicate = snapshot.history_orders[0].clone();
            snapshot.history_orders.push(duplicate);
        })],
        |snapshot| snapshot.validate(&request),
        "duplicate history order id",
    );
}

#[test]
fn reconcile_snapshot_rejects_invalid_history_deal() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[
            ("deal id empty", |snapshot| {
                snapshot.history_deals[0].deal_id.clear();
            }),
            ("order id empty", |snapshot| {
                snapshot.history_deals[0].order_id.clear();
            }),
            ("position id empty", |snapshot| {
                snapshot.history_deals[0].position_id = Some(String::new());
            }),
            ("symbol empty", |snapshot| {
                snapshot.history_deals[0].symbol.clear();
            }),
            ("magic empty", |snapshot| {
                snapshot.history_deals[0].magic.clear();
            }),
            ("deal type empty", |snapshot| {
                snapshot.history_deals[0].deal_type.clear();
            }),
            ("entry empty", |snapshot| {
                snapshot.history_deals[0].entry.clear();
            }),
            ("comment too long", |snapshot| {
                snapshot.history_deals[0].comment = Some("x".repeat(257));
            }),
            ("time before history window", |snapshot| {
                snapshot.history_deals[0].time_ms = 99;
            }),
            ("time after history window", |snapshot| {
                snapshot.history_deals[0].time_ms = 201;
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "invalid history deal",
    );
}

#[test]
fn reconcile_snapshot_accepts_history_deal_boundaries() {
    let request = reconcile_request();
    assert_each_change_is_accepted(
        &reconcile_snapshot(),
        &[
            ("position id absent", |snapshot| {
                snapshot.history_deals[0].position_id = None;
            }),
            ("comment empty", |snapshot| {
                snapshot.history_deals[0].comment = Some(String::new());
            }),
            ("comment at limit", |snapshot| {
                snapshot.history_deals[0].comment = Some("x".repeat(256));
            }),
            ("time at window start", |snapshot| {
                snapshot.history_deals[0].time_ms = 100;
            }),
            ("time at window end", |snapshot| {
                snapshot.history_deals[0].time_ms = 200;
            }),
        ],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn reconcile_snapshot_rejects_duplicate_history_deal_id() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_snapshot(),
        &[("duplicate history deal", |snapshot| {
            let duplicate = snapshot.history_deals[0].clone();
            snapshot.history_deals.push(duplicate);
        })],
        |snapshot| snapshot.validate(&request),
        "duplicate history deal id",
    );
}

#[test]
fn reconcile_error_rejects_invalid_error() {
    let request = reconcile_request();
    assert_each_change_is_rejected(
        &reconcile_error(&request),
        &[
            ("request id mismatch", |error| {
                error.request_id = "other".to_owned();
            }),
            ("code empty", |error| error.code.clear()),
            ("code too long", |error| error.code = "x".repeat(65)),
            ("message empty", |error| error.message.clear()),
            ("message too long", |error| error.message = "x".repeat(257)),
        ],
        |error| error.validate(&request),
        "invalid reconciliation error",
    );
}

#[test]
fn portfolio_rejects_invalid_portfolio_snapshot() {
    assert_each_change_is_rejected(
        &portfolio(),
        &[
            ("account login blank", |snapshot| {
                snapshot.account_login = " ".to_owned();
            }),
            ("captured before epoch", |snapshot| {
                snapshot.captured_at_ms = -1
            }),
            ("too many positions", |snapshot| {
                snapshot.positions = open_positions(501);
            }),
            ("too many orders", |snapshot| {
                snapshot.orders = pending_orders(501);
            }),
        ],
        PortfolioSnapshot::validate,
        "invalid portfolio snapshot",
    );
}

#[test]
fn portfolio_accepts_boundary_limits() {
    assert_each_change_is_accepted(
        &portfolio(),
        &[
            ("captured at epoch", |snapshot| snapshot.captured_at_ms = 0),
            ("five hundred positions and orders", |snapshot| {
                snapshot.positions = open_positions(500);
                snapshot.orders = pending_orders(500);
            }),
        ],
        PortfolioSnapshot::validate,
    );
}

#[test]
fn portfolio_rejects_duplicate_position_id() {
    assert_each_change_is_rejected(
        &portfolio(),
        &[("duplicate position", |snapshot| {
            snapshot.positions.push(open_position("p1"));
        })],
        PortfolioSnapshot::validate,
        "duplicate position id",
    );
}

#[test]
fn portfolio_rejects_duplicate_order_id() {
    assert_each_change_is_rejected(
        &portfolio(),
        &[("duplicate order", |snapshot| {
            snapshot.orders.push(pending_order("a1"));
        })],
        PortfolioSnapshot::validate,
        "duplicate order id",
    );
}

fn account_snapshot() -> AccountSnapshot {
    AccountSnapshot {
        account_login: "123".to_owned(),
        broker_server: "Demo".to_owned(),
        currency: "USD".to_owned(),
        currency_digits: 2,
        balance: "1000".to_owned(),
        equity: "1000".to_owned(),
        margin: "10".to_owned(),
        free_margin: "990".to_owned(),
        margin_level: "10000".to_owned(),
        leverage: 100,
        margin_mode: 0,
        trade_allowed: true,
        expert_allowed: true,
        account_trade_mode: 0,
        account_trade_mode_name: "demo".to_owned(),
        account_company: None,
        account_name: None,
        margin_call_level: None,
        stop_out_level: None,
        margin_levels_mode: None,
        margin_levels_unit: "percent".to_owned(),
    }
}

#[test]
fn account_snapshot_rejects_invalid_identity() {
    assert_each_change_is_rejected(
        &account_snapshot(),
        &[
            ("account login blank", |account| {
                account.account_login = " ".to_owned()
            }),
            ("broker server blank", |account| {
                account.broker_server = " ".to_owned()
            }),
            ("currency blank", |account| {
                account.currency = " ".to_owned()
            }),
            ("leverage zero", |account| account.leverage = 0),
            ("currency digits above maximum", |account| {
                account.currency_digits = 9
            }),
        ],
        AccountSnapshot::validate,
        "invalid account identity",
    );
}

#[test]
fn account_snapshot_rejects_invalid_values() {
    assert_each_change_is_rejected(
        &account_snapshot(),
        &[("margin negative", |account| {
            account.margin = "-1".to_owned()
        })],
        AccountSnapshot::validate,
        "invalid account values",
    );
}

#[test]
fn account_snapshot_accepts_boundary_values() {
    assert_each_change_is_accepted(
        &account_snapshot(),
        &[
            ("currency digits at maximum", |account| {
                account.currency_digits = 8
            }),
            ("margin zero", |account| account.margin = "0".to_owned()),
        ],
        AccountSnapshot::validate,
    );
}

#[test]
fn account_name_is_optional_display_text() {
    let payload = |account_name: Option<serde_json::Value>| {
        let mut payload = serde_json::to_value(account_snapshot()).expect("snapshot encodes");
        let fields = payload.as_object_mut().expect("a snapshot object");
        if let Some(name) = account_name {
            fields.insert("account_name".to_owned(), name);
        } else {
            fields.remove("account_name");
        }
        payload
    };
    let named = |account_name: serde_json::Value| -> AccountSnapshot {
        serde_json::from_value(payload(Some(account_name))).expect("snapshot decodes")
    };

    // An older EA omits the field, and MT5 may report no name at all: absence
    // and an explicit null both mean unknown.
    for name in [None, Some(serde_json::Value::Null)] {
        let parsed: AccountSnapshot =
            serde_json::from_value(payload(name)).expect("snapshot decodes");
        assert_eq!(parsed.account_name, None);
        assert_eq!(parsed.validate(), Ok(()));
    }

    let reported = named("Jan Kowalski".into());
    assert_eq!(reported.account_name.as_deref(), Some("Jan Kowalski"));
    assert_eq!(reported.validate(), Ok(()));

    // A blank or oversized name is no name, refused like the company text.
    for blank in ["", "   "] {
        assert_eq!(
            named(blank.into()).validate(),
            Err("invalid account name"),
            "{blank:?} is not an account name"
        );
    }
    assert_eq!(
        named("x".repeat(129).into()).validate(),
        Err("invalid account name")
    );
}
