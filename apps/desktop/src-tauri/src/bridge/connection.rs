//! One accepted bridge connection: handshake, the post-handshake frame loop
//! and the server task that accepts connections forever.
//!
//! The loop is deliberately small. Per-frame work lives in the
//! `inbound_market` / `inbound_execution` handlers, which report back an
//! [`InboundOutcome`] so the loop — and only the loop — owns the two
//! teardown-adjacent side effects: answering a protocol violation with an
//! error frame and publishing the protocol-error status.

use super::{
    account_snapshot, answer_streamed_reads, bar_update, disconnect, end_current_session,
    expire_awaited_ticks, flush_outbound, footprint_counts_snapshot, heartbeat, history_snapshot,
    order_check_error, order_check_result, order_command_error, order_command_update,
    portfolio_snapshot, protocol_error, protocol_error_session, publish, quote_update, read_one,
    read_one_raw, reconcile_error, reconcile_snapshot, risk_quote_error, risk_quote_result,
    run_handshake, send_error, serve_history_connection, symbol_info, symbol_search, tauri_events,
    tick_history, tick_history_error, tick_price_history, tick_stream, trading_permission,
    BridgeConnectionState, BridgeEvents, BridgeState, ExecutionAdapterState, FrameSource,
    HANDSHAKE_TIMEOUT, HEARTBEAT_TIMEOUT,
};
use crate::bridge::endpoint::BridgeEndpoint;
use std::{net::SocketAddr, sync::Arc};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::watch,
    task::JoinSet,
};
use trading_core::protocol::{ErrorCode, MessageType, RawEnvelope, PROTOCOL_VERSION};

/// Shared context for one inbound frame, built after the version and
/// session checks. Holds only shared borrows so the loop keeps exclusive
/// access to the stream and can answer `ErrorFrame` outcomes.
pub(crate) struct Inbound<'a> {
    pub(crate) events: &'a Arc<dyn BridgeEvents>,
    pub(crate) state: &'a BridgeState,
    pub(crate) adapter: &'a ExecutionAdapterState,
    pub(crate) session_id: &'a str,
}

impl<'a> Inbound<'a> {
    /// The same frame's context, working on `chart`.
    pub(crate) fn on_chart<'c>(&self, chart: &'c BridgeState) -> Inbound<'c>
    where
        'a: 'c,
    {
        Inbound {
            events: self.events,
            state: chart,
            adapter: self.adapter,
            session_id: self.session_id,
        }
    }
}

/// The transport halves of one accepted connection plus the accept number that
/// keeps the session id its handshake answers unique. A handshake takes them as
/// one handle: it is the handshake that sets the frame budget its negotiation
/// produced, and the post-handshake loop needs both halves back afterwards.
pub(crate) struct PeerConnection<'a> {
    pub(crate) stream: &'a mut TcpStream,
    pub(crate) source: &'a mut FrameSource,
    pub(crate) connection: u64,
}

