//! The `trading_permission` frame: MT5's trading permission of the account a
//! live session serves, reported on the open connection whenever it flips, so
//! the host re-evaluates its dispatch gate without a reconnect (a reconnect
//! reloads the chart).
use super::*;
use trading_core::protocol::HeartbeatAckPayload;

/// The account and broker `valid_hello` handshakes with, which every permission
/// report of a live session must name.
const SESSION_ACCOUNT: &str = "001234";
const SESSION_BROKER: &str = "Broker-Demo";

/// An account the session does not serve.
const FOREIGN_ACCOUNT: &str = "999999";

/// How long the EA socket is watched to prove the host sent no order command.
const SILENCE_DEADLINE: Duration = Duration::from_secs(1);

/// A `trading_permission` frame reporting `trading_enabled` for `account_login`
/// on `broker_server`, carried on the connection that serves `session`.
fn permission_frame(
    id: &str,
    session: &str,
    trading_enabled: bool,
    account_login: &str,
    broker_server: &str,
) -> Envelope {
    BridgeClient::envelope(
        MessageType::TradingPermission,
        id,
        Some(session),
        serde_json::json!({
            "trading_enabled": trading_enabled,
            "account_login": account_login,
            "broker_server": broker_server,
        }),
    )
}

/// Sends the `trading_permission` of the live session's own account, the way
/// the EA does when MT5 flips its permission.
async fn send_permission(client: &mut BridgeClient, session: &str, trading_enabled: bool) {
    let frame = permission_frame(
        "perm-1",
        session,
        trading_enabled,
        SESSION_ACCOUNT,
        SESSION_BROKER,
    );
    client.send(frame).await.expect("send trading permission");
}

/// Answers `reconcile` on the EA socket, so the host holds a snapshot for the
/// request id it asked under.
async fn complete_reconciliation(
    client: &mut BridgeClient,
    session: &str,
    reconcile: &ReconcileRequest,
) {
    let snapshot =
        serde_json::to_value(complete_reconcile_snapshot(reconcile)).expect("snapshot json");
    client
        .send(BridgeClient::envelope(
            MessageType::ReconcileSnapshot,
            "recon-snapshot",
            Some(session),
            snapshot,
        ))
        .await
        .expect("send reconcile snapshot");
}

/// Reads the `reconcile_request` a permission change earns: the session it is
/// carried on and the request the EA must answer before anything dispatches.
async fn recv_reconcile_request(client: &mut BridgeClient) -> (String, ReconcileRequest) {
    let frame = client
        .recv(FRAME_DEADLINE)
        .await
        .expect("fresh reconcile request");
    assert_eq!(frame.message_type, MessageType::ReconcileRequest);
    let reconcile = serde_json::from_value(frame.payload).expect("reconcile request payload");
    let session = frame
        .session_id
        .expect("a reconcile request names its session");
    (session, reconcile)
}

/// Queues the place-order command `command_id` on the adapter, the way the
/// execution service does when the user places an order.
fn enqueue_place_order(adapter: &ExecutionAdapterState, command_id: &str) {
    adapter
        .enqueue(
            command_id.to_owned(),
            MessageType::OrderSubmitRequest,
            serde_json::json!({ "command_id": command_id }),
            Some(place_order_intent(command_id)),
            1,
        )
        .expect("queue command");
}

/// Reads frames until the host dispatches `command_id` to the EA.
async fn recv_order_dispatch(client: &mut BridgeClient, command_id: &str) -> Envelope {
    loop {
        let frame = client.recv(FRAME_DEADLINE).await.expect("order dispatch");
        if frame.message_type == MessageType::OrderSubmitRequest && frame.id == command_id {
            return frame;
        }
    }
}

/// The sequence a `heartbeat_ack` answers, or `None` for any other frame.
fn acked_sequence(frame: Envelope) -> Option<u64> {
    if frame.message_type != MessageType::HeartbeatAck {
        return None;
    }
    let payload: HeartbeatAckPayload =
        serde_json::from_value(frame.payload).expect("heartbeat ack payload");
    Some(payload.sequence)
}

