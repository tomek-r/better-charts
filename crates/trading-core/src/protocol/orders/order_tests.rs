use rust_decimal::Decimal;

use super::*;
use crate::protocol::test_cases::{assert_each_change_is_accepted, assert_each_change_is_rejected};
use crate::protocol::tests::{
    order_check_request_for_test, order_check_result_for_test, order_command_update,
    order_submit_request,
};

fn decimal(value: &str) -> Decimal {
    value.parse().expect("decimal value")
}

/// A NAS100 quote (bid 30459.64, ask 30460.64) put through the stop-distance
/// guard.
fn nasdaq_stop_distances(
    side: OrderSide,
    stop_loss: Option<&Decimal>,
    take_profit: Option<Decimal>,
    stops_level: u32,
    point_size: Decimal,
    tick_size: Decimal,
) -> Result<(), String> {
    validate_stop_distances(
        side,
        stop_loss,
        take_profit,
        stops_level,
        point_size,
        tick_size,
        decimal("30459.64"),
        decimal("30460.64"),
    )
}

/// The check error answering `request`.
fn check_error_for(request: &OrderCheckRequest) -> OrderCheckError {
    OrderCheckError {
        draft_id: request.draft_id.clone(),
        code: "CHECK_FAILED".to_owned(),
        message: "no quote".to_owned(),
    }
}

/// A stop loss change on an open position: the simplest valid modify command.
fn modify_position_level() -> OrderModifyRequest {
    OrderModifyRequest {
        command_id: "cmd-7f3a9c2e".to_owned(),
        account_login: "12345678".to_owned(),
        broker_server: "Broker-Demo".to_owned(),
        target_kind: "position".to_owned(),
        target_id: "9001".to_owned(),
        stop_loss: Some("1.1".to_owned()),
        take_profit: None,
        price: None,
    }
}

fn close_position_request() -> OrderCloseRequest {
    OrderCloseRequest {
        command_id: "cmd-7f3a9c2e".to_owned(),
        account_login: "12345678".to_owned(),
        broker_server: "Broker-Demo".to_owned(),
        position_id: "9001".to_owned(),
        volume: None,
    }
}

fn cancel_order_request() -> OrderCancelRequest {
    OrderCancelRequest {
        command_id: "cmd-7f3a9c2e".to_owned(),
        account_login: "12345678".to_owned(),
        broker_server: "Broker-Demo".to_owned(),
        order_id: "7001".to_owned(),
    }
}