/// How the connection loop continues after one dispatched frame.
pub(crate) enum InboundOutcome {
    /// Frame handled; the loop continues with the next read.
    Continue,
    /// A healthy heartbeat was acknowledged after refreshing the liveness
    /// clock and publishing its status.
    HeartbeatAcked,
    /// The transport failed (an ack write could not complete); the loop
    /// disconnects without a protocol-error status.
    Close,
    /// Protocol violation; the loop publishes the error status and
    /// disconnects.
    Teardown(&'static str),
    /// Protocol violation; the loop answers with the error frame, publishes
    /// the error status and disconnects.
    ErrorFrame(ErrorCode, &'static str),
}

pub(crate) async fn handle_connection(
    mut stream: TcpStream,
    events: Arc<dyn BridgeEvents>,
    state: BridgeState,
    adapter: ExecutionAdapterState,
    endpoint: Arc<BridgeEndpoint>,
    session_number: u64,
) {
    // Small control frames should not wait behind Nagle coalescing. MQL5 does
    // not expose TCP_NODELAY, but enabling it on our endpoint removes the
    // avoidable half of that interaction.
    let _ = stream.set_nodelay(true);
    let mut source = FrameSource::new();
    let first = match read_one(&mut stream, &mut source, HANDSHAKE_TIMEOUT).await {
        Ok(first) => first,
        Err(_) => {
            protocol_error(&events, &state, "malformed handshake");
            return;
        }
    };
    // The first frame names the peer: only the history reader opens with a
    // `history_hello`. Everything else goes through the EA handshake, which owns
    // the session and the status the history reader only attaches to.
    if first.message_type == MessageType::HistoryHello {
        serve_history_connection(
            PeerConnection {
                stream: &mut stream,
                source: &mut source,
                connection: session_number,
            },
            first,
            &events,
            &state,
            &adapter,
            &endpoint,
        )
        .await;
        return;
    }
    let Some(session_id) = run_handshake(
        PeerConnection {
            stream: &mut stream,
            source: &mut source,
            connection: session_number,
        },
        first,
        &events,
        &state,
        &adapter,
        &endpoint,
    )
    .await
    else {
        return;
    };
    let mut outbound_rx = state.outbound_signal.subscribe();
    let mut last_heartbeat = tokio::time::Instant::now();
    let mut last_tick_expiry = tokio::time::Instant::now();
    let mut needs_outbound_flush = true;
    let mut needs_stream_check = true;
    loop {
        if !state.is_current_session(&session_id) {
            break;
        }
        if outbound_rx.has_changed().unwrap_or(false) {
            let _ = outbound_rx.borrow_and_update();
            needs_outbound_flush = true;
            needs_stream_check = true;
        }
        // A tick request the EA never answered must not hold the host's one tick
        // slot: the timeout is checked every second, and the EA's heartbeat
        // (every 2 s) keeps the loop turning.
        if last_tick_expiry.elapsed() >= std::time::Duration::from_secs(1) {
            expire_awaited_ticks(&state, &events, &session_id);
            last_tick_expiry = tokio::time::Instant::now();
        }
        // A live read the streamed ticks already cover never reaches the EA, so the flush below
        // writes no page for it.
        if needs_stream_check {
            answer_streamed_reads(&state, &events, &session_id);
            needs_stream_check = false;
        }
        if needs_outbound_flush {
            if flush_outbound(&mut stream, &state, &adapter, &session_id)
                .await
                .is_err()
            {
                break;
            }
            needs_outbound_flush = false;
        }
        let remaining = HEARTBEAT_TIMEOUT.saturating_sub(last_heartbeat.elapsed());
        let message = tokio::select! {
            // `read_one_raw` may pop an already-decoded frame before returning
            // Ready. Prefer that branch when the outbound signal is also
            // ready so cancellation can never discard the popped frame.
            biased;
            result = read_one_raw(&mut stream, &mut source, remaining) => {
                match result {
                    Ok(value) => value,
                    Err(_) => break,
                }
            }
            changed = outbound_rx.changed() => {
                if changed.is_err() {
                    break;
                }
                needs_outbound_flush = true;
                needs_stream_check = true;
                // The loop head drains all last-wins pending slots and the
                // execution queue immediately.
                continue;
            }
        };
        if !state.is_current_session(&session_id) {
            break;
        }
        if message.v != PROTOCOL_VERSION {
            send_error(
                &mut stream,
                message.id,
                Some(session_id.clone()),
                ErrorCode::UnsupportedVersion,
                "unsupported protocol version",
            )
            .await;
            protocol_error_session(
                &events,
                &state,
                &adapter,
                &session_id,
                "unsupported protocol version",
            );
            break;
        }
        if message.session_id.as_deref() != Some(session_id.as_str()) {
            send_error(
                &mut stream,
                message.id,
                Some(session_id.clone()),
                ErrorCode::SessionMismatch,
                "session mismatch",
            )
            .await;
            protocol_error_session(&events, &state, &adapter, &session_id, "session mismatch");
            break;
        }
        let inbound = Inbound {
            events: &events,
            state: &state,
            adapter: &adapter,
            session_id: session_id.as_str(),
        };
        // Cloned before the dispatch consumes the envelope: the loop needs
        // the id to answer `ErrorFrame` outcomes.
        let message_id = message.id.clone();
        let message_type = message.message_type;
        let outcome = match message.message_type {
            // The seven high-volume market frames read their payload straight
            // from the raw JSON text, so a 50k tick page never builds a
            // `serde_json::Value` tree.
            MessageType::HistorySnapshot => history_snapshot(&inbound, message).await,
            MessageType::BarUpdate => bar_update(&inbound, message).await,
            MessageType::QuoteUpdate => quote_update(&inbound, message).await,
            MessageType::TickHistorySnapshot => tick_history(&inbound, message).await,
            MessageType::TickPriceHistorySnapshot => tick_price_history(&inbound, message).await,
            MessageType::TickFootprintHistorySnapshot => {
                footprint_counts_snapshot(&inbound, message)
            }
            MessageType::TickStream => tick_stream(&inbound, message).await,
            _ => answer_value_frame(&mut stream, &inbound, message, &mut last_heartbeat).await,
        };
        needs_stream_check |= matches!(
            message_type,
            MessageType::TickStream
                | MessageType::QuoteUpdate
                | MessageType::TickHistorySnapshot
                | MessageType::TickFootprintHistorySnapshot
                | MessageType::HistorySnapshot
        );
        needs_outbound_flush |= !matches!(
            message_type,
            MessageType::TickStream
                | MessageType::QuoteUpdate
                | MessageType::BarUpdate
                | MessageType::HeartbeatAck
        );
        match outcome {
            InboundOutcome::Continue => continue,
            InboundOutcome::HeartbeatAcked => {}
            InboundOutcome::Close => break,
            InboundOutcome::Teardown(reason) => {
                protocol_error_session(&events, &state, &adapter, &session_id, reason);
                break;
            }
            InboundOutcome::ErrorFrame(code, reason) => {
                send_error(
                    &mut stream,
                    message_id,
                    Some(session_id.clone()),
                    code,
                    reason,
                )
                .await;
                protocol_error_session(&events, &state, &adapter, &session_id, reason);
                break;
            }
        }
        if last_heartbeat.elapsed() > HEARTBEAT_TIMEOUT {
            break;
        }
    }
    disconnect(&events, &state, &adapter, &session_id);
}

/// Answers one frame whose handler inspects a `serde_json::Value` payload: the
/// payload is materialised from the raw JSON text once, exactly as the
/// whole-frame decode used to, so a payload that cannot be materialised is
/// refused with the error frame a malformed frame always produced.
async fn answer_value_frame(
    stream: &mut TcpStream,
    inbound: &Inbound<'_>,
    message: RawEnvelope,
    last_heartbeat: &mut tokio::time::Instant,
) -> InboundOutcome {
    let Ok(message) = message.into_envelope() else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid frame payload");
    };
    match message.message_type {
        MessageType::PortfolioSnapshot => portfolio_snapshot(inbound, message).await,
        MessageType::ReconcileSnapshot => reconcile_snapshot(inbound, message).await,
        MessageType::ReconcileError => reconcile_error(inbound, message).await,
        MessageType::OrderCheckError => order_check_error(inbound, message).await,
        MessageType::OrderCheckResult => order_check_result(inbound, message).await,
        MessageType::RiskQuoteError => risk_quote_error(inbound, message).await,
        MessageType::RiskQuoteResult => risk_quote_result(inbound, message).await,
        MessageType::AccountSnapshot => account_snapshot(inbound, message).await,
        MessageType::SymbolInfoResult => symbol_info(inbound, message).await,
        MessageType::SymbolSearchResult => symbol_search(inbound, message).await,
        MessageType::Error => tick_history_error(inbound, message).await,
        // `heartbeat_ack` has no side effect beyond its parse, and the
        // original arm continued on both outcomes.
        MessageType::HeartbeatAck => InboundOutcome::Continue,
        MessageType::Heartbeat => heartbeat(stream, inbound, message, last_heartbeat).await,
        MessageType::TradingPermission => trading_permission(inbound, message).await,
        MessageType::OrderCommandUpdate => order_command_update(stream, inbound, message).await,
        MessageType::OrderCommandError => order_command_error(stream, inbound, message).await,
        // Handshake-only messages, request frames (the bridge is their
        // origin) and unknown variants are "unsupported control message":
        // error frame plus teardown, exactly like the final guard of the
        // original if-chain.
        _ => InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "unsupported control message"),
    }
}

