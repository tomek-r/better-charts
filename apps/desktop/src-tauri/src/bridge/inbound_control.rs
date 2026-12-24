//! Inbound connection-control messages: the terminal heartbeat and the
//! account's trading permission.

use super::{
    claim_for_session, invalidate_validated_order_check, now_ms, publish, queue_reconciliation,
    reset_reconciliation, send, BridgeState, Inbound, InboundOutcome, MarketSessionView,
    ReconciliationStatus,
};
use tokio::net::TcpStream;
use trading_core::protocol::{
    Envelope, ErrorCode, HeartbeatAckPayload, HeartbeatPayload, MessageType,
    TradingPermissionPayload,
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
            status.market_session = heartbeat
                .market_session
                .clone()
                .map(MarketSessionView::from);
            status.market_sessions = heartbeat_market_sessions(&heartbeat);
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

/// The trade sessions a heartbeat reports: its list of every followed symbol,
/// or the single active-symbol observation of an EA that sends no list.
fn heartbeat_market_sessions(heartbeat: &HeartbeatPayload) -> Vec<MarketSessionView> {
    match heartbeat.market_sessions.as_deref() {
        Some(sessions) => sessions
            .iter()
            .cloned()
            .map(MarketSessionView::from)
            .collect(),
        None => heartbeat
            .market_session
            .clone()
            .map(MarketSessionView::from)
            .into_iter()
            .collect(),
    }
}

/// Whether the live status still serves the account and server the permission
/// reports: a permission names the account whose trading it describes, and only
/// the session's own account may change it.
fn serves_permission_account(state: &BridgeState, permission: &TradingPermissionPayload) -> bool {
    let status = state.status.lock().expect("bridge status mutex poisoned");
    status.account.as_deref() == Some(permission.account_login.as_str())
        && status.server.as_deref() == Some(permission.broker_server.as_str())
}

/// The account's trading permission, which MT5 re-reports on the open
/// connection whenever it flips. The permission is applied like a new session on
/// the order side only — the queue drains and a fresh reconciliation is
/// required — because a reconnect, the other way the gates follow the
/// account's permission, would reload the chart.
pub(crate) async fn trading_permission(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(permission) = serde_json::from_value::<TradingPermissionPayload>(message.payload) else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid trading permission");
    };
    if permission.validate().is_err() {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid trading permission");
    }
    let refusal = claim_for_session(inbound.state, inbound.session_id, || {
        if !serves_permission_account(inbound.state, &permission) {
            return Some(InboundOutcome::Teardown("account changed in session"));
        }
        reset_reconciliation(
            inbound.events,
            inbound.state,
            ReconciliationStatus::unavailable("waiting for terminal reconciliation request"),
        );
        invalidate_validated_order_check(inbound.state);
        // The orders in flight or queued were placed under the permission that
        // just changed: they drain before anything else may dispatch.
        inbound.adapter.trading_permission_changed_for_session(
            inbound.session_id,
            permission.trading_enabled,
            &permission.account_login,
            &permission.broker_server,
        );
        publish(inbound.events, inbound.state, |status| {
            status.trading_enabled = permission.trading_enabled;
        });
        queue_reconciliation(
            inbound.events,
            inbound.state,
            inbound.adapter,
            inbound.session_id,
            &permission.account_login,
            &permission.broker_server,
        )
        .err()
        .map(|_| InboundOutcome::Teardown("invalid reconciliation request"))
    })
    .unwrap_or(Some(InboundOutcome::Continue));
    refusal.unwrap_or(InboundOutcome::Continue)
}
