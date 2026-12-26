//! The history reader's own connection on the bridge port: how it attaches to
//! the live EA session, how it is refused, that it is the only program serving
//! history, and that it never disturbs that session or the status describing it.
use super::*;
use crate::bridge::chart_tick_bars::CHART_TICK_BARS_LIVE_KEY;
use crate::bridge::indicator_ticks::{queue_indicator_ticks, IndicatorTicksRequest};
use trading_core::protocol::HistoryHelloAckPayload;

/// The whole-minute anchor of the test's older-history page: one candle older
/// than it answers a one-bar page completely.
const PAGE_ANCHOR_MS: i64 = 1_760_000_040_000;
const PAGE_CANDLE_MS: i64 = PAGE_ANCHOR_MS - 60_000;

/// The tick window of the test's tick read, with one tick in the middle.
const TICK_FROM_MS: i64 = 1_000;
const TICK_TO_MS: i64 = 2_000;
const TICK_TIME_MS: i64 = 1_500;

/// The end of the second read's tick window, past the first read's, so the two
/// reads write different pages and never share one frame.
const SECOND_TICK_TO_MS: i64 = 3_000;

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

/// A one-tick indicator request under the key `key`, over the window the tick
/// tests answer.
fn tick_read_request(key: &str) -> IndicatorTicksRequest {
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

/// A broken history connection gives up its binding — `reason` names what broke
/// it — and the EA session keeps its session id meanwhile.
async fn assert_history_binding_released(attached: &mut Attached, reason: &str) {
    assert_live_session(attached, &attached.handshake.session);
    assert!(
        wait_until(FRAME_DEADLINE, || {
            !attached
                .harness
                .state
                .status
                .lock()
                .unwrap()
                .history_reader_connected
        })
        .await,
        "{reason}"
    );
}

#[tokio::test]
async fn history_reader_attaches_to_the_live_ea_session() {
    let attached = attach_history_reader_with(ServiceOffer::all()).await;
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
    assert!(status.history_reader_connected);
    assert_eq!(
        serde_json::to_value(status).unwrap()["historyReaderConnected"],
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

/// A bridge without an EA session that holds a history reader waiting for one.
async fn start_bridge_holding_a_reader() -> (BridgeHarness, BridgeClient) {
    let harness = start_bridge_for_both_peers().await;
    let mut service = BridgeClient::connect(harness.addr).await.unwrap();
    service
        .send(history_hello(None, ServiceOffer::all()))
        .await
        .expect("send the history hello");
    // Only a held reader listens for the session while no EA is connected.
    let held = wait_until(HANG_GUARD, || {
        harness.state.outbound_signal.receiver_count() > 0
    })
    .await;
    assert!(held, "a reader that comes before the EA is held");
    (harness, service)
}

#[tokio::test]
async fn a_history_reader_that_connects_before_the_ea_attaches_to_its_session() {
    let _clock = ManualClock::start();
    let (harness, mut service) = start_bridge_holding_a_reader().await;

    let mut ea = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut ea, &harness).await;

    let ack = service
        .recv(FRAME_DEADLINE)
        .await
        .expect("history hello ack");
    assert_eq!(ack.message_type, MessageType::HistoryHelloAck);
    assert_eq!(ack.session_id.as_deref(), Some(handshake.session.as_str()));
    let _ = read_window_request(&mut service).await;
}

#[tokio::test]
async fn history_reader_without_a_live_ea_session_is_refused() {
    let clock = ManualClock::start();
    let (harness, mut service) = start_bridge_holding_a_reader().await;

    clock.advance(LIVE_SESSION_WAIT).await;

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
            .history_reader_connected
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
            Self::WrongVersion => hello.payload["history_reader_version"] = "0.999".into(),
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
            Self::AnotherAccount => "history reader does not match the live session",
            Self::WrongToken => "authentication failed",
            Self::WrongVersion => "App requires MT5 history reader version",
        }
    }
}