/// A busy port must not permanently stop the bridge server. Retrying only
/// creates the listener; session establishment still requires a valid handshake.
pub(crate) async fn bind_listener(
    address: SocketAddr,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
) -> TcpListener {
    let mut delay = std::time::Duration::from_secs(1);
    loop {
        match TcpListener::bind(address).await {
            Ok(listener) => {
                publish(events, state, |status| {
                    status.state = BridgeConnectionState::Connecting;
                    status.message = Some("Waiting for MT5 bridge to connect.".into());
                    status.clear_refusal_flags();
                });
                return listener;
            }
            Err(error) => {
                publish(events, state, |status| {
                    status.state = BridgeConnectionState::ProtocolError;
                    status.message = Some(format!(
                        "bridge bind failed: {error}; retrying in {}s",
                        delay.as_secs()
                    ));
                    status.clear_refusal_flags();
                });
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(std::time::Duration::from_secs(10));
            }
        }
    }
}

pub(crate) async fn run_server(
    app: tauri::AppHandle,
    state: BridgeState,
    adapter: ExecutionAdapterState,
    endpoints: watch::Receiver<BridgeEndpoint>,
) {
    serve_endpoints(
        super::coalesced_events::coalescing_events(tauri_events(&app)),
        state,
        adapter,
        endpoints,
    )
    .await;
}

