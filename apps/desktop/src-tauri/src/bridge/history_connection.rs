//! The history reader's own connection: the handshake that binds it to the
//! live EA session and the loop that serves history while bound.
//!
//! The service serves history and nothing else, so a refusal here answers an
//! error frame and closes the socket without touching the EA session: the
//! status describes the EA connection the service only attaches to, and only
//! an outdated reader is reported on the live session's status.

use super::connection::{Inbound, InboundOutcome};
use super::history_link::HistoryCapabilities;
use super::indicator_ticks::TICK_ANSWER_TIMEOUT;
use super::transport::{
    flush_history_requests, flush_watch_daily_close, hand_back_history_requests,
    prune_written_history_ids,
};
use super::{
    answer_streamed_reads, bind_history_link, claim_for_session, configured_transfer_limits,
    footprint_counts_snapshot, history_link_is, history_snapshot, log_info, log_warn, publish,
    read_one_raw, refuse_hello, release_history_link, reported_component_version, send, send_error,
    tick_history, tick_history_error, tick_price_history, token_matches, BridgeEvents, BridgeState,
    ExecutionAdapterState, FrameSource, HistoryLink, PeerConnection, HEARTBEAT_TIMEOUT,
};
use crate::bridge::endpoint::BridgeEndpoint;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use trading_core::protocol::{
    Envelope, ErrorCode, HeartbeatAckPayload, HeartbeatPayload, HistoryHelloAckPayload,
    HistoryHelloPayload, MessageType, RawEnvelope, TransferLimits, PROTOCOL_VERSION,
};

/// How often the history reader is asked to send a `heartbeat`: the same two
/// seconds the EA's handshake advertises.
const HEARTBEAT_INTERVAL_MS: u64 = 2000;
/// Silence on a history connection after which the host drops it: the same six
/// seconds the EA's handshake advertises and `HEARTBEAT_TIMEOUT` enforces.
const HEARTBEAT_TIMEOUT_MS: u64 = 6000;
/// How long a history reader that connects before the EA is held for the EA's
/// session. Both programs reconnect on their own timers, so either can come
/// first. The reader gives up an unanswered handshake after 3 s
/// (`BRIDGE_HANDSHAKE_TIMEOUT_MS`), so the refusal must reach it before that.
pub(crate) const LIVE_SESSION_WAIT: Duration = Duration::from_millis(2500);

/// Serves one history reader connection: the handshake that binds it to the
/// live EA session, then the loop that serves the history reads until that
/// session ends or a newer history connection replaces it.
pub(crate) async fn serve_history_connection(
    peer: PeerConnection<'_>,
    hello: Envelope,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    endpoint: &BridgeEndpoint,
) {
    let PeerConnection {
        stream,
        source,
        connection,
    } = peer;
    let Some(session_id) =
        accept_history_reader(stream, source, hello, events, state, endpoint, connection).await
    else {
        return;
    };
    let written_ids = history_loop(
        stream,
        source,
        events,
        state,
        adapter,
        connection,
        &session_id,
    )
    .await;
    // Only a connection that still holds the link releases it, so a newer
    // service connection keeps its binding and its capabilities.
    release_history_link(events, state, connection);
    // The link is gone before the hand-back wakes the outbound flush, so the
    // next service connection to bind writes the handed-back requests again.
    hand_back_history_requests(state, &session_id, &written_ids);
}

/// Refuses the connection the way every handshake refusal does: an id-less
/// `rust-error` frame and one log line. Only an outdated history reader's
/// refusal publishes on the live session's status (see
/// [`report_outdated_history_reader`]); every other refusal publishes nothing,
/// because a refused history connection never was the bridge session.
async fn refuse_history_connection(stream: &mut TcpStream, code: ErrorCode, message: &str) {
    refuse_hello(stream, code, message).await;
    let line = format!("history reader connection refused: {message}");
    log_warn(line.as_str());
}

/// The live EA session a history reader binds to: the session it is bound to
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

/// The live EA session, waited for up to [`LIVE_SESSION_WAIT`].
async fn wait_for_live_session(state: &BridgeState) -> Option<LiveSessionIdentity> {
    // Subscribed before the first look, so no session start is missed.
    let mut session_changes = state.outbound_signal.subscribe();
    let live_session = async {
        loop {
            if let Some(live) = live_session_identity(state) {
                return Some(live);
            }
            session_changes.changed().await.ok()?;
        }
    };
    tokio::time::timeout(LIVE_SESSION_WAIT, live_session)
        .await
        .ok()
        .flatten()
}

/// Refuses a history reader no EA session is live for. It retries until the EA
/// connects and the bridge status already reports the missing EA, so the line
/// is a diagnostic, not a warning.
async fn refuse_without_live_session(stream: &mut TcpStream) {
    let message = "no live bridge session";
    refuse_hello(stream, ErrorCode::HandshakeRequired, message).await;
    log_info(&format!("history reader connection refused: {message}"));
}

