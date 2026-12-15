//! The history service's own connection on the bridge port: how it attaches to
//! the live EA session, how it is refused, and that it never disturbs that
//! session or the status describing it.
use super::*;
use crate::bridge::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY;
use crate::bridge::indicator_ticks::{queue_indicator_ticks, ticks_slots, IndicatorTicksRequest};
use crate::bridge::{KeyedRoute, ProfileSettings, TickProfileRequest};
use trading_core::protocol::{HistoryHelloAckPayload, TickHistoryRequest};

/// Deadline for one frame a test expects, and for one binding to be reported.
const FRAME_DEADLINE: Duration = Duration::from_secs(2);

/// How long a closed connection may take to say so.
const CLOSED_DEADLINE: Duration = Duration::from_secs(1);

/// How long a socket that must stay silent is watched. The server task runs on
/// the test's own runtime and has already flushed by the time the other socket
/// answered, so a frame meant for the silent socket would already be queued.
const QUIET_DEADLINE: Duration = Duration::from_millis(200);

/// The frame limits the history service offers in these tests: inside both
/// defaults, so the negotiated limits are the service's own offering.
const SERVICE_FRAME_BYTES: u32 = 4 * 1024 * 1024;
const SERVICE_TICKS_PER_PAGE: u32 = 100_000;

/// The whole-minute anchor of the test's older-history page: one candle older
/// than it answers a one-bar page completely.
const PAGE_ANCHOR_MS: i64 = 1_760_000_040_000;
const PAGE_CANDLE_MS: i64 = PAGE_ANCHOR_MS - 60_000;

/// The tick window of the test's history-lane read, with one tick in the middle.
const TICK_FROM_MS: i64 = 1_000;
const TICK_TO_MS: i64 = 2_000;
const TICK_TIME_MS: i64 = 1_500;

/// An older-history page for `EURUSD` M1 asking for the one bar before the
/// anchor, so a one-candle answer is a full page.
fn page_request() -> HistoryRequest {
    HistoryRequest {
        symbol: "EURUSD".to_owned(),
        timeframe: "M1".to_owned(),
        bars: 1,
        before_ms: Some(PAGE_ANCHOR_MS),
    }
}

/// The `history_snapshot` frame that answers the page `request`: one M1 candle
/// strictly older than the page's anchor.
fn page_answer(request: &Envelope, session: &str) -> Envelope {
    BridgeClient::envelope(
        MessageType::HistorySnapshot,
        &request.id,
        Some(session),
        serde_json::json!({
            "request_id": request.id,
            "symbol": request.payload["symbol"],
            "timeframe": request.payload["timeframe"],
            "complete": true,
            "before_ms": PAGE_ANCHOR_MS,
            "candles": [{
                "time_ms": PAGE_CANDLE_MS,
                "open": "1.10000",
                "high": "1.10010",
                "low": "1.09990",
                "close": "1.10005",
                "tick_volume": 12,
                "spread": 10,
                "real_volume": 0,
            }],
        }),
    )
}

/// A one-tick indicator request under the history lane's key `key`, over the
/// window the history-lane tests answer.
fn history_tick_request(key: &str) -> IndicatorTicksRequest {
    IndicatorTicksRequest::build(
        key.to_owned(),
        "EURUSD".to_owned(),
        TICK_FROM_MS,
        TICK_TO_MS,
        1,
        1_000,
    )
    .expect("a one-tick request the wire accepts")
}

/// The live feed's tick request: the next window on, so the socket a frame
/// lands on names the request it carries.
fn live_tick_request() -> IndicatorTicksRequest {
    IndicatorTicksRequest::build(
        CHART_TICK_BARS_LIVE_KEY.to_owned(),
        "EURUSD".to_owned(),
        TICK_TO_MS,
        TICK_TO_MS + 1_000,
        1,
        1_000,
    )
    .expect("a one-tick live request the wire accepts")
}

