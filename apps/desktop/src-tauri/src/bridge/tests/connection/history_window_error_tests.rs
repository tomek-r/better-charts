//! The history reader answers a window history request it could not synchronize
//! in time with an `error` whose envelope id is the request id. That failure
//! ends only the request: the session, the reconciliation state and the
//! dispatch gates stay as they were, and no stale candles are shown.
use super::*;

const WAIT: Duration = Duration::from_secs(2);

/// Sends a window error of `id` on the history connection bound to `session`.
async fn send_internal_error(attached: &mut Attached, id: &str, session: &str) {
    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::Error,
            id,
            Some(session),
            serde_json::json!({
                "code": "INTERNAL_ERROR",
                "message": "history synchronization timed out",
                "retryable": false
            }),
        ))
        .await
        .unwrap();
}

/// An in-order heartbeat ack on the EA's socket proves the server dispatched
/// every earlier frame and the session is still open.
async fn assert_session_alive(attached: &mut Attached) {
    attached
        .ea
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-window",
            Some(&attached.handshake.session),
            serde_json::json!({"sequence": 1, "terminal_connected": true, "account_connected": true, "broker_server": "Broker-Demo"}),
        ))
        .await
        .unwrap();
    let ack = attached.ea.recv(WAIT).await.expect("session still open");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(
        attached
            .harness
            .state
            .current_session
            .lock()
            .unwrap()
            .as_deref(),
        Some(attached.handshake.session.as_str())
    );
}

fn window_is_expected(attached: &Attached) -> bool {
    attached
        .harness
        .state
        .expected_history
        .lock()
        .unwrap()
        .is_some()
}

fn reconciliation_is_pending(attached: &Attached) -> bool {
    attached
        .harness
        .state
        .pending_reconciliation
        .lock()
        .unwrap()
        .is_some()
}

/// Sends the window error of `id` on the history connection and asserts the
/// refusal it earns: an `INVALID_MESSAGE` reply, that connection closing, the
/// EA session untouched and no unavailable history reported.
async fn assert_window_error_is_refused(attached: &mut Attached, id: &str, session: &str) {
    send_internal_error(attached, id, session).await;
    let refusal = attached.service.recv(WAIT).await.expect("error reply");
    assert_eq!(refusal.message_type, MessageType::Error);
    assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
    assert!(
        attached.service.recv(CLOSED_DEADLINE).await.is_none(),
        "the history connection closes after a rejected window error"
    );
    assert_session_alive(attached).await;
    assert!(!attached.harness.events.has_event("history-unavailable"));
}

#[tokio::test]
async fn correlated_window_error_reports_history_unavailable_and_keeps_the_session() {
    let mut attached = attach_history_reader().await;
    let reconciliation_was_pending = reconciliation_is_pending(&attached);
    let id = attached.window_id.clone();
    let session = attached.handshake.session.clone();
    send_internal_error(&mut attached, &id, &session).await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("history-unavailable"))
        .await,
        "the failed window must be reported"
    );
    let (_, payload) = attached
        .harness
        .events
        .events()
        .into_iter()
        .find(|(event, _)| event == "history-unavailable")
        .unwrap();
    assert_eq!(payload["symbol"], attached.window.symbol);
    assert_eq!(payload["timeframe"], attached.window.timeframe);
    assert!(!window_is_expected(&attached));
    assert!(
        attached
            .harness
            .state
            .market
            .lock()
            .unwrap()
            .candles
            .is_empty(),
        "no candles are published for an unsynchronized series"
    );
    assert_session_alive(&mut attached).await;
    // Reconciliation and the dispatch gates are not touched by a history failure.
    assert_eq!(
        reconciliation_is_pending(&attached),
        reconciliation_was_pending
    );
}

#[tokio::test]
async fn stale_window_error_is_ignored() {
    let mut attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    send_internal_error(&mut attached, "rust-history-0", &session).await;
    assert_session_alive(&mut attached).await;
    assert!(window_is_expected(&attached), "the awaited window stays");
    assert!(!attached.harness.events.has_event("history-unavailable"));
}

#[tokio::test]
async fn window_error_from_another_session_closes_only_the_history_connection() {
    let mut attached = attach_history_reader().await;
    let id = attached.window_id.clone();
    assert_window_error_is_refused(&mut attached, &id, "another-session").await;
}

#[tokio::test]
async fn error_with_an_unknown_id_closes_only_the_history_connection() {
    let mut attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    assert_window_error_is_refused(&mut attached, "ea-1", &session).await;
}
