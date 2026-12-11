//! Inbound connection-control messages, such as the terminal heartbeat.

use super::{claim_for_session, now_ms, publish, send, Inbound, InboundOutcome, MarketSessionView};
use tokio::net::TcpStream;
use trading_core::protocol::{
    Envelope, ErrorCode, HeartbeatAckPayload, HeartbeatPayload, MessageType,
};

/// A valid heartbeat refreshes liveness before status publication and ACK
/// transmission, preserving the receive-time semantics of the connection loop.
pub(crate) async fn heartbeat(
    stream: &mut TcpStream,
    inbound: &Inbound<'_>,
    message: Envelope,
    last_heartbeat: &mut tokio::time::Instant,
) -> InboundOutcome {
    let Ok(heartbeat) = serde_json::from_value::<HeartbeatPayload>(message.payload) else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid heartbeat");
    };
    // A present-but-malformed observation (market session, broker offset) is
    // rejected with the same error as a malformed heartbeat: the app must never
    // act on unvalidated data.
    if heartbeat.validate().is_err() {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid heartbeat");
    }
    let refusal = claim_for_session(inbound.state, inbound.session_id, || {
        let active_server = inbound
            .state
            .status
            .lock()
            .expect("bridge status mutex poisoned")
            .server
            .clone();
        if active_server.as_deref() != Some(heartbeat.broker_server.as_str()) {
            return Some(InboundOutcome::Teardown("broker server changed in session"));
        }
        *last_heartbeat = tokio::time::Instant::now();
        publish(inbound.events, inbound.state, |status| {
            status.last_heartbeat = Some(now_ms());
            status.broker_utc_offset_minutes = heartbeat.broker_utc_offset_minutes;
            status.market_session = heartbeat.market_session.map(MarketSessionView::from);
        });
        None
    })
    .unwrap_or(Some(InboundOutcome::Continue));
    if let Some(outcome) = refusal {
        return outcome;
    }
    if send(
        stream,
        MessageType::HeartbeatAck,
        format!("ack-{}", heartbeat.sequence),
        Some(inbound.session_id.to_owned()),
        HeartbeatAckPayload {
            sequence: heartbeat.sequence,
        },
    )
    .await
    .is_err()
    {
        return InboundOutcome::Close;
    }
    InboundOutcome::HeartbeatAcked
}
