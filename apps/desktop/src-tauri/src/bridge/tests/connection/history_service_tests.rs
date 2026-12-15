//! The history service's own connection on the bridge port: how it attaches to
//! the live EA session, how it is refused, and that it never disturbs that
//! session or the status describing it.
use super::*;
use trading_core::protocol::HistoryHelloAckPayload;

/// Deadline for one frame a test expects, and for one binding to be reported.
const FRAME_DEADLINE: Duration = Duration::from_secs(2);

/// How long a closed connection may take to say so.
const CLOSED_DEADLINE: Duration = Duration::from_secs(1);

/// The frame limits the history service offers in these tests: inside both
/// defaults, so the negotiated limits are the service's own offering.
const SERVICE_FRAME_BYTES: u32 = 4 * 1024 * 1024;
const SERVICE_TICKS_PER_PAGE: u32 = 100_000;

/// A bridge that keeps accepting connections for the whole test: the EA and its
/// history service are two connections to the same bridge port.
async fn start_bridge_for_both_peers() -> BridgeHarness {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback listener");
    let addr = listener.local_addr().expect("listener address");
    let events = RecordingEvents::new();
    let state = BridgeState::default();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let endpoint = test_endpoint(addr);
    let harness = BridgeHarness {
        addr,
        events: events.clone(),
        state: state.clone(),
        adapter: adapter.clone(),
    };
    let events_dyn: Arc<dyn BridgeEvents> = events;
    tokio::spawn(async move {
        let mut connection = 0u64;
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            connection = connection.wrapping_add(1);
            tokio::spawn(handle_connection(
                stream,
                Arc::clone(&events_dyn),
                state.clone(),
                adapter.clone(),
                Arc::clone(&endpoint),
                connection,
            ));
        }
    });
    harness
}

/// A `history_hello` the live EA session accepts: the terminal, account and
/// broker `valid_hello` handshakes, the shared test token and the history
/// service version this build requires.
fn valid_history_hello(session: Option<&str>) -> Envelope {
    BridgeClient::envelope(
        MessageType::HistoryHello,
        "history-hello",
        session,
        serde_json::json!({
            "token": TEST_TOKEN,
            "terminal_id": "terminal-1",
            "terminal_build": 20250101,
            "account_login": "001234",
            "broker_server": "Broker-Demo",
            "history_service_version": trading_core::protocol::history_service_version(),
            "transfer_limits": {
                "max_frame_bytes": SERVICE_FRAME_BYTES,
                "max_ticks_per_page": SERVICE_TICKS_PER_PAGE,
            },
            "tick_price_counts": true,
            "tick_footprint_counts": true,
            "other_symbol_series": true,
        }),
    )
}

/// A `heartbeat` of `sequence` on the connection that serves the session named.
fn heartbeat_frame(id: &str, session: Option<&str>, sequence: u64) -> Envelope {
    BridgeClient::envelope(
        MessageType::Heartbeat,
        id,
        session,
        serde_json::json!({
            "sequence": sequence,
            "terminal_connected": true,
            "account_connected": true,
            "broker_server": "Broker-Demo",
        }),
    )
}

/// A bridge with a live EA session and one history service connection bound to
/// it, together with the ack the host answered that binding with.
struct Attached {
    harness: BridgeHarness,
    ea: BridgeClient,
    service: BridgeClient,
    handshake: Handshake,
    ack: HistoryHelloAckPayload,
}

/// Completes an EA handshake and attaches one history service to the session it
/// established, asserting nothing about the ack beyond its being one.
async fn attach_history_service() -> Attached {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake(&mut ea, &harness).await;
    let mut service = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the history service");
    service
        .send(valid_history_hello(None))
        .await
        .expect("send the history hello");
    let frame = service
        .recv(FRAME_DEADLINE)
        .await
        .expect("history hello ack");
    assert_eq!(frame.message_type, MessageType::HistoryHelloAck);
    assert_eq!(
        frame.session_id.as_deref(),
        Some(handshake.session.as_str()),
        "the ack names the live EA session, which the service never owns"
    );
    let ack = serde_json::from_value(frame.payload).expect("history hello ack payload");
    Attached {
        harness,
        ea,
        service,
        handshake,
        ack,
    }
}

#[tokio::test]
async fn history_service_attaches_to_the_live_ea_session() {
    let attached = attach_history_service().await;
    assert_eq!(attached.ack.heartbeat_interval_ms, 2000);
    assert_eq!(attached.ack.heartbeat_timeout_ms, 6000);
    assert_eq!(
        attached.ack.transfer_limits.max_frame_bytes,
        SERVICE_FRAME_BYTES
    );
    assert_eq!(
        attached.ack.transfer_limits.max_ticks_per_page,
        SERVICE_TICKS_PER_PAGE
    );
    assert!(attached.ack.tick_price_counts);
    assert!(attached.ack.tick_footprint_counts);
    assert!(attached.ack.other_symbol_series);
    let status = attached.harness.state.status.lock().unwrap().clone();
    assert!(status.history_service_connected);
    assert_eq!(
        serde_json::to_value(status).unwrap()["historyServiceConnected"],
        true
    );
    assert_eq!(
        attached
            .harness
            .state
            .current_session
            .lock()
            .unwrap()
            .as_deref(),
        Some(attached.handshake.session.as_str()),
        "the service attaches to the EA session, it does not replace it"
    );
}

