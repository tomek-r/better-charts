//! The history service's own connection: the handshake that binds it to the
//! live EA session and the loop that keeps it alive while bound.
//!
//! The service serves history and nothing else, so a refusal here answers an
//! error frame and closes the socket without reporting anything on the bridge
//! status and without touching the EA session: the status describes the EA
//! connection the service only attaches to.

use super::{
    bind_history_link, claim_for_session, configured_transfer_limits, history_link_is, log_warn,
    read_one, refuse_hello, release_history_link, reported_component_version, send, send_error,
    token_matches, BridgeEvents, BridgeState, FrameSource, HistoryLink, PeerConnection,
    HEARTBEAT_TIMEOUT,
};
use crate::bridge::endpoint::BridgeEndpoint;
use std::sync::Arc;
use tokio::net::TcpStream;
use trading_core::protocol::{
    Envelope, ErrorCode, HeartbeatAckPayload, HeartbeatPayload, HistoryHelloAckPayload,
    HistoryHelloPayload, MessageType, PROTOCOL_VERSION,
};

/// How often the history service is asked to send a `heartbeat`: the same two
/// seconds the EA's handshake advertises.
const HEARTBEAT_INTERVAL_MS: u64 = 2000;
/// Silence on a history connection after which the host drops it: the same six
/// seconds the EA's handshake advertises and `HEARTBEAT_TIMEOUT` enforces.
const HEARTBEAT_TIMEOUT_MS: u64 = 6000;

/// Serves one history service connection: the handshake that binds it to the
/// live EA session, then the loop that keeps it until that session ends or a
/// newer history connection replaces it.
pub(crate) async fn serve_history_connection(
    peer: PeerConnection<'_>,
    hello: Envelope,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    endpoint: &BridgeEndpoint,
) {
    let PeerConnection {
        stream,
        source,
        connection,
    } = peer;
    let Some(session_id) =
        accept_history_service(stream, source, hello, events, state, endpoint, connection).await
    else {
        return;
    };
    history_loop(stream, source, state, connection, &session_id).await;
    // Only a connection that still holds the link releases it, so a newer
    // service connection keeps its binding and its flag.
    release_history_link(events, state, connection);
}

/// Refuses the connection the way every handshake refusal does: an id-less
/// `rust-error` frame and one log line. Nothing is published: a refused history
/// connection never was the bridge session, so its refusal must not describe
/// the EA's.
async fn refuse_history_connection(stream: &mut TcpStream, code: ErrorCode, message: &str) {
    refuse_hello(stream, code, message).await;
    let line = format!("history service connection refused: {message}");
    log_warn(line.as_str());
}

/// The live EA session a history service binds to: the session it is bound to
/// and the terminal, account and broker its handshake named.
struct LiveSessionIdentity {
    session_id: String,
    terminal: String,
    account: String,
    server: String,
}

/// The identity of the live EA session, or `None` while no session is live.
fn live_session_identity(state: &BridgeState) -> Option<LiveSessionIdentity> {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    let session_id = state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .clone()?;
    let status = state.status.lock().expect("bridge status mutex poisoned");
    Some(LiveSessionIdentity {
        session_id,
        terminal: status.terminal.clone()?,
        account: status.account.clone()?,
        server: status.server.clone()?,
    })
}

/// The refusal of a history service whose own module version is not the one
/// this build requires, or `None` when it is. Checked before the payload schema
/// so an outdated service still reports the required and installed versions;
/// invalid values are never echoed.
fn history_service_version_refusal(payload: &serde_json::Value) -> Option<String> {
    let required = trading_core::protocol::history_service_version();
    let reported = reported_component_version(payload.get("history_service_version"));
    if reported == Some(required) {
        return None;
    }
    Some(match reported {
        Some(reported) => format!(
            "App requires MT5 history service version {required}, but installed history service version is {reported}. Update and reattach the history service in MT5."
        ),
        None => format!(
            "App requires MT5 history service version {required}, but the history service did not report a valid version. Update and reattach the history service in MT5."
        ),
    })
}