/// Serves the bridge on the endpoint `endpoints` currently holds, and follows it: when
/// a settings save publishes a different endpoint, the open connections are closed, the
/// current session ends through the usual session-end path, and the listener is bound
/// again on the new address. Returns only when the endpoint publisher is gone.
pub(crate) async fn serve_endpoints(
    events: Arc<dyn BridgeEvents>,
    state: BridgeState,
    adapter: ExecutionAdapterState,
    mut endpoints: watch::Receiver<BridgeEndpoint>,
) {
    let mut session_number = 0u64;
    loop {
        let endpoint = Arc::new(endpoints.borrow_and_update().clone());
        let address = match validate_bind_address(&endpoint.address) {
            Ok(address) => address,
            Err(message) => {
                protocol_error(&events, &state, message);
                if endpoints.changed().await.is_err() {
                    return;
                }
                continue;
            }
        };
        let listener = tokio::select! {
            listener = bind_listener(address, &events, &state) => listener,
            changed = endpoints.changed() => {
                if changed.is_err() {
                    return;
                }
                continue;
            }
        };
        let mut connections = JoinSet::new();
        let publisher_alive = loop {
            tokio::select! {
                accepted = listener.accept() => {
                    let Ok((stream, _)) = accepted else {
                        continue;
                    };
                    session_number = session_number.wrapping_add(1);
                    connections.spawn(handle_connection(
                        stream,
                        Arc::clone(&events),
                        state.clone(),
                        adapter.clone(),
                        Arc::clone(&endpoint),
                        session_number,
                    ));
                }
                changed = endpoints.changed() => break changed.is_ok(),
                Some(_) = connections.join_next() => {}
            }
        };
        // Cancelled connections are awaited, so none can establish a session after
        // the current one ends below; the listener closes when this iteration ends,
        // which frees the port before the next bind.
        connections.abort_all();
        while connections.join_next().await.is_some() {}
        end_current_session(&events, &state, &adapter);
        if !publisher_alive {
            return;
        }
    }
}

pub(crate) fn validate_bind_address(value: &str) -> Result<SocketAddr, &'static str> {
    let address: SocketAddr = value.parse().map_err(|_| "invalid bridge address")?;
    if address.ip().is_loopback() {
        Ok(address)
    } else {
        Err("bridge address must use loopback")
    }
}
