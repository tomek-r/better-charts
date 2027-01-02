use super::{
    bridge_emit, clear_history_link, clear_indicator_series, clear_indicator_ticks,
    clear_request_slots, clear_unavailable_other_symbols, disconnect, drop_chart_tick_read,
    drop_footprint_feed, drop_live_profile, invalidate_validated_order_check, now_ms,
    protocol_error, protocol_error_component_outdated, protocol_error_session,
    protocol_error_token_mismatch, publish, publish_market, queue_reconciliation, reset_live_ticks,
    reset_reconciliation, send, send_error, BridgeConnectionState, BridgeEvents, BridgeState,
    ChartEvent, ExecutionAdapterState, MarketSnapshot, PeerConnection, ReconciliationStatus,
    TerminalIdentity,
};
use crate::bridge::endpoint::BridgeEndpoint;
use std::sync::Arc;
use tokio::net::TcpStream;
use trading_core::protocol::{
    initial_history_bars, Envelope, ErrorCode, HelloAckPayload, HelloPayload, HistoryRequest,
    MessageType, SymbolInfoRequest, TransferLimits, PROTOCOL_VERSION,
};

/// A component version string from `hello`, or `None` when absent, not a
/// string, or not `<digits>.<digits>[.<digits>]` within 32 bytes. Shared with
/// the history reader's own handshake, which checks its module version the
/// same way.
pub(crate) fn reported_component_version(value: Option<&serde_json::Value>) -> Option<&str> {
    value.and_then(|value| value.as_str()).filter(|value| {
        value.len() <= 32
            && matches!(value.split('.').count(), 2 | 3)
            && value
                .split('.')
                .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
    })
}

/// Whether `token` is the token of `endpoint`. A nonempty expected token is
/// required outside development builds, where an unset token admits the
/// connected peer.
pub(crate) fn token_matches(endpoint: &BridgeEndpoint, token: &str) -> bool {
    (!endpoint.token.is_empty() || cfg!(debug_assertions)) && token == endpoint.token
}

pub(crate) fn configured_transfer_limits(
    frame_bytes: Option<&str>,
) -> Result<TransferLimits, &'static str> {
    let mut limits = TransferLimits::measured_default();
    if let Some(value) = frame_bytes {
        limits.max_frame_bytes = value
            .parse()
            .map_err(|_| "invalid frame size configuration")?;
    }
    limits.validate()?;
    Ok(limits)
}

/// Refuses the connection with the same id-less `rust-error` frame every
/// handshake refusal sends; the caller then publishes the matching status. The
/// history reader's handshake refuses with the same frame, but publishes
/// nothing.
pub(crate) async fn refuse_hello(stream: &mut TcpStream, code: ErrorCode, message: &str) {
    send_error(stream, "rust-error".into(), None, code, message).await;
}

