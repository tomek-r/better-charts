use super::super::common::{order_check_result_for_test, ready_state_with_result, RecordedEvents};
use super::*;
use crate::bridge::connection::Inbound;
use crate::bridge::inbound_market::portfolio_snapshot;

/// Every message the terminal sends is read by its own handler: a payload none of them can read is refused in
/// that handler's words. A type without a handler ends the session as "unsupported control message".
#[tokio::test]
async fn an_unreadable_message_is_refused_by_the_handler_of_its_type() {
    let cases = [
        (MessageType::PortfolioSnapshot, "invalid portfolio snapshot"),
        (MessageType::ReconcileError, "invalid reconciliation error"),
        (MessageType::OrderCheckError, "invalid order check error"),
        (MessageType::OrderCheckResult, "invalid order check result"),
        (MessageType::RiskQuoteError, "invalid risk quote error"),
        (MessageType::RiskQuoteResult, "invalid risk quote"),
        (MessageType::SymbolInfoResult, "invalid symbol info result"),
        (
            MessageType::SymbolSearchResult,
            "invalid symbol search result",
        ),
        (
            MessageType::TickHistorySnapshot,
            "invalid tick history snapshot",
        ),
        (
            MessageType::TickPriceHistorySnapshot,
            "price counts not negotiated",
        ),
        (
            MessageType::TickFootprintHistorySnapshot,
            "invalid tick footprint history snapshot",
        ),
        (MessageType::Error, "invalid tick history error"),
    ];
    for (message_type, reason) in cases {
        let harness = default_harness().await;
        let mut client = BridgeClient::connect(harness.addr).await.unwrap();
        let session = complete_handshake(&mut client, &harness).await.session;
        client
            .send(BridgeClient::envelope(
                message_type,
                "ea-1",
                Some(&session),
                serde_json::Value::Null,
            ))
            .await
            .unwrap();
        let ended = harness.events.first_from(0, reports_session_end);
        let (_, status) = tokio::time::timeout(HANG_GUARD, ended).await.unwrap();
        assert_eq!(status["message"], reason, "{message_type:?}");
    }
}

/// Sends one message that must not end the session, and returns the answer to the heartbeat sent after it,
/// with every frame that came before that answer.
async fn frames_until_heartbeat_ack(
    message_type: MessageType,
    payload: serde_json::Value,
) -> Vec<Envelope> {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let session = complete_handshake(&mut client, &harness).await.session;
    client
        .send(BridgeClient::envelope(
            message_type,
            "ea-1",
            Some(&session),
            payload,
        ))
        .await
        .unwrap();
    client
        .send(heartbeat_frame("ea-2", Some(&session), 1))
        .await
        .unwrap();
    let mut frames = Vec::new();
    loop {
        let frame = client
            .recv(FRAME_DEADLINE)
            .await
            .expect("the session stays open and answers the heartbeat");
        let is_ack = frame.message_type == MessageType::HeartbeatAck;
        frames.push(frame);
        if is_ack {
            return frames;
        }
    }
}

#[tokio::test]
async fn a_heartbeat_ack_from_the_terminal_keeps_the_session() {
    let frames = frames_until_heartbeat_ack(MessageType::HeartbeatAck, serde_json::json!({})).await;
    assert!(frames
        .iter()
        .all(|frame| frame.message_type != MessageType::Error));
}

#[tokio::test]
async fn an_unreadable_order_error_is_answered_and_keeps_the_session() {
    let frames =
        frames_until_heartbeat_ack(MessageType::OrderCommandError, serde_json::Value::Null).await;
    let refusal = frames
        .iter()
        .find(|frame| frame.message_type == MessageType::Error)
        .expect("the terminal is told its order error was unreadable");
    assert_eq!(refusal.id, "ea-1");
    assert_eq!(refusal.payload["message"], "invalid order command error");
}

#[tokio::test]
async fn positions_are_taken_only_for_the_connected_account() {
    for (account_login, accepted) in [("123", true), ("999", false)] {
        let state = ready_state_with_result(order_check_result_for_test());
        let recorded = Arc::new(RecordedEvents::default());
        let events: Arc<dyn BridgeEvents> = recorded.clone();
        let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: "session-1",
        };
        let message = BridgeClient::envelope(
            MessageType::PortfolioSnapshot,
            "ea-1",
            Some("session-1"),
            serde_json::json!({
                "account_login": account_login,
                "captured_at_ms": 1,
                "positions": [],
                "orders": [],
            }),
        );
        let outcome = portfolio_snapshot(&inbound, message).await;
        assert_eq!(matches!(outcome, InboundOutcome::Continue), accepted);
        assert_eq!(state.portfolio.lock().unwrap().is_some(), accepted);
        assert_eq!(
            recorded.named("portfolio-snapshot").len(),
            usize::from(accepted)
        );
    }
}