/// The `tick_history_snapshot` frame that answers the one-tick request `request`.
fn tick_answer(request: &Envelope, session: &str) -> Envelope {
    BridgeClient::envelope(
        MessageType::TickHistorySnapshot,
        &request.id,
        Some(session),
        serde_json::json!({
            "request_id": request.id,
            "symbol": request.payload["symbol"],
            "from_ms": request.payload["from_ms"],
            "to_ms": request.payload["to_ms"],
            "tick_size": "0.00001",
            "complete": true,
            "ticks": [{
                "time_ms": TICK_TIME_MS,
                "bid": "1.10000",
                "ask": "1.10010",
                "last": "1.10005",
                "volume": 1,
                "volume_real": "1",
                "flags": 0,
            }],
        }),
    )
}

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
    let (service, frame) = bind_history_service(&harness, &handshake.session).await;
    let ack = serde_json::from_value(frame.payload).expect("history hello ack payload");
    Attached {
        harness,
        ea,
        service,
        handshake,
        ack,
    }
}

/// Binds one history service connection to the live EA session of `harness`,
/// returning the bound socket and the ack frame that named that session.
async fn bind_history_service(harness: &BridgeHarness, session: &str) -> (BridgeClient, Envelope) {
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
        Some(session),
        "the ack names the live EA session, which the service never owns"
    );
    (service, frame)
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
                MessageType::QuoteUpdate,
                "not-a-history-message",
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

#[tokio::test]
async fn a_queued_older_page_is_written_on_the_history_socket_and_answered_there() {
    let mut attached = attach_history_service().await;
    *attached.harness.state.pending_history_page.lock().unwrap() = Some(page_request());
    attached.harness.state.wake_outbound();

    let page = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the page request on the history socket");
    assert_eq!(page.message_type, MessageType::HistoryRequest);
    assert!(
        page.id.starts_with("rust-history-page-"),
        "the page keeps its id family: {}",
        page.id
    );
    assert_eq!(page.payload["before_ms"], PAGE_ANCHOR_MS);
    assert!(
        attached.ea.recv(QUIET_DEADLINE).await.is_none(),
        "a bound page never travels on the EA's socket"
    );

    let answer = page_answer(&page, &attached.handshake.session);
    attached
        .service
        .send(answer)
        .await
        .expect("send the page answer");
    assert!(
        wait_until(FRAME_DEADLINE, || {
            attached.harness.events.has_event("history-page")
        })
        .await,
        "an answer from the history socket publishes the page"
    );
    let pages: Vec<_> = attached
        .harness
        .events
        .events()
        .into_iter()
        .filter(|(event, _)| event == "history-page")
        .collect();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].1["symbol"], "EURUSD");
    assert_eq!(pages[0].1["beforeMs"], PAGE_ANCHOR_MS);
    assert_eq!(pages[0].1["complete"], true);
    assert_eq!(pages[0].1["candles"][0]["time_ms"], PAGE_CANDLE_MS);
}

#[tokio::test]
async fn a_bound_session_splits_the_live_and_history_tick_requests_across_the_two_sockets() {
    let mut attached = attach_history_service().await;
    queue_indicator_ticks(
        &attached.harness.state,
        history_tick_request("macd-m1-history"),
    );
    queue_indicator_ticks(&attached.harness.state, live_tick_request());

    let on_history = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the history lane's tick request");
    let on_ea = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the live tick request on the EA's socket");
    assert_eq!(on_history.message_type, MessageType::TickHistoryRequest);
    assert_eq!(on_ea.message_type, MessageType::TickHistoryRequest);
    assert_eq!(
        on_history.payload["from_ms"], TICK_FROM_MS,
        "the non-live request belongs to the history lane"
    );
    assert_eq!(
        on_ea.payload["from_ms"], TICK_TO_MS,
        "the live request stays on the EA's socket"
    );
    let (history_awaited, live_awaited) = {
        let slots = ticks_slots(&attached.harness.state);
        (
            slots.is_awaited_where(|request| !request.follows_feed()),
            slots.is_awaited_where(|request| request.follows_feed()),
        )
    };
    assert!(
        history_awaited,
        "the history lane's request awaits its answer on the history socket"
    );
    assert!(
        live_awaited,
        "the live request awaits its answer on the EA's socket at the same time"
    );
}