#[tokio::test]
async fn history_reader_refusals_leave_the_live_ea_session_untouched() {
    for case in [
        HistoryRefusal::AnotherAccount,
        HistoryRefusal::WrongToken,
        HistoryRefusal::WrongVersion,
    ] {
        let (harness, _ea, handshake) = start_ea_session().await;
        let mut hello = history_hello(None, ServiceOffer::all());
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
            assert!(message.contains(trading_core::protocol::history_reader_version()));
            assert!(message.contains("0.999"), "{message}");
        }
        // The EA session stays live and connected; only the outdated reader
        // reports itself on the status, as the update notice it needs.
        let status = harness.state.status.lock().unwrap().clone();
        assert_eq!(status.state, BridgeConnectionState::Connected, "{case:?}");
        assert!(!status.history_reader_connected, "{case:?}");
        if matches!(case, HistoryRefusal::WrongVersion) {
            assert!(status.component_outdated, "{case:?}");
            assert_eq!(status.message.as_deref(), Some(message), "{case:?}");
        } else {
            assert!(!status.component_outdated, "{case:?}");
            assert_eq!(status.message, None, "{case:?}");
        }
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
async fn a_bound_history_reader_clears_the_outdated_reader_refusal() {
    let (harness, _ea, handshake) = start_ea_session().await;
    let mut hello = history_hello(None, ServiceOffer::all());
    HistoryRefusal::WrongVersion.apply(&mut hello);
    let mut refused = BridgeClient::connect(harness.addr).await.unwrap();
    refused.send(hello).await.unwrap();
    let _ = refused.recv(FRAME_DEADLINE).await.expect("version refusal");
    let refused_status = harness.state.status.lock().unwrap().clone();
    assert!(refused_status.component_outdated);
    assert!(refused_status.message.is_some());

    let (_service, _ack) =
        bind_history_reader(&harness, &handshake.session, ServiceOffer::all()).await;
    let bound_status = harness.state.status.lock().unwrap().clone();
    assert!(bound_status.history_reader_connected);
    assert!(!bound_status.component_outdated);
    assert_eq!(bound_status.message, None);
}

#[tokio::test]
async fn a_reconnecting_outdated_history_reader_reports_itself_once() {
    let (harness, _ea, _handshake) = start_ea_session().await;
    for _ in 0..2 {
        let mut hello = history_hello(None, ServiceOffer::all());
        HistoryRefusal::WrongVersion.apply(&mut hello);
        let mut client = BridgeClient::connect(harness.addr).await.unwrap();
        client.send(hello).await.unwrap();
        let _ = client.recv(FRAME_DEADLINE).await.expect("version refusal");
    }
    let reports = harness
        .events
        .events()
        .into_iter()
        .filter(|(event, payload)| event == "bridge-status" && payload["componentOutdated"] == true)
        .count();
    assert_eq!(reports, 1, "the same refusal is reported once");
}

#[tokio::test]
async fn an_outdated_history_reader_beside_a_bound_one_changes_nothing() {
    let attached = attach_history_reader().await;
    let before = attached.harness.state.status.lock().unwrap().clone();
    let mut hello = history_hello(None, ServiceOffer::all());
    HistoryRefusal::WrongVersion.apply(&mut hello);
    let mut old = BridgeClient::connect(attached.harness.addr).await.unwrap();
    old.send(hello).await.unwrap();
    let refusal = old.recv(FRAME_DEADLINE).await.expect("version refusal");
    assert_eq!(refusal.payload["code"], "UNSUPPORTED_VERSION");
    let after = attached.harness.state.status.lock().unwrap().clone();
    assert_eq!(
        after, before,
        "an old reader beside a bound one publishes nothing"
    );
    assert!(after.history_reader_connected);
}

#[tokio::test]
async fn history_connection_answers_heartbeats_without_touching_the_ea_clock() {
    let mut attached = attach_history_reader().await;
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
    assert!(status.history_reader_connected);
}

#[tokio::test]
async fn the_ea_session_keeps_working_while_a_history_connection_is_open() {
    let mut attached = attach_history_reader().await;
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
    assert!(status.history_reader_connected);
}

#[tokio::test]
async fn the_ea_disconnect_closes_the_history_connection_and_clears_the_flag() {
    let mut attached = attach_history_reader().await;
    drop(attached.ea);
    assert!(
        wait_until(FRAME_DEADLINE, || {
            !attached
                .harness
                .state
                .status
                .lock()
                .unwrap()
                .history_reader_connected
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
    let mut attached = attach_history_reader().await;
    let mut replacement = BridgeClient::connect(attached.harness.addr).await.unwrap();
    replacement
        .send(history_hello(None, ServiceOffer::all()))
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
    // The window waiting for a reader goes out first on the replacement's socket.
    let _ = read_window_request(&mut replacement).await;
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
            .history_reader_connected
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
        let mut attached = attach_history_reader().await;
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
        assert_history_binding_released(
            &mut attached,
            "a service that broke the connection protocol gives up its binding",
        )
        .await;
    }
}

#[tokio::test]
async fn a_queued_older_page_is_written_on_the_history_socket_and_answered_there() {
    let mut attached = attach_history_reader().await;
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
async fn history_requests_wait_while_no_service_is_bound_and_go_out_once_one_binds() {
    let (harness, mut ea, handshake) = start_ea_session().await;
    *harness.state.pending_history_page.lock().unwrap() = Some(page_request());
    queue_indicator_ticks(&harness.state, tick_read_request("macd-m1-history"));
    harness.state.wake_outbound();

    assert!(
        ea.recv(QUIET_DEADLINE).await.is_none(),
        "without a history reader no page or tick request reaches the EA"
    );

    let (mut service, _ack) =
        bind_history_reader(&harness, &handshake.session, ServiceOffer::all()).await;
    // The window waiting for a reader goes out first on the newly bound socket.
    let _ = read_window_request(&mut service).await;

    let page = service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the queued page goes out once a service binds");
    assert_eq!(page.message_type, MessageType::HistoryRequest);
    assert!(
        page.id.starts_with("rust-history-page-"),
        "the page keeps its id family: {}",
        page.id
    );
    assert_eq!(page.payload["before_ms"], PAGE_ANCHOR_MS);

    let ticks = service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the queued tick request goes out once a service binds");
    assert_eq!(ticks.message_type, MessageType::TickHistoryRequest);
    assert_eq!(ticks.payload["from_ms"], TICK_FROM_MS);

    assert!(
        ea.recv(QUIET_DEADLINE).await.is_none(),
        "the EA's socket stays free of the history group"
    );
}

#[tokio::test]
async fn a_live_tick_request_is_written_on_the_history_socket_never_the_eas() {
    let mut attached = attach_history_reader().await;
    queue_indicator_ticks(&attached.harness.state, live_tick_request());

    let live = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the live tick request on the history socket");
    assert_eq!(live.message_type, MessageType::TickHistoryRequest);
    assert_eq!(live.payload["from_ms"], TICK_TO_MS);
    assert!(
        attached.ea.recv(QUIET_DEADLINE).await.is_none(),
        "the EA's socket carries no tick read, feed-following or not"
    );
}

#[tokio::test]
async fn the_history_connection_keeps_one_tick_request_in_flight() {
    let mut attached = attach_history_reader().await;
    queue_indicator_ticks(
        &attached.harness.state,
        tick_read_request("first-history-read"),
    );
    let mut second_read = tick_read_request("second-history-read");
    second_read.page.to_ms = SECOND_TICK_TO_MS;
    queue_indicator_ticks(&attached.harness.state, second_read);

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
async fn a_dropped_history_connection_hands_its_awaited_page_back_to_the_next_service() {
    let mut attached = attach_history_reader().await;
    *attached.harness.state.pending_history_page.lock().unwrap() = Some(page_request());
    attached.harness.state.wake_outbound();

    let sent = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the page on the history socket");
    assert!(sent.id.starts_with("rust-history-page-"));
    drop(attached.service);
    assert!(
        wait_until(FRAME_DEADLINE, || {
            attached
                .harness
                .state
                .pending_history_page
                .lock()
                .unwrap()
                .is_some()
        })
        .await,
        "the dropped connection hands the awaited page back to waiting"
    );
    assert!(
        attached.ea.recv(QUIET_DEADLINE).await.is_none(),
        "the handed-back page never falls back to the EA's socket"
    );

    let (mut next, _ack) = bind_history_reader(
        &attached.harness,
        &attached.handshake.session,
        ServiceOffer::all(),
    )
    .await;
    // The window waiting for a reader goes out first on the next service's socket.
    let _ = read_window_request(&mut next).await;
    let handed_back = next
        .recv(FRAME_DEADLINE)
        .await
        .expect("the handed-back page on the next service's socket");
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
    let mut attached = attach_history_reader().await;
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
    assert_history_binding_released(
        &mut attached,
        "a history connection closed by a bad answer gives up its binding",
    )
    .await;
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
async fn a_history_reader_below_the_live_session_limits_is_refused() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["transfer_limits"] = serde_json::json!({
        "max_frame_bytes": SERVICE_FRAME_BYTES,
        "max_ticks_per_page": SERVICE_TICKS_PER_PAGE,
    });
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;

    let mut service = BridgeClient::connect(harness.addr).await.unwrap();
    let mut service_hello = history_hello(None, ServiceOffer::all());
    service_hello.payload["transfer_limits"] = serde_json::json!({
        "max_frame_bytes": SERVICE_FRAME_BYTES,
        "max_ticks_per_page": SERVICE_TICKS_PER_PAGE - 1,
    });
    service
        .send(service_hello)
        .await
        .expect("send the history hello");
    let refusal = service.recv(FRAME_DEADLINE).await.expect("refusal frame");
    assert_eq!(refusal.message_type, MessageType::Error);
    assert!(refusal.session_id.is_none());
    assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
    assert_eq!(
        refusal.payload["message"],
        "history reader does not cover the live session"
    );
    assert!(service.recv(CLOSED_DEADLINE).await.is_none());

    let status = harness.state.status.lock().unwrap().clone();
    assert_eq!(status.state, BridgeConnectionState::Connected);
    assert!(!status.history_reader_connected);
    assert_eq!(
        harness.state.current_session.lock().unwrap().as_deref(),
        Some(handshake.session.as_str())
    );
}

/// The EA hello advertising every history capability the old EA could: the host
/// ignores all three now.
fn hello_claiming_history() -> Envelope {
    let mut hello = valid_hello(None);
    hello.payload["tick_price_counts"] = true.into();
    hello.payload["tick_footprint_counts"] = true.into();
    hello.payload["other_symbol_series"] = true.into();
    hello
}

#[tokio::test]
async fn the_ea_hello_history_capabilities_are_ignored_and_acked_false() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let (_session, ack) = handshake_ea(&mut ea, hello_claiming_history()).await;
    assert!(
        !ack.tick_price_counts && !ack.tick_footprint_counts && !ack.other_symbol_series,
        "the EA serves no history: its hello capabilities are acked false"
    );
    let status = harness.state.status.lock().unwrap().clone();
    assert!(
        !status.other_symbol_series,
        "the EA's other_symbol_series never reaches the bridge status"
    );
    assert!(!*harness.state.tick_price_counts.lock().unwrap());
    assert!(!*harness.state.tick_footprint_counts.lock().unwrap());
}

#[tokio::test]
async fn a_bound_history_reader_sets_the_history_capabilities_and_release_clears_them() {
    let (harness, _ea, handshake) = start_ea_session().await;
    let (service, frame) =
        bind_history_reader(&harness, &handshake.session, ServiceOffer::all()).await;
    let ack: HistoryHelloAckPayload =
        serde_json::from_value(frame.payload).expect("history hello ack payload");
    assert!(ack.tick_price_counts);
    assert!(ack.tick_footprint_counts);
    assert!(ack.other_symbol_series);

    let status = harness.state.status.lock().unwrap().clone();
    assert!(status.history_reader_connected);
    assert!(
        status.other_symbol_series,
        "the status flag follows the bound service"
    );
    assert!(*harness.state.tick_price_counts.lock().unwrap());
    assert!(*harness.state.tick_footprint_counts.lock().unwrap());

    drop(service);
    assert!(
        wait_until(FRAME_DEADLINE, || {
            let status = harness.state.status.lock().unwrap();
            !status.history_reader_connected && !status.other_symbol_series
        })
        .await,
        "releasing the link clears the history capabilities and status flags"
    );
    assert!(!*harness.state.tick_price_counts.lock().unwrap());
    assert!(!*harness.state.tick_footprint_counts.lock().unwrap());
}

#[tokio::test]
async fn history_capabilities_follow_what_the_service_offers() {
    let (harness, _ea, handshake) = start_ea_session().await;
    let offer = ServiceOffer {
        tick_price_counts: false,
        other_symbol_series: false,
        ..ServiceOffer::all()
    };
    let (_service, frame) = bind_history_reader(&harness, &handshake.session, offer).await;
    let ack: HistoryHelloAckPayload =
        serde_json::from_value(frame.payload).expect("history hello ack payload");
    assert!(!ack.tick_price_counts);
    assert!(ack.tick_footprint_counts);
    assert!(!ack.other_symbol_series);

    let status = harness.state.status.lock().unwrap().clone();
    assert!(status.history_reader_connected);
    assert!(!status.other_symbol_series);
    assert!(!*harness.state.tick_price_counts.lock().unwrap());
    assert!(*harness.state.tick_footprint_counts.lock().unwrap());
}

#[tokio::test]
async fn a_heartbeat_ack_keeps_the_history_connection_open() {
    let mut attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::HeartbeatAck,
            "history-ack",
            Some(&session),
            serde_json::json!({ "sequence": 1 }),
        ))
        .await
        .unwrap();
    attached
        .service
        .send(heartbeat_frame("after-the-ack", Some(&session), 8))
        .await
        .unwrap();
    let answer = attached.service.recv(FRAME_DEADLINE).await;
    let answer = answer.expect("the connection still answers");
    assert_eq!(answer.message_type, MessageType::HeartbeatAck);
    assert_eq!(answer.payload["sequence"], 8);
}

#[tokio::test]
async fn an_outdated_history_reader_replaces_an_earlier_outdated_report() {
    let (harness, _ea, _handshake) = start_ea_session().await;
    {
        let mut status = harness.state.status.lock().unwrap();
        status.component_outdated = true;
        status.message = Some("an earlier report".into());
    }
    let mut hello = history_hello(None, ServiceOffer::all());
    HistoryRefusal::WrongVersion.apply(&mut hello);
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    client.send(hello).await.unwrap();
    let _ = client.recv(FRAME_DEADLINE).await.expect("version refusal");
    let status = harness.state.status.lock().unwrap().clone();
    assert!(status.component_outdated);
    assert_ne!(status.message.as_deref(), Some("an earlier report"));
}

#[tokio::test]
async fn a_malformed_footprint_answer_is_refused_as_a_footprint_answer() {
    let mut attached = attach_history_reader().await;
    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::TickFootprintHistorySnapshot,
            "malformed-footprint",
            Some(&attached.handshake.session),
            serde_json::json!({}),
        ))
        .await
        .unwrap();
    let refusal = attached.service.recv(FRAME_DEADLINE).await;
    let refusal = refusal.expect("the refusal frame");
    assert_eq!(refusal.payload["code"], "INVALID_MESSAGE");
    assert_ne!(
        refusal.payload["message"], "unsupported history message",
        "the history connection carries footprint answers"
    );
}