#[tokio::test]
async fn history_service_without_a_live_ea_session_is_refused() {
    let harness = start_bridge_for_both_peers().await;
    let mut service = BridgeClient::connect(harness.addr).await.unwrap();
    service
        .send(valid_history_hello(None))
        .await
        .expect("send the history hello");
    let refusal = service.recv(FRAME_DEADLINE).await.expect("refusal frame");
    assert_eq!(refusal.message_type, MessageType::Error);
    assert_eq!(refusal.id, "rust-error");
    assert!(refusal.session_id.is_none());
    assert_eq!(refusal.payload["code"], "HANDSHAKE_REQUIRED");
    assert_eq!(refusal.payload["message"], "no live bridge session");
    assert!(service.recv(CLOSED_DEADLINE).await.is_none());
    assert!(
        !harness.events.has_event("bridge-status"),
        "a refused service reports nothing about the bridge status"
    );
    assert!(
        !harness
            .state
            .status
            .lock()
            .unwrap()
            .history_service_connected
    );
}

/// The history hellos the host refuses while an EA session is live: each one
/// differs from that session in a single field, so the refusal names it.
#[derive(Debug, Clone, Copy)]
enum HistoryRefusal {
    AnotherAccount,
    WrongToken,
    WrongVersion,
}

impl HistoryRefusal {
    fn apply(self, hello: &mut Envelope) {
        match self {
            Self::AnotherAccount => hello.payload["account_login"] = "009999".into(),
            Self::WrongToken => hello.payload["token"] = "another-token".into(),
            Self::WrongVersion => hello.payload["history_service_version"] = "0.999".into(),
        }
    }

    fn code(self) -> &'static str {
        match self {
            Self::AnotherAccount | Self::WrongToken => "AUTH_FAILED",
            Self::WrongVersion => "UNSUPPORTED_VERSION",
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::AnotherAccount => "history service does not match the live session",
            Self::WrongToken => "authentication failed",
            Self::WrongVersion => "App requires MT5 history service version",
        }
    }
}

#[tokio::test]
async fn history_service_refusals_leave_the_live_ea_session_untouched() {
    for case in [
        HistoryRefusal::AnotherAccount,
        HistoryRefusal::WrongToken,
        HistoryRefusal::WrongVersion,
    ] {
        let harness = start_bridge_for_both_peers().await;
        let mut ea = BridgeClient::connect(harness.addr).await.unwrap();
        let handshake = complete_handshake(&mut ea, &harness).await;
        let mut hello = valid_history_hello(None);
        case.apply(&mut hello);
        let mut service = BridgeClient::connect(harness.addr).await.unwrap();
        service.send(hello).await.unwrap();
        let refusal = service.recv(FRAME_DEADLINE).await.expect("refusal frame");
        assert_eq!(refusal.message_type, MessageType::Error, "{case:?}");
        assert!(refusal.session_id.is_none(), "{case:?}");
        assert_eq!(refusal.payload["code"], case.code(), "{case:?}");
        let message = refusal.payload["message"]
            .as_str()
            .expect("refusal message");
        assert!(message.contains(case.message()), "{case:?}: {message}");
        if matches!(case, HistoryRefusal::WrongVersion) {
            assert!(message.contains(trading_core::protocol::history_service_version()));
            assert!(message.contains("0.999"), "{message}");
        }
        // Neither the session nor the status the EA published moved.
        let status = harness.state.status.lock().unwrap().clone();
        assert_eq!(status.state, BridgeConnectionState::Connected, "{case:?}");
        assert_eq!(status.message, None, "{case:?}");
        assert!(!status.history_service_connected, "{case:?}");
        assert_eq!(
            harness.state.current_session.lock().unwrap().as_deref(),
            Some(handshake.session.as_str()),
            "{case:?}"
        );
        let protocol_errors = harness
            .events
            .events()
            .into_iter()
            .filter(|(event, payload)| {
                event == "bridge-status" && payload["state"] == "protocol_error"
            })
            .count();
        assert_eq!(
            protocol_errors, 0,
            "{case:?}: a refused history connection never reports a protocol error"
        );
    }
}