#[tokio::test]
async fn the_history_lane_keeps_one_tick_request_in_flight() {
    let mut attached = attach_history_service().await;
    queue_indicator_ticks(
        &attached.harness.state,
        history_tick_request("first-history-read"),
    );
    queue_indicator_ticks(
        &attached.harness.state,
        history_tick_request("second-history-read"),
    );

    let first = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the first history tick request");
    assert_eq!(first.message_type, MessageType::TickHistoryRequest);
    assert!(
        attached.service.recv(QUIET_DEADLINE).await.is_none(),
        "the second request waits while the first is unanswered"
    );

    let answer = tick_answer(&first, &attached.handshake.session);
    attached
        .service
        .send(answer)
        .await
        .expect("answer the first request");
    let second = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the second request follows the first answer");
    assert_eq!(second.message_type, MessageType::TickHistoryRequest);
    assert_ne!(
        second.id, first.id,
        "the second request goes out under its own id"
    );
}

#[tokio::test]
async fn a_tick_read_the_ea_still_serves_holds_the_feed_lane_back_until_the_ea_answers_it() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake(&mut ea, &harness).await;
    // No history connection is bound yet, so the EA writes the non-feed read
    // itself under the single lane.
    queue_indicator_ticks(&harness.state, history_tick_request("macd-m1-history"));
    let awaited = ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the non-feed tick read on the EA's socket");
    assert_eq!(awaited.message_type, MessageType::TickHistoryRequest);
    assert_eq!(awaited.payload["from_ms"], TICK_FROM_MS);

    let (_service, _ack) = bind_history_service(&harness, &handshake.session).await;
    queue_indicator_ticks(&harness.state, live_tick_request());
    assert!(
        ea.recv(QUIET_DEADLINE).await.is_none(),
        "a second tick read would make the EA cancel the one it is still serving"
    );

    ea.send(tick_answer(&awaited, &handshake.session))
        .await
        .expect("answer the read the EA was serving");
    harness.state.wake_outbound();
    let live = ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the live tick request once the EA answered the first read");
    assert_eq!(live.message_type, MessageType::TickHistoryRequest);
    assert_eq!(
        live.payload["from_ms"], TICK_TO_MS,
        "the live request follows the answer the EA was serving"
    );
}

#[tokio::test]
async fn a_tick_profile_page_the_ea_still_serves_holds_the_feed_lane_back_until_it_is_answered() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake(&mut ea, &harness).await;
    // The tick profile's page, as the EA wrote it under the single lane before
    // any history connection bound: awaited under an id of the EA's own.
    *harness.state.expected_tick_profile.lock().unwrap() = Some((
        1,
        "rust-ticks-awaited-by-the-ea".to_owned(),
        TickProfileRequest {
            wire: TickHistoryRequest {
                symbol: "EURUSD".to_owned(),
                from_ms: TICK_FROM_MS,
                to_ms: TICK_TO_MS,
                max_ticks: 1_000,
            },
            settings: ProfileSettings::default(),
        },
    ));

    let (_service, _ack) = bind_history_service(&harness, &handshake.session).await;
    queue_indicator_ticks(&harness.state, live_tick_request());
    assert!(
        ea.recv(QUIET_DEADLINE).await.is_none(),
        "a live request would make the EA cancel the tick profile page it is still serving"
    );

    // The page's answer frees the one tick history slot the EA serves at a time.
    *harness.state.expected_tick_profile.lock().unwrap() = None;
    harness.state.wake_outbound();
    let live = ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the live tick request once the tick profile page was answered");
    assert_eq!(live.message_type, MessageType::TickHistoryRequest);
    assert_eq!(
        live.payload["from_ms"], TICK_TO_MS,
        "the live request follows the page the EA was serving"
    );
}