/// The refusal of a history reader whose own module version is not the one
/// this build requires, or `None` when it is. Checked before the payload schema
/// so an outdated service still reports the required and installed versions;
/// invalid values are never echoed.
fn history_reader_version_refusal(payload: &serde_json::Value) -> Option<String> {
    let required = trading_core::protocol::history_reader_version();
    let reported = reported_component_version(payload.get("history_reader_version"));
    if reported == Some(required) {
        return None;
    }
    Some(match reported {
        Some(reported) => format!(
            "App requires MT5 history reader version {required}, but installed history reader version is {reported}. Update and reattach the history reader in MT5."
        ),
        None => format!(
            "App requires MT5 history reader version {required}, but the history reader did not report a valid version. Update and reattach the history reader in MT5."
        ),
    })
}

/// Reports an outdated history reader on the live session's status so the UI
/// can offer to update it. Nothing is reported while no session is live, while
/// the session ends before the report, while a reader is already bound, or while
/// the same refusal is already reported: an old copy beside a working one is not
/// a problem to report, and a reader reconnects every few seconds, so the same
/// refusal is reported once.
fn report_outdated_history_reader(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    message: &str,
) {
    let Some(live) = live_session_identity(state) else {
        return;
    };
    let _ = claim_for_session(state, &live.session_id, || {
        let nothing_to_report = {
            let status = state.status.lock().expect("bridge status mutex poisoned");
            status.history_reader_connected
                || (status.component_outdated && status.message.as_deref() == Some(message))
        };
        if nothing_to_report {
            return;
        }
        publish(events, state, |status| {
            status.component_outdated = true;
            status.message = Some(message.to_owned());
        });
    });
}

/// Whether the service covers the live session: its negotiated limits are at
/// least the session's own. A service that fell short would answer the pages the
/// session already allows too small, so it is refused instead of binding it.
fn history_reader_limits_cover_session(
    state: &BridgeState,
    service_limits: &TransferLimits,
) -> bool {
    let session_limits = *state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned");
    service_limits.max_frame_bytes >= session_limits.max_frame_bytes
        && service_limits.max_ticks_per_page >= session_limits.max_ticks_per_page
}