/// Sends a `heartbeat` of `sequence` and reads until its ack, asserting the
/// host held every order command in the meantime. The EA connection is
/// in-order, so the ack proves the host already answered every earlier frame.
async fn assert_held_until_heartbeat_ack(client: &mut BridgeClient, session: &str, sequence: u64) {
    let id = format!("hb-{sequence}");
    client
        .send(heartbeat_frame(&id, Some(session), sequence))
        .await
        .expect("send heartbeat");
    loop {
        let frame = client.recv(FRAME_DEADLINE).await.expect("heartbeat ack");
        assert_ne!(
            frame.message_type,
            MessageType::OrderSubmitRequest,
            "the host must hold the queued order"
        );
        if acked_sequence(frame) == Some(sequence) {
            return;
        }
    }
}

/// True when no order command reaches the EA socket before the silence
/// deadline passes.
async fn no_order_reaches_the_wire(client: &mut BridgeClient) -> bool {
    loop {
        let Some(frame) = client.recv(SILENCE_DEADLINE).await else {
            return true;
        };
        if frame.message_type == MessageType::OrderSubmitRequest {
            return false;
        }
    }
}

/// The default `valid_hello` with the EA reporting MT5 trading disabled.
fn read_only_hello() -> Envelope {
    let mut hello = valid_hello(None);
    hello.payload["trading_enabled"] = serde_json::json!(false);
    hello
}

/// The session state and trading permission a `bridge-status` payload reports.
fn bridge_status_flags(payload: &serde_json::Value) -> (Option<&str>, Option<bool>) {
    (
        payload["state"].as_str(),
        payload["tradingEnabled"].as_bool(),
    )
}

/// True when the last `bridge-status` the host emitted reports the session
/// connected with `trading_enabled`.
fn last_status_reports_connected(harness: &BridgeHarness, trading_enabled: bool) -> bool {
    harness
        .events
        .events()
        .into_iter()
        .rev()
        .find(|(event, _)| event == "bridge-status")
        .is_some_and(|(_, payload)| {
            bridge_status_flags(&payload) == (Some("connected"), Some(trading_enabled))
        })
}

/// True when a `bridge-status` reports the session connected while trading is
/// disabled.
fn reports_connected_read_only(event: &str, payload: &serde_json::Value) -> bool {
    event == "bridge-status" && bridge_status_flags(payload) == (Some("connected"), Some(false))
}

/// True when some `bridge-status` reported the session connected while trading
/// was disabled.
fn reported_connected_read_only(harness: &BridgeHarness) -> bool {
    harness
        .events
        .events()
        .iter()
        .any(|(event, payload)| reports_connected_read_only(event, payload))
}

/// True once the host emitted an event reporting this session gone.
fn session_ended(harness: &BridgeHarness) -> bool {
    harness
        .events
        .events()
        .iter()
        .any(|(event, payload)| reports_session_end(event, payload))
}

#[tokio::test]
async fn switching_trading_off_keeps_the_session_and_reports_it() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    let session = handshake.session.clone();
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;

    send_permission(&mut client, &session, false).await;
    let (reconcile_session, fresh) = recv_reconcile_request(&mut client).await;
    assert_eq!(
        reconcile_session, session,
        "the permission change keeps the session"
    );
    assert_ne!(
        fresh.request_id, handshake.reconcile.request_id,
        "the permission change asks for fresh reconciliation"
    );
    assert!(
        wait_until(FRAME_DEADLINE, || last_status_reports_connected(
            &harness, false
        ))
        .await,
        "the connected session reports trading disabled"
    );
    assert!(
        !session_ended(&harness),
        "a permission change never ends the session"
    );
    assert_held_until_heartbeat_ack(&mut client, &session, 1).await;
    cleanup_journal(&journal);
}

#[tokio::test]
async fn switching_trading_off_holds_orders_even_after_reconciliation() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter.clone()).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    let session = handshake.session.clone();
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;

    send_permission(&mut client, &session, false).await;
    let (_, fresh) = recv_reconcile_request(&mut client).await;
    complete_reconciliation(&mut client, &session, &fresh).await;

    enqueue_place_order(&adapter, "cmd-1");
    client
        .send(heartbeat_frame("hb-1", Some(&session), 1))
        .await
        .expect("send heartbeat");
    let ack = client.recv(FRAME_DEADLINE).await.expect("heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert!(
        client.recv(SILENCE_DEADLINE).await.is_none(),
        "a fresh reconciliation never opens the gate of a read-only EA"
    );
    assert_eq!(adapter.queue_status().pending, 1);
    cleanup_journal(&journal);
}