/// Post-accept protocol for one connection, starting from the first frame the
/// connection already read to tell an EA from a history reader. On success
/// returns the new `session_id` with every post-handshake side effect already in
/// place: the slots are reset, the F-2/F-5 gates are set, the bridge status and
/// the market snapshot are published, the `hello_ack` is sent, the 7-day
/// reconciliation request is queued, and the chart's first history window is
/// queued for the history connection. Every failure path emits the
/// right status itself (or disconnects), so `None` means "return from the
/// connection task" and no further cleanup is needed.
pub(crate) async fn run_handshake(
    peer: PeerConnection<'_>,
    hello: Envelope,
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    endpoint: &BridgeEndpoint,
) -> Option<String> {
    let PeerConnection {
        stream,
        source,
        connection: session_number,
    } = peer;
    if hello.v != PROTOCOL_VERSION {
        refuse_hello(
            stream,
            ErrorCode::UnsupportedVersion,
            "unsupported protocol version",
        )
        .await;
        protocol_error(events, state, "unsupported protocol version");
        return None;
    }
    if hello.message_type != MessageType::Hello || hello.session_id.is_some() {
        refuse_hello(stream, ErrorCode::HandshakeRequired, "hello required").await;
        protocol_error(events, state, "hello required");
        return None;
    }
    let expected_version = trading_core::protocol::expert_adviser_version();
    let reported_version = reported_component_version(hello.payload.get("expert_version"));
    if reported_version != Some(expected_version) {
        let message = match reported_version {
            Some(version) => format!("App requires MT5 bridge version {expected_version}, but installed bridge version is {version}. Update and reattach BetterChartsBridge in MT5."),
            None => format!("App requires MT5 bridge version {expected_version}, but the bridge did not report a valid version. Update and reattach BetterChartsBridge in MT5."),
        };
        refuse_hello(stream, ErrorCode::UnsupportedVersion, &message).await;
        protocol_error_component_outdated(events, state, message);
        return None;
    }
    let invalid_hello_message = "MT5 bridge sent an invalid connection handshake. Recompile and reattach BetterChartsBridge in MT5.";
    let hello_payload: HelloPayload = match serde_json::from_value(hello.payload) {
        Ok(v) => v,
        Err(_) => {
            refuse_hello(stream, ErrorCode::InvalidMessage, invalid_hello_message).await;
            protocol_error(events, state, invalid_hello_message);
            return None;
        }
    };
    if !token_matches(endpoint, &hello_payload.token) {
        refuse_hello(stream, ErrorCode::AuthFailed, "authentication failed").await;
        protocol_error_token_mismatch(events, state, "authentication failed");
        return None;
    }
    let supported_timeframes =
        match trading_core::protocol::supported_timeframes(&hello_payload.supported_timeframes) {
            Ok(codes) => codes,
            Err(message) => {
                refuse_hello(stream, ErrorCode::InvalidMessage, message).await;
                protocol_error(events, state, message);
                return None;
            }
        };
    let transfer_limits =
        match configured_transfer_limits(Some(&endpoint.max_frame_bytes.to_string()))
            .and_then(|limits| limits.negotiate(hello_payload.transfer_limits))
        {
            Ok(limits) => limits,
            Err(message) => {
                refuse_hello(stream, ErrorCode::InvalidMessage, message).await;
                protocol_error(events, state, message);
                return None;
            }
        };
    source.set_max_frame_size(transfer_limits.max_frame_bytes as usize);
    let session_start = state
        .chart_selection
        .lock()
        .expect("chart selection mutex poisoned")
        .begin_session(
            &TerminalIdentity {
                terminal: hello_payload.terminal_id.clone(),
                account: hello_payload.account_login.clone(),
                server: hello_payload.broker_server.clone(),
            },
            &hello_payload.chart_symbol,
            &supported_timeframes,
        );
    let requested_history = HistoryRequest {
        symbol: session_start.request.symbol,
        timeframe: session_start.request.timeframe,
        bars: initial_history_bars(),
        before_ms: None,
    };
    if requested_history.validate().is_err() {
        refuse_hello(stream, ErrorCode::InvalidMessage, "invalid chart symbol").await;
        protocol_error(events, state, "invalid chart symbol");
        return None;
    }
    let session_id = format!("session-{}-{}", now_ms(), session_number);
    let session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    *state
        .tick_stream
        .lock()
        .expect("tick stream capability mutex poisoned") = hello_payload.tick_stream;
    *state
        .chart_feeds
        .lock()
        .expect("chart feeds capability mutex poisoned") = hello_payload.chart_feeds;
    *state
        .watch_quotes
        .lock()
        .expect("watch quotes capability mutex poisoned") = hello_payload.watch_quotes;
    *state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned") = transfer_limits;
    *state
        .current_session
        .lock()
        .expect("session mutex poisoned") = Some(session_id.clone());
    // A new session inherits no history connection and no history capabilities:
    // a service bound to the previous session ends with it, and the EA hello's
    // history fields are ignored.
    clear_history_link(state);
    reset_reconciliation(
        events,
        state,
        ReconciliationStatus::unavailable("waiting for terminal reconciliation request"),
    );
    invalidate_validated_order_check(state);
    // A new session inherits nothing (F-1): the previous in-flight command
    // goes `unknown`, queued commands are dropped (`QueueDropped`); the
    // handshake sets the F-2 gates and the F-5 session account binding.
    adapter.session_started_for_session(
        &session_id,
        hello_payload.trading_enabled,
        &hello_payload.account_login,
        &hello_payload.broker_server,
    );
    // Pages, indicator series, indicator ticks, the chart's tick bars read, its
    // footprint feed, its live profile and its tick profile belong to the session
    // that asked for them, on every open chart.
    for chart in state.open_charts() {
        chart.clear_history_page_slots();
        clear_indicator_series(&chart);
        clear_indicator_ticks(&chart);
        drop_chart_tick_read(&chart);
        drop_footprint_feed(&chart);
        drop_live_profile(&chart);
        chart
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .clear();
    }
    // The streamed ticks of every open chart, the profile requests and the
    // reserved keys every chart still awaited belong to the session that asked
    // for them too, and so do the symbols the previous broker had no history
    // for: another account or broker may list them.
    clear_unavailable_other_symbols(state);
    // Symbols and broker metadata belong to one `login@server`: rebind the
    // mirror so another account or broker never sees them.
    state.bind_symbol_cache_account(&hello_payload.account_login, &hello_payload.broker_server);
    for chart in state.open_charts() {
        reset_live_ticks(&chart);
    }
    clear_request_slots(state);
    // The chart's window travels the history connection, which writes it once a
    // history reader is bound: the reopened window is the active chart's.
    let active = state.active_chart();
    *active
        .pending_history
        .lock()
        .expect("history mutex poisoned") = Some(requested_history);
    // Every chart whose window this session reopens asks for its symbol metadata
    // too, so a background chart gets its digits, tick size and description.
    for chart in state.open_charts() {
        let reopened_symbol = chart
            .pending_history
            .lock()
            .expect("history mutex poisoned")
            .as_ref()
            .map(|request| request.symbol.clone());
        if let Some(symbol) = reopened_symbol {
            chart.queue_symbol_info(SymbolInfoRequest { symbol });
        }
    }
    publish(events, state, |status| {
        status.state = BridgeConnectionState::Connected;
        status.supported_timeframes = supported_timeframes;
        status.terminal = Some(hello_payload.terminal_id.clone());
        status.account = Some(hello_payload.account_login.clone());
        status.server = Some(hello_payload.broker_server.clone());
        status.message = None;
        // A successful handshake ends whatever the previous refusal reported.
        status.clear_refusal_flags();
        status.market_session = None;
        status.market_sessions.clear();
        status.broker_utc_offset_minutes = None;
        status.partial_close = hello_payload.partial_close;
        status.other_symbol_series = false;
        status.history_reader_connected = false;
        status.trading_enabled = hello_payload.trading_enabled;
    });
    drop(session_work);
    for chart in state.open_charts() {
        publish_market(events, &chart, &session_id, MarketSnapshot::default());
    }
    if let Some(notice) = session_start.rejected {
        bridge_emit(
            events,
            "selection-fallback",
            ChartEvent::new(&active, notice),
        );
    }
    if send(
        stream,
        MessageType::HelloAck,
        "rust-hello-ack".into(),
        Some(session_id.clone()),
        HelloAckPayload {
            heartbeat_interval_ms: 2000,
            heartbeat_timeout_ms: 6000,
            trading_enabled: true,
            transfer_limits,
            // The EA serves no history: the history capabilities are negotiated on
            // the history connection, and these fields are acked false.
            tick_price_counts: false,
            partial_close: hello_payload.partial_close,
            other_symbol_series: false,
            tick_footprint_counts: false,
            tick_stream: hello_payload.tick_stream,
            chart_feeds: hello_payload.chart_feeds,
            watch_quotes: hello_payload.watch_quotes,
        },
    )
    .await
    .is_err()
    {
        disconnect(events, state, adapter, &session_id);
        return None;
    }
    let session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    if !state.is_current_session(&session_id) {
        return None;
    }
    if queue_reconciliation(
        events,
        state,
        adapter,
        &session_id,
        &hello_payload.account_login,
        &hello_payload.broker_server,
    )
    .is_err()
    {
        drop(session_work);
        protocol_error_session(
            events,
            state,
            adapter,
            &session_id,
            "invalid reconciliation request",
        );
        return None;
    }
    drop(session_work);
    // A history reader that connected first waits for this session.
    state.wake_outbound();
    Some(session_id)
}