#[tokio::test]
async fn history_connection_answers_heartbeats_without_touching_the_ea_clock() {
    let mut attached = attach_history_service().await;
    attached
        .service
        .send(heartbeat_frame(
            "history-heartbeat",
            Some(&attached.handshake.session),
            7,
        ))
        .await
        .unwrap();
    let ack = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(ack.payload["sequence"], 7);
    assert_eq!(
        ack.session_id.as_deref(),
        Some(attached.handshake.session.as_str())
    );
    // The service's beat is not the EA's: the EA's liveness clock and the status
    // that carries it are exactly as the EA left them.
    let status = attached.harness.state.status.lock().unwrap().clone();
    assert!(status.last_heartbeat.is_none());
    assert!(status.history_service_connected);
}

#[tokio::test]
async fn the_ea_session_keeps_working_while_a_history_connection_is_open() {
    let mut attached = attach_history_service().await;
    attached
        .ea
        .send(heartbeat_frame(
            "ea-heartbeat",
            Some(&attached.handshake.session),
            11,
        ))
        .await
        .unwrap();
    let ack = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("EA heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(ack.payload["sequence"], 11);
    let status = attached.harness.state.status.lock().unwrap().clone();
    assert_eq!(status.state, BridgeConnectionState::Connected);
    assert!(
        status.last_heartbeat.is_some(),
        "the EA's own heartbeat still reaches the status"
    );
    assert!(status.history_service_connected);
}

#[tokio::test]
async fn the_ea_disconnect_closes_the_history_connection_and_clears_the_flag() {
    let mut attached = attach_history_service().await;
    drop(attached.ea);
    assert!(
        wait_until(FRAME_DEADLINE, || {
            !attached
                .harness
                .state
                .status
                .lock()
                .unwrap()
                .history_service_connected
        })
        .await,
        "the history binding must not outlive the EA session"
    );
    assert!(attached
        .harness
        .state
        .history_link
        .lock()
        .unwrap()
        .is_none());
    assert!(attached
        .harness
        .state
        .current_session
        .lock()
        .unwrap()
        .is_none());
    // The host closes the service's socket with the session: a heartbeat sent on
    // it now is answered by nobody.
    let _ = attached
        .service
        .send(heartbeat_frame(
            "after-session-end",
            Some(&attached.handshake.session),
            8,
        ))
        .await;
    assert!(attached.service.recv(CLOSED_DEADLINE).await.is_none());
}

#[tokio::test]
async fn a_newer_history_connection_replaces_the_older_one() {
    let mut attached = attach_history_service().await;
    let mut replacement = BridgeClient::connect(attached.harness.addr).await.unwrap();
    replacement
        .send(valid_history_hello(None))
        .await
        .expect("send the second history hello");
    let ack = replacement
        .recv(FRAME_DEADLINE)
        .await
        .expect("second history hello ack");
    assert_eq!(ack.message_type, MessageType::HistoryHelloAck);
    assert_eq!(
        ack.session_id.as_deref(),
        Some(attached.handshake.session.as_str())
    );
    // The replaced connection is closed: the beat it sends is answered by nobody.
    let _ = attached
        .service
        .send(heartbeat_frame(
            "replaced-heartbeat",
            Some(&attached.handshake.session),
            9,
        ))
        .await;
    assert!(attached.service.recv(CLOSED_DEADLINE).await.is_none());
    // The binding, and the flag describing it, belong to the newer connection.
    assert!(
        attached
            .harness
            .state
            .status
            .lock()
            .unwrap()
            .history_service_connected
    );
    replacement
        .send(heartbeat_frame(
            "replacement-heartbeat",
            Some(&attached.handshake.session),
            10,
        ))
        .await
        .unwrap();
    let ack = replacement
        .recv(FRAME_DEADLINE)
        .await
        .expect("replacement heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(ack.payload["sequence"], 10);
}

#[tokio::test]
async fn a_history_frame_the_bound_connection_does_not_carry_closes_it() {
    for foreign_session in [true, false] {
        let mut attached = attach_history_service().await;
        let offending = if foreign_session {
            heartbeat_frame("foreign-session-heartbeat", Some("session-other"), 12)
        } else {
            BridgeClient::envelope(
                MessageType::HistorySnapshot,
                "not-a-heartbeat",
                Some(&attached.handshake.session),
                serde_json::json!({}),
            )
        };
        attached.service.send(offending).await.unwrap();
        let refusal = attached
            .service
            .recv(FRAME_DEADLINE)
            .await
            .expect("refusal");
        assert_eq!(refusal.message_type, MessageType::Error);
        assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
        assert_eq!(refusal.payload["message"], "unsupported history message");
        // The EA session survives the refusal; only the service loses its link.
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
        assert!(
            wait_until(FRAME_DEADLINE, || {
                !attached
                    .harness
                    .state
                    .status
                    .lock()
                    .unwrap()
                    .history_service_connected
            })
            .await,
            "a service that broke the connection protocol gives up its binding"
        );
    }
}