/// Accepts one history service connection and returns the EA session it was
/// bound to, or `None` when it was refused and the socket is done.
async fn accept_history_service(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    hello: Envelope,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    endpoint: &BridgeEndpoint,
    connection: u64,
) -> Option<String> {
    if hello.v != PROTOCOL_VERSION {
        refuse_history_connection(
            stream,
            ErrorCode::UnsupportedVersion,
            "unsupported protocol version",
        )
        .await;
        return None;
    }
    if hello.session_id.is_some() {
        refuse_history_connection(
            stream,
            ErrorCode::HandshakeRequired,
            "history hello required",
        )
        .await;
        return None;
    }
    if let Some(message) = history_service_version_refusal(&hello.payload) {
        refuse_history_connection(stream, ErrorCode::UnsupportedVersion, &message).await;
        return None;
    }
    // The payload is validated before the token is compared, exactly as the EA
    // handshake does, so a malformed hello is reported as one.
    let payload = serde_json::from_value::<HistoryHelloPayload>(hello.payload)
        .ok()
        .filter(|payload| payload.validate().is_ok());
    let Some(payload) = payload else {
        refuse_history_connection(
            stream,
            ErrorCode::InvalidMessage,
            "MT5 history service sent an invalid connection handshake. Recompile and reattach the history service in MT5.",
        )
        .await;
        return None;
    };
    if !token_matches(endpoint, &payload.token) {
        refuse_history_connection(stream, ErrorCode::AuthFailed, "authentication failed").await;
        return None;
    }
    let transfer_limits =
        match configured_transfer_limits(Some(&endpoint.max_frame_bytes.to_string()))
            .and_then(|limits| limits.negotiate(payload.transfer_limits))
        {
            Ok(limits) => limits,
            Err(message) => {
                refuse_history_connection(stream, ErrorCode::InvalidMessage, message).await;
                return None;
            }
        };
    source.set_max_frame_size(transfer_limits.max_frame_bytes as usize);
    let Some(live) = live_session_identity(state) else {
        refuse_history_connection(
            stream,
            ErrorCode::HandshakeRequired,
            "no live bridge session",
        )
        .await;
        return None;
    };
    if !payload.binds_to(&live.terminal, &live.account, &live.server) {
        refuse_history_connection(
            stream,
            ErrorCode::AuthFailed,
            "history service does not match the live session",
        )
        .await;
        return None;
    }
    let link = HistoryLink {
        connection,
        session_id: live.session_id.clone(),
    };
    // Bound under the session gate: a session that ends during the handshake
    // must not leave a link behind.
    if claim_for_session(state, &live.session_id, || {
        bind_history_link(events, state, link);
    })
    .is_err()
    {
        refuse_history_connection(
            stream,
            ErrorCode::HandshakeRequired,
            "no live bridge session",
        )
        .await;
        return None;
    }
    if send(
        stream,
        MessageType::HistoryHelloAck,
        "rust-history-hello-ack".into(),
        Some(live.session_id.clone()),
        HistoryHelloAckPayload {
            heartbeat_interval_ms: HEARTBEAT_INTERVAL_MS,
            heartbeat_timeout_ms: HEARTBEAT_TIMEOUT_MS,
            transfer_limits,
            // Echoed as offered, like the EA's capabilities: the host serves a
            // capability exactly when the service reports it can.
            tick_price_counts: payload.tick_price_counts,
            tick_footprint_counts: payload.tick_footprint_counts,
            other_symbol_series: payload.other_symbol_series,
        },
    )
    .await
    .is_err()
    {
        // The socket is gone, so the binding goes with it.
        release_history_link(events, state, connection);
        return None;
    }
    Some(live.session_id)
}

/// Serves an accepted history connection while the live EA session is the one
/// it was bound to and the connection still holds the link. No history request
/// is routed to it yet, so it carries only heartbeats, which it answers without
/// touching the EA's status or the EA's own liveness clock.
async fn history_loop(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    state: &BridgeState,
    connection: u64,
    session_id: &str,
) {
    let mut outbound_rx = state.outbound_signal.subscribe();
    let mut last_heartbeat = tokio::time::Instant::now();
    let still_bound =
        || history_link_is(state, connection, session_id) && state.is_current_session(session_id);
    loop {
        if !still_bound() {
            break;
        }
        let remaining = HEARTBEAT_TIMEOUT.saturating_sub(last_heartbeat.elapsed());
        let message = tokio::select! {
            // `read_one` may pop an already-decoded frame before returning
            // Ready. Prefer that branch so cancellation never discards it.
            biased;
            result = read_one(stream, source, remaining) => match result {
                Ok(message) => message,
                Err(_) => break,
            },
            changed = outbound_rx.changed() => {
                if changed.is_err() {
                    break;
                }
                // Woken so a session end or a newer history connection is
                // noticed without waiting out the heartbeat deadline.
                continue;
            }
        };
        if !still_bound() {
            break;
        }
        if !answer_history_frame(stream, message, session_id).await {
            break;
        }
        last_heartbeat = tokio::time::Instant::now();
    }
}

/// Answers one frame of a bound history connection; `false` means the
/// connection is finished, either because the transport failed or because the
/// frame was refused with an error frame.
async fn answer_history_frame(stream: &mut TcpStream, message: Envelope, session_id: &str) -> bool {
    if message.message_type != MessageType::Heartbeat
        || message.session_id.as_deref() != Some(session_id)
    {
        refuse_history_frame(
            stream,
            message.id,
            session_id,
            "unsupported history message",
        )
        .await;
        return false;
    }
    let heartbeat = serde_json::from_value::<HeartbeatPayload>(message.payload)
        .ok()
        .filter(|heartbeat| heartbeat.validate().is_ok());
    let Some(heartbeat) = heartbeat else {
        refuse_history_frame(stream, message.id, session_id, "invalid heartbeat").await;
        return false;
    };
    send(
        stream,
        MessageType::HeartbeatAck,
        format!("ack-{}", heartbeat.sequence),
        Some(session_id.to_owned()),
        HeartbeatAckPayload {
            sequence: heartbeat.sequence,
        },
    )
    .await
    .is_ok()
}

/// Refuses a frame of a bound history connection with the error frame that
/// names the bound session; the caller then closes the connection.
async fn refuse_history_frame(stream: &mut TcpStream, id: String, session_id: &str, message: &str) {
    send_error(
        stream,
        id,
        Some(session_id.to_owned()),
        ErrorCode::InvalidMessage,
        message,
    )
    .await;
}