/// Accepts one history reader connection and returns the EA session it was
/// bound to, or `None` when it was refused and the socket is done.
async fn accept_history_reader(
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
    if let Some(message) = history_reader_version_refusal(&hello.payload) {
        report_outdated_history_reader(events, state, &message);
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
            "MT5 history reader sent an invalid connection handshake. Recompile and reattach the history reader in MT5.",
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
    let Some(live) = wait_for_live_session(state).await else {
        refuse_without_live_session(stream).await;
        return None;
    };
    if !payload.binds_to(&live.terminal, &live.account, &live.server) {
        refuse_history_connection(
            stream,
            ErrorCode::AuthFailed,
            "history reader does not match the live session",
        )
        .await;
        return None;
    }
    if !history_reader_limits_cover_session(state, &transfer_limits) {
        refuse_history_connection(
            stream,
            ErrorCode::InvalidMessage,
            "history reader does not cover the live session",
        )
        .await;
        return None;
    }
    let link = HistoryLink {
        connection,
        session_id: live.session_id.clone(),
    };
    // Echoed as offered: the service is the only peer serving history, so the
    // host serves a capability exactly when the service reports it can.
    let capabilities = HistoryCapabilities {
        tick_price_counts: payload.tick_price_counts,
        tick_footprint_counts: payload.tick_footprint_counts,
        other_symbol_series: payload.other_symbol_series,
    };
    // Bound under the session gate: a session that ends during the handshake
    // must not leave a link behind.
    if claim_for_session(state, &live.session_id, || {
        bind_history_link(events, state, link, capabilities);
    })
    .is_err()
    {
        refuse_without_live_session(stream).await;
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
            tick_price_counts: capabilities.tick_price_counts,
            tick_footprint_counts: capabilities.tick_footprint_counts,
            other_symbol_series: capabilities.other_symbol_series,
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

/// What the history loop does after one frame of a bound connection.
enum HistoryFrameOutcome {
    /// Frame handled; the connection continues.
    Continue,
    /// The connection is finished: the transport failed, the frame was refused
    /// or a handler asked for a close.
    Close,
}

/// Serves an accepted history connection while the live EA session is the one
/// it was bound to and the connection still holds the link: every turn it
/// writes the history requests, then answers the snapshots, correlated errors
/// and heartbeats of the service. Returns the ids it wrote so the caller can
/// hand the still awaited ones back.
async fn history_loop(
    stream: &mut TcpStream,
    source: &mut FrameSource,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    connection: u64,
    session_id: &str,
) -> HashSet<String> {
    let mut outbound_rx = state.history_signal.subscribe();
    let mut last_frame = tokio::time::Instant::now();
    let mut written_ids = HashSet::new();
    let still_bound =
        || history_link_is(state, connection, session_id) && state.is_current_session(session_id);
    while still_bound() {
        answer_streamed_reads(state, events, session_id);
        // Every turn drains this connection's reads, so a request queued while
        // the service was idle goes out without waiting for its next heartbeat.
        match flush_history_requests(stream, state, events, session_id).await {
            Ok(ids) => written_ids.extend(ids),
            Err(_) => break,
        }
        prune_written_history_ids(state, &mut written_ids);
        if written_ids.is_empty() {
            match flush_watch_daily_close(stream, state, session_id).await {
                Ok(Some(request_id)) => {
                    written_ids.insert(request_id);
                }
                Ok(None) => {}
                Err(_) => break,
            }
        }
        // MT5 can block the service for tens of seconds on a history read, during
        // which it cannot heartbeat: only a connection with nothing awaited is
        // gone after the heartbeat timeout.
        let silence_limit = if written_ids.is_empty() {
            HEARTBEAT_TIMEOUT
        } else {
            TICK_ANSWER_TIMEOUT
        };
        let remaining = silence_limit.saturating_sub(last_frame.elapsed());
        let message = tokio::select! {
            // `read_one_raw` may pop an already-decoded frame before returning
            // Ready. Prefer that branch so cancellation never discards it.
            biased;
            result = read_one_raw(stream, source, remaining) => match result {
                Ok(message) => message,
                Err(_) => break,
            },
            changed = outbound_rx.changed() => {
                if changed.is_err() {
                    break;
                }
                // Woken so a queued request goes out, and so a session end or a
                // newer history connection is noticed without waiting out the
                // silence limit.
                continue;
            }
        };
        // Any frame, whatever it answers, proves the service is alive.
        last_frame = tokio::time::Instant::now();
        if !still_bound() {
            break;
        }
        let inbound = Inbound {
            events,
            state,
            adapter,
            session_id,
        };
        match answer_history_frame(stream, &inbound, message).await {
            HistoryFrameOutcome::Continue => {}
            HistoryFrameOutcome::Close => break,
        }
    }
    written_ids
}

/// Answers one frame of a bound history connection. The history answers go to
/// the same handlers the EA's loop uses, built with the bound session: a
/// malformed answer closes only this connection, never the EA session or the
/// status that describes it.
async fn answer_history_frame(
    stream: &mut TcpStream,
    inbound: &Inbound<'_>,
    message: RawEnvelope,
) -> HistoryFrameOutcome {
    let session_id = inbound.session_id;
    let message_id = message.id.clone();
    if message.session_id.as_deref() != Some(session_id) {
        refuse_history_frame(
            stream,
            message_id,
            session_id,
            "unsupported history message",
        )
        .await;
        return HistoryFrameOutcome::Close;
    }
    let outcome = match message.message_type {
        // The market frames read their payload straight from the raw JSON text.
        MessageType::HistorySnapshot => history_snapshot(inbound, message).await,
        MessageType::TickHistorySnapshot => tick_history(inbound, message).await,
        MessageType::TickPriceHistorySnapshot => tick_price_history(inbound, message).await,
        MessageType::TickFootprintHistorySnapshot => footprint_counts_snapshot(inbound, message),
        // Every other frame keeps the `serde_json::Value` payload its handler
        // inspects, materialised exactly as the whole-frame decode used to; a
        // payload that cannot be materialised closes the connection, as a frame
        // that never decoded did.
        _ => {
            let Ok(message) = message.into_envelope() else {
                let reason = "invalid frame payload";
                refuse_history_frame(stream, message_id, session_id, reason).await;
                return HistoryFrameOutcome::Close;
            };
            match message.message_type {
                MessageType::Error => tick_history_error(inbound, message).await,
                MessageType::HeartbeatAck => return HistoryFrameOutcome::Continue,
                MessageType::Heartbeat => {
                    return if answer_history_heartbeat(stream, message, session_id).await {
                        HistoryFrameOutcome::Continue
                    } else {
                        HistoryFrameOutcome::Close
                    };
                }
                _ => {
                    refuse_history_frame(
                        stream,
                        message_id,
                        session_id,
                        "unsupported history message",
                    )
                    .await;
                    return HistoryFrameOutcome::Close;
                }
            }
        }
    };
    match outcome {
        InboundOutcome::Continue | InboundOutcome::HeartbeatAcked => HistoryFrameOutcome::Continue,
        InboundOutcome::Close => HistoryFrameOutcome::Close,
        InboundOutcome::Teardown(reason) => {
            log_history_frame_refusal(reason);
            HistoryFrameOutcome::Close
        }
        InboundOutcome::ErrorFrame(code, reason) => {
            send_error(
                stream,
                message_id,
                Some(session_id.to_owned()),
                code,
                reason,
            )
            .await;
            log_history_frame_refusal(reason);
            HistoryFrameOutcome::Close
        }
    }
}

/// One log line for a history connection closed by a frame its handlers
/// refused: the EA session keeps running and reports nothing.
fn log_history_frame_refusal(reason: &str) {
    let line = format!("history connection closed: {reason}");
    log_warn(line.as_str());
}

/// Answers one heartbeat of the service without touching the EA's status or its
/// own liveness clock; `false` when the transport or the payload was bad.
async fn answer_history_heartbeat(
    stream: &mut TcpStream,
    message: Envelope,
    session_id: &str,
) -> bool {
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