#[tokio::test]
async fn switching_trading_on_needs_a_fresh_reconciliation() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter.clone()).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake_with_hello(&mut client, read_only_hello()).await;
    let session = handshake.session.clone();
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;

    send_permission(&mut client, &session, true).await;
    let (_, fresh) = recv_reconcile_request(&mut client).await;
    let command_id = "cmd-1";
    enqueue_place_order(&adapter, command_id);

    client
        .send(heartbeat_frame("hb-1", Some(&session), 1))
        .await
        .expect("send heartbeat");
    let ack = client.recv(FRAME_DEADLINE).await.expect("heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert!(
        client.recv(SILENCE_DEADLINE).await.is_none(),
        "the permission alone opens no dispatch gate"
    );

    // The handshake's request is superseded: a snapshot answering it opens
    // nothing, only the fresh request does.
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;
    assert_held_until_heartbeat_ack(&mut client, &session, 2).await;

    complete_reconciliation(&mut client, &session, &fresh).await;
    let dispatch = recv_order_dispatch(&mut client, command_id).await;
    assert_eq!(dispatch.id, command_id);
    cleanup_journal(&journal);
}

#[tokio::test]
async fn a_permission_change_drops_queued_orders() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter.clone()).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake_with_hello(&mut client, read_only_hello()).await;
    let session = handshake.session.clone();
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;

    enqueue_place_order(&adapter, "cmd-1");
    assert_eq!(
        adapter.queue_status().pending,
        1,
        "the read-only EA holds the queued order"
    );

    send_permission(&mut client, &session, true).await;
    let (_, fresh) = recv_reconcile_request(&mut client).await;
    complete_reconciliation(&mut client, &session, &fresh).await;

    assert!(
        wait_until(FRAME_DEADLINE, || {
            let status = adapter.queue_status();
            status.pending == 0 && status.in_flight.is_none()
        })
        .await,
        "the permission change drops the queued order"
    );
    assert!(
        no_order_reaches_the_wire(&mut client).await,
        "the dropped order never reaches the wire"
    );
    cleanup_journal(&journal);
}

#[tokio::test]
async fn a_permission_change_releases_the_order_in_flight_as_unknown() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter.clone()).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    let session = handshake.session.clone();
    complete_reconciliation(&mut client, &session, &handshake.reconcile).await;

    let command_id = "cmd-1";
    enqueue_place_order(&adapter, command_id);
    client
        .send(heartbeat_frame("hb-1", Some(&session), 1))
        .await
        .expect("send heartbeat");
    let dispatch = recv_order_dispatch(&mut client, command_id).await;
    assert_eq!(dispatch.id, command_id);

    send_permission(&mut client, &session, false).await;
    assert!(
        wait_until(FRAME_DEADLINE, || adapter
            .queue_status()
            .in_flight
            .is_none())
        .await,
        "the in-flight order is released as unknown"
    );
    assert_held_until_heartbeat_ack(&mut client, &session, 2).await;
    cleanup_journal(&journal);
}

#[tokio::test]
async fn a_permission_for_another_account_ends_the_session() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;

    let frame = permission_frame(
        "perm-foreign",
        &handshake.session,
        false,
        FOREIGN_ACCOUNT,
        SESSION_BROKER,
    );
    client.send(frame).await.expect("send trading permission");
    assert!(
        wait_until(FRAME_DEADLINE, || session_ended(&harness)).await,
        "a permission for another account ends the session"
    );
    assert!(
        !reported_connected_read_only(&harness),
        "a foreign permission never reports this session read-only"
    );
    cleanup_journal(&journal);
}

#[tokio::test]
async fn a_malformed_permission_ends_the_session() {
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let harness = start_bridge(BridgeState::default(), adapter).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;

    // No `trading_enabled`: the reported permission is unreadable.
    client
        .send(BridgeClient::envelope(
            MessageType::TradingPermission,
            "perm-malformed",
            Some(&handshake.session),
            serde_json::json!({
                "account_login": SESSION_ACCOUNT,
                "broker_server": SESSION_BROKER,
            }),
        ))
        .await
        .expect("send malformed trading permission");

    let error = client
        .recv(FRAME_DEADLINE)
        .await
        .expect("invalid message error");
    assert_eq!(error.message_type, MessageType::Error);
    let payload: ErrorPayload = serde_json::from_value(error.payload).expect("error payload");
    assert_eq!(payload.code, ErrorCode::InvalidMessage);
    assert!(
        wait_until(FRAME_DEADLINE, || session_ended(&harness)).await,
        "a malformed permission ends the session"
    );
    cleanup_journal(&journal);
}