#[tokio::test]
async fn without_a_history_service_the_older_page_stays_on_the_ea_socket() {
    let harness = default_harness().await;
    let mut ea = BridgeClient::connect(harness.addr).await.unwrap();
    let _handshake = complete_handshake(&mut ea, &harness).await;
    *harness.state.pending_history_page.lock().unwrap() = Some(page_request());
    harness.state.wake_outbound();

    let page = ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the page on the EA's socket");
    assert_eq!(page.message_type, MessageType::HistoryRequest);
    assert!(
        page.id.starts_with("rust-history-page-"),
        "the page keeps its id family: {}",
        page.id
    );
    assert_eq!(page.payload["before_ms"], PAGE_ANCHOR_MS);
}

#[tokio::test]
async fn a_dropped_history_connection_hands_its_awaited_page_back_to_the_ea() {
    let mut attached = attach_history_service().await;
    *attached.harness.state.pending_history_page.lock().unwrap() = Some(page_request());
    attached.harness.state.wake_outbound();

    let sent = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the page on the history socket");
    assert!(sent.id.starts_with("rust-history-page-"));
    drop(attached.service);

    let handed_back = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the handed-back page on the EA's socket");
    assert_eq!(handed_back.message_type, MessageType::HistoryRequest);
    assert!(
        handed_back.id.starts_with("rust-history-page-"),
        "the handed-back page keeps its id family: {}",
        handed_back.id
    );
    assert_ne!(
        handed_back.id, sent.id,
        "the handed-back page goes out under a fresh id"
    );
    assert_eq!(handed_back.payload["before_ms"], PAGE_ANCHOR_MS);
    assert_eq!(handed_back.payload["bars"], 1);
}

#[tokio::test]
async fn a_malformed_answer_on_the_history_socket_closes_only_that_connection() {
    let mut attached = attach_history_service().await;
    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "malformed-answer",
            Some(&attached.handshake.session),
            serde_json::json!({}),
        ))
        .await
        .unwrap();
    let refusal = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the refusal frame");
    assert_eq!(refusal.message_type, MessageType::Error);
    assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
    assert_eq!(refusal.payload["message"], "invalid history snapshot");
    assert_eq!(
        refusal.session_id.as_deref(),
        Some(attached.handshake.session.as_str()),
        "the refusal names the bound session"
    );
    assert!(
        attached.service.recv(CLOSED_DEADLINE).await.is_none(),
        "the history connection closes after a malformed answer"
    );

    // The EA session, its status and its own traffic are untouched.
    let status = attached.harness.state.status.lock().unwrap().clone();
    assert_eq!(status.state, BridgeConnectionState::Connected);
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
        "a history connection closed by a bad answer gives up its binding"
    );
    assert!(
        !attached
            .harness
            .events
            .events()
            .iter()
            .any(|(event, payload)| {
                event == "bridge-status" && payload["state"] == "protocol_error"
            }),
        "a malformed history answer is never a protocol error of the EA session"
    );
    attached
        .ea
        .send(heartbeat_frame(
            "ea-after-history-close",
            Some(&attached.handshake.session),
            13,
        ))
        .await
        .unwrap();
    let ack = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("the EA heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(ack.payload["sequence"], 13);
}

#[tokio::test]
async fn a_history_service_that_does_not_cover_the_live_session_is_refused() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["other_symbol_series"] = true.into();
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;

    let mut service = BridgeClient::connect(harness.addr).await.unwrap();
    let mut history_hello = valid_history_hello(None);
    history_hello.payload["other_symbol_series"] = false.into();
    service
        .send(history_hello)
        .await
        .expect("send the history hello");
    let refusal = service.recv(FRAME_DEADLINE).await.expect("refusal frame");
    assert_eq!(refusal.message_type, MessageType::Error);
    assert!(refusal.session_id.is_none());
    assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
    assert_eq!(
        refusal.payload["message"],
        "history service does not cover the live session"
    );
    assert!(service.recv(CLOSED_DEADLINE).await.is_none());

    let status = harness.state.status.lock().unwrap().clone();
    assert_eq!(status.state, BridgeConnectionState::Connected);
    assert!(!status.history_service_connected);
    assert_eq!(
        harness.state.current_session.lock().unwrap().as_deref(),
        Some(handshake.session.as_str())
    );
}