#[test]
fn order_check_request_rejects_an_invalid_identity() {
    assert_each_change_is_rejected(
        &order_check_request_for_test(),
        &[
            ("draft id empty", |request| request.draft_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("symbol empty", |request| request.symbol.clear()),
        ],
        OrderCheckRequest::validate,
        "invalid order check identity",
    );
}

#[test]
fn a_sell_check_request_keeps_its_stop_above_the_entry() {
    let sell = OrderCheckRequest {
        side: OrderSide::Sell,
        entry: "1.1000".to_owned(),
        stop_loss: Some("1.1100".to_owned()),
        take_profit: Some("1.0900".to_owned()),
        ..order_check_request_for_test()
    };
    assert_eq!(sell.validate(), Ok(()));
    let stopped_at_entry = OrderCheckRequest {
        stop_loss: Some("1.1000".to_owned()),
        ..sell
    };
    assert_eq!(stopped_at_entry.validate(), Err("invalid sell geometry"));
}

#[test]
fn order_check_result_rejects_every_mismatch_with_its_request() {
    let request = order_check_request_for_test();
    assert_each_change_is_rejected(
        &order_check_result_for_test(),
        &[
            ("draft id differs", |result| {
                result.draft_id = "other".into()
            }),
            ("account login differs", |result| {
                result.account_login = "other".into()
            }),
            ("broker server differs", |result| {
                result.broker_server = "other".into()
            }),
            ("symbol differs", |result| result.symbol = "other".into()),
            ("side differs", |result| result.side = OrderSide::Sell),
            ("order kind differs", |result| {
                result.order_kind = OrderKind::Stop
            }),
            ("volume differs", |result| result.volume = "0.2".into()),
            ("requested entry differs", |result| {
                result.requested_entry = "1.1001".into()
            }),
            ("stop loss differs", |result| result.stop_loss = None),
            ("take profit differs", |result| result.take_profit = None),
            ("time in force differs", |result| {
                result.time_in_force = Some(TimeInForce::Day)
            }),
            ("limit price differs", |result| {
                result.limit_price = Some("1.1".into())
            }),
            ("checked before epoch", |result| result.checked_at_ms = -1),
            ("comment too long", |result| {
                result.comment = "x".repeat(257)
            }),
        ],
        |result| result.validate(&request),
        "order check mismatch",
    );
}

#[test]
fn order_check_result_accepts_boundary_values() {
    let request = order_check_request_for_test();
    assert_each_change_is_accepted(
        &order_check_result_for_test(),
        &[
            ("checked at epoch", |result| result.checked_at_ms = 0),
            ("comment at the limit", |result| {
                result.comment = "x".repeat(256)
            }),
            ("margin zero", |result| result.margin = "0".into()),
            ("margin at fill zero", |result| {
                result.margin_at_fill = Some("0".into())
            }),
        ],
        |result| result.validate(&request),
    );
}

#[test]
fn order_check_error_rejects_every_mismatch_with_its_request() {
    let request = order_check_request_for_test();
    assert_each_change_is_rejected(
        &check_error_for(&request),
        &[
            ("draft id differs", |error| error.draft_id = "other".into()),
            ("code blank", |error| error.code = " ".into()),
            ("code too long", |error| error.code = "x".repeat(65)),
            ("message too long", |error| error.message = "x".repeat(257)),
        ],
        |error| error.validate(&request),
        "order check error mismatch",
    );
}

#[test]
fn order_check_error_accepts_text_at_its_bounds() {
    let request = order_check_request_for_test();
    assert_each_change_is_accepted(
        &check_error_for(&request),
        &[
            ("code at the limit", |error| error.code = "x".repeat(64)),
            ("message at the limit", |error| {
                error.message = "x".repeat(256)
            }),
        ],
        |error| error.validate(&request),
    );
}

#[test]
fn a_sell_target_must_clear_the_required_distance_below_the_bid() {
    let point = decimal("0.01");
    // A target 0.14 below the bid sits inside the 0.20 required distance.
    let out_of_reach = nasdaq_stop_distances(
        OrderSide::Sell,
        None,
        Some(decimal("30459.50")),
        0,
        point,
        point,
    );
    assert_eq!(
        out_of_reach,
        Err("take_profit too close: distance 0.14, required >= 0.20 (20 ticks margin)".to_owned())
    );
    let clear_of_the_quote = nasdaq_stop_distances(
        OrderSide::Sell,
        None,
        Some(decimal("30450.00")),
        0,
        point,
        point,
    );
    assert_eq!(clear_of_the_quote, Ok(()));
}

#[test]
fn an_unusable_point_or_tick_size_leaves_the_distance_unchecked() {
    // Unusable sizes skip the guard: the EA preflight stays the enforcement
    // point for a level this close.
    let stop_loss = decimal("30459.50");
    for (label, stops_level, point_size, tick_size) in [
        ("no point size", 0, Decimal::ZERO, decimal("0.01")),
        (
            "no tick size at 50 stops",
            50,
            decimal("0.01"),
            Decimal::ZERO,
        ),
    ] {
        let guard = nasdaq_stop_distances(
            OrderSide::Buy,
            Some(&stop_loss),
            None,
            stops_level,
            point_size,
            tick_size,
        );
        assert_eq!(guard, Ok(()), "{label} must leave it unchecked");
    }
}

#[test]
fn order_submit_request_rejects_an_invalid_identity_or_vocabulary() {
    assert_each_change_is_rejected(
        &order_submit_request(),
        &[
            ("command id empty", |request| request.command_id.clear()),
            ("draft id empty", |request| request.draft_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("symbol empty", |request| request.symbol.clear()),
            ("unknown side", |request| request.side = "hold".into()),
            ("unknown order kind", |request| {
                request.order_kind = "iceberg".into()
            }),
        ],
        OrderSubmitRequest::validate,
        "invalid order submit request",
    );
}

#[test]
fn order_modify_request_rejects_an_invalid_target() {
    assert_each_change_is_rejected(
        &modify_position_level(),
        &[
            ("command id empty", |request| request.command_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("target id empty", |request| request.target_id.clear()),
            ("unknown target kind", |request| {
                request.target_kind = "deal".into()
            }),
        ],
        OrderModifyRequest::validate,
        "invalid order modify request",
    );
}

#[test]
fn order_close_request_rejects_an_invalid_identity() {
    assert_each_change_is_rejected(
        &close_position_request(),
        &[
            ("command id empty", |request| request.command_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("position id empty", |request| request.position_id.clear()),
        ],
        OrderCloseRequest::validate,
        "invalid order close request",
    );
}

#[test]
fn order_cancel_request_rejects_an_invalid_identity() {
    assert_each_change_is_rejected(
        &cancel_order_request(),
        &[
            ("command id empty", |request| request.command_id.clear()),
            ("account login empty", |request| {
                request.account_login.clear()
            }),
            ("broker server empty", |request| {
                request.broker_server.clear()
            }),
            ("order id empty", |request| request.order_id.clear()),
        ],
        OrderCancelRequest::validate,
        "invalid order cancel request",
    );
}

#[test]
fn order_command_update_rejects_a_time_before_the_epoch() {
    assert_each_change_is_rejected(
        &order_command_update(),
        &[("updated before epoch", |update| update.updated_at_ms = -1)],
        OrderCommandUpdate::validate,
        "invalid order command update",
    );
}

#[test]
fn order_command_update_accepts_the_epoch_as_its_update_time() {
    assert_each_change_is_accepted(
        &order_command_update(),
        &[("updated at epoch", |update| update.updated_at_ms = 0)],
        OrderCommandUpdate::validate,
    );
}
