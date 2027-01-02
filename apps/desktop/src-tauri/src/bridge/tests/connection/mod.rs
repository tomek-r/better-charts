//! Integration tests for the bridge connection layer.
//!
//! `handle_connection` is exercised end to end over a real loopback TCP pair:
//! the test plays the EA side, the spawned task plays the Rust server side
//! (minus the Tauri app, replaced by `RecordingEvents`). This covers the
//! handshake, session bookkeeping, stale/invalid snapshot handling, the
//! reconciliation gate, the execution command flow and the outbound flush
//! order — areas that previously had zero test coverage.
use super::*;
use crate::bridge::connection::handle_connection;
use crate::bridge::endpoint::BridgeEndpoint;
use crate::execution_journal::JournalError;
use trading_core::execution::{
    ExecutionIntent, ExecutionOperation, OrderKind as ExecOrderKind, OrderSide as ExecOrderSide,
    PlaceOrder,
};
use trading_core::protocol::{
    ChartFeedRequest, HistoryHelloAckPayload, OrderKind, OrderSide, TransferLimits,
};

mod account_switch_tests;
mod chart_answers_tests;
mod chart_profile_tests;
mod chart_series_tests;
mod chart_shared_reads_tests;
mod chart_ticks_tests;
mod connection_errors_tests;
mod endpoint_change_tests;
mod handshake_history_tests;
mod heartbeat_outbound_tests;
mod history_page_tests;
mod history_reader_tests;
mod history_window_error_tests;
mod indicator_series_tests;
mod indicator_ticks_tests;
mod message_routing_tests;
mod profile_bars_tests;
mod reconciliation_execution_tests;
mod restart_status_tests;
mod selection_restore_tests;
mod stored_ticks_tests;
mod trading_permission_tests;
mod transfer_profile_tests;

/// Records events the server would emit to the frontend.
struct RecordingEvents {
    emitted: Mutex<Vec<(String, serde_json::Value)>>,
    /// Wakes `first_from` waiters after each emit.
    emitted_signal: tokio::sync::Notify,
}

impl RecordingEvents {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            emitted: Mutex::new(Vec::new()),
            emitted_signal: tokio::sync::Notify::new(),
        })
    }

    fn events(&self) -> Vec<(String, serde_json::Value)> {
        self.emitted.lock().expect("events mutex poisoned").clone()
    }

    /// The first event at or after index `from` that `accepts` takes, awaited
    /// on emits rather than polled against a clock.
    async fn first_from(
        &self,
        from: usize,
        accepts: impl Fn(&str, &serde_json::Value) -> bool,
    ) -> (String, serde_json::Value) {
        loop {
            // Register before scanning, so an emit between the scan and the await is not lost.
            let emission = self.emitted_signal.notified();
            tokio::pin!(emission);
            emission.as_mut().enable();

            if let Some(accepted) = self
                .events()
                .into_iter()
                .skip(from)
                .find(|(event, payload)| accepts(event.as_str(), payload))
            {
                return accepted;
            }

            emission.await;
        }
    }

    fn has_event(&self, name: &str) -> bool {
        self.events().iter().any(|(event, _)| event == name)
    }

    fn quote_count(&self, symbol: &str) -> usize {
        self.events()
            .iter()
            .filter(|(event, payload)| *event == "quote-update" && payload["symbol"] == symbol)
            .count()
    }
}

impl BridgeEvents for RecordingEvents {
    fn emit_json(&self, event: &str, json: String) {
        super::common::push_emitted_payload(&self.emitted, event, json);
        self.emitted_signal.notify_waiters();
    }
}

/// A `bridge-status` that reports the session gone.
fn reports_session_end(event: &str, payload: &serde_json::Value) -> bool {
    event == "bridge-status"
        && matches!(
            payload["state"].as_str(),
            Some("disconnected" | "protocol_error")
        )
}

/// Minimal EA-side client over the framed protocol.
struct BridgeClient {
    stream: TcpStream,
    source: FrameSource,
}

impl BridgeClient {
    async fn connect(addr: SocketAddr) -> std::io::Result<Self> {
        let stream = TcpStream::connect(addr).await?;
        Ok(Self {
            stream,
            source: FrameSource::new(),
        })
    }

    async fn send(&mut self, envelope: Envelope) -> std::io::Result<()> {
        let frame =
            encode_json(&envelope).map_err(|error| std::io::Error::other(error.to_string()))?;
        self.stream.write_all(&frame).await.map(|_| ())
    }

    fn envelope(
        message_type: MessageType,
        id: &str,
        session: Option<&str>,
        payload: serde_json::Value,
    ) -> Envelope {
        Envelope {
            v: PROTOCOL_VERSION,
            message_type,
            id: id.to_owned(),
            session_id: session.map(ToString::to_string),
            sent_at_ms: 1,
            payload,
        }
    }

    /// Reads one envelope or `None` when the deadline passes / the socket
    /// closes. Reuses production `read_one` on purpose.
    async fn recv(&mut self, timeout: Duration) -> Option<Envelope> {
        read_one(&mut self.stream, &mut self.source, timeout)
            .await
            .ok()
    }
}

/// Token every valid handshake must present.
const TEST_TOKEN: &str = "test-token";

struct BridgeHarness {
    addr: SocketAddr,
    events: Arc<RecordingEvents>,
    state: BridgeState,
    adapter: ExecutionAdapterState,
}

/// Binds the bridge's loopback port and builds the harness a test drives it
/// through. The server half is still unspawned: each starter decides how many
/// connections that port serves.
async fn bind_bridge_port(
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
) -> (TcpListener, BridgeHarness) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback listener");
    let addr = listener.local_addr().expect("listener address");
    let harness = BridgeHarness {
        addr,
        events: RecordingEvents::new(),
        state: state.clone(),
        adapter: adapter.clone(),
    };
    (listener, harness)
}

/// Starts a bare bridge server on loopback with a fresh session.
async fn start_bridge(state: BridgeState, adapter: ExecutionAdapterState) -> BridgeHarness {
    let (listener, harness) = bind_bridge_port(&state, &adapter).await;
    let endpoint = test_endpoint(harness.addr);
    let events_dyn: Arc<dyn BridgeEvents> = harness.events.clone();
    tokio::spawn(async move {
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        handle_connection(stream, events_dyn, state, adapter, endpoint, 1).await;
    });
    harness
}

/// The endpoint every test connection is served with: the shared test token and the
/// default frame limit.
fn test_endpoint(addr: SocketAddr) -> Arc<BridgeEndpoint> {
    Arc::new(BridgeEndpoint {
        address: addr.to_string(),
        token: TEST_TOKEN.to_owned(),
        max_frame_bytes: trading_core::protocol::default_frame_bytes(),
    })
}

/// A handshake that always succeeds: valid v1 Hello, correct token, trading
/// enabled, and a concrete market symbol so quote updates can be validated.
fn valid_hello(session: Option<&str>) -> Envelope {
    BridgeClient::envelope(
        MessageType::Hello,
        "client-hello",
        session,
        serde_json::json!({
            "token": TEST_TOKEN,
            "terminal_id": "terminal-1",
            "terminal_build": 20250101,
            "account_login": "001234",
            "broker_server": "Broker-Demo",
            "chart_symbol": "EURUSD",
            "expert_version": trading_core::protocol::expert_adviser_version(),
            "supported_timeframes": ["M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20", "M30",
                "H1", "H2", "H3", "H4", "H6", "H8", "H12", "D1", "W1", "MN1"],
            "trading_enabled": true,
        }),
    )
}

/// Artifacts of a completed handshake: the negotiated session id, the
/// `hello_ack` payload the EA answered with, plus the payloads of the proactive
/// requests the server sent. Returning them keeps tests from racing the server
/// for frames this helper already consumed.
struct Handshake {
    session: String,
    ack: HelloAckPayload,
    reconcile: ReconcileRequest,
    transfer_limits: trading_core::protocol::TransferLimits,
}

/// Drives the handshake to completion: a valid v1 Hello with the correct
/// token and a concrete chart symbol. Consumes the three frames the server
/// sends proactively (HelloAck, SymbolInfoRequest, ReconcileRequest) and
/// returns their payloads; the chart's window travels the history connection,
/// never this one.
async fn complete_handshake(client: &mut BridgeClient, _harness: &BridgeHarness) -> Handshake {
    complete_handshake_with_hello(client, valid_hello(None)).await
}

async fn complete_handshake_with_hello(client: &mut BridgeClient, hello: Envelope) -> Handshake {
    client.send(hello).await.expect("send hello");
    let ack = client
        .recv(Duration::from_secs(2))
        .await
        .expect("hello ack");
    assert_eq!(ack.message_type, MessageType::HelloAck);
    let payload: HelloAckPayload = serde_json::from_value(ack.payload).expect("hello ack payload");
    assert!(payload.trading_enabled);
    assert!(payload.heartbeat_interval_ms > 0);
    // On the first outbound flush the server asks for symbol info, then for
    // reconciliation.
    let symbol_info = client
        .recv(Duration::from_secs(2))
        .await
        .expect("symbol info request");
    assert_eq!(symbol_info.message_type, MessageType::SymbolInfoRequest);
    let reconcile = client
        .recv(Duration::from_secs(2))
        .await
        .expect("reconcile request");
    assert_eq!(reconcile.message_type, MessageType::ReconcileRequest);
    let reconcile =
        serde_json::from_value::<ReconcileRequest>(reconcile.payload).expect("reconcile payload");
    // The session id is server-generated; the HelloAck envelope carries it.
    let session = ack
        .session_id
        .clone()
        .expect("handshake should establish a session");
    let transfer_limits = payload.transfer_limits;
    Handshake {
        session,
        ack: payload,
        reconcile,
        transfer_limits,
    }
}

/// Upper bound for event-driven waits. It only stops a wedged server task from
/// hanging the run; pass/fail comes from the awaited event, never from it.
const HANG_GUARD: Duration = Duration::from_secs(60);

/// Tokio's clock, moved only by the test. A merely paused clock jumps to the next
/// timer whenever the runtime is idle, even with bytes on the way through a real
/// socket. A running blocking task stops those jumps; it ends with this value, or
/// after [`HANG_GUARD`] so that a wedged test fails instead of hanging.
struct ManualClock {
    _running: std::sync::mpsc::Sender<()>,
}

impl ManualClock {
    fn start() -> Self {
        tokio::time::pause();
        let (running, ended) = std::sync::mpsc::channel();
        tokio::task::spawn_blocking(move || {
            let _ = ended.recv_timeout(HANG_GUARD);
        });
        Self { _running: running }
    }

    async fn advance(&self, duration: Duration) {
        // Tokio's timers fire on whole milliseconds, rounded up.
        tokio::time::advance(duration + Duration::from_millis(1)).await;
    }
}

/// The bridge server runs in a spawned task on the single-threaded test
/// runtime, so it only makes progress while the test awaits. Poll the
/// predicate while yielding until it holds or the deadline passes; this keeps
/// tests deterministic without sleeping a fixed amount.
async fn wait_until(timeout: Duration, mut predicate: impl FnMut() -> bool) -> bool {
    let deadline = tokio::time::sleep(timeout);
    tokio::pin!(deadline);
    while !predicate() {
        tokio::select! {
            _ = &mut deadline => return false,
            _ = tokio::task::yield_now() => {}
        }
    }
    true
}

/// Fresh default state + unavailable adapter. The dispatch gate stays closed,
/// which keeps tests that only exercise the data path free of journals.
async fn default_harness() -> BridgeHarness {
    start_bridge(
        BridgeState::default(),
        ExecutionAdapterState::new(ExecutionSafetyState::unavailable()),
    )
    .await
}

/// Fresh durable-journal file for tests that drive real execution paths.
fn test_journal_path() -> std::path::PathBuf {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let id = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("mt5-bridge-test-{}-{}", std::process::id(), id));
    std::fs::create_dir_all(&dir).expect("create journal dir");
    dir.join("journal")
}

/// Removes the journal file and its private directory after a test.
fn cleanup_journal(path: &std::path::Path) {
    let _ = std::fs::remove_file(path);
    if let Some(parent) = path.parent() {
        let _ = std::fs::remove_dir_all(parent);
    }
}

/// A command the client can dispatch once the reconciliation gate is open, bound
/// to the account `valid_hello` handshakes with.
fn place_order_intent(id: &str) -> ExecutionIntent {
    place_order_intent_for_account(id, "001234", "Broker-Demo")
}

/// The same command bound to the account `account_login` on `broker_server`, for
/// tests that dispatch for an account other than the handshaken one.
fn place_order_intent_for_account(
    id: &str,
    account_login: &str,
    broker_server: &str,
) -> ExecutionIntent {
    ExecutionIntent::new(
        id.to_owned(),
        account_login.to_owned(),
        broker_server.to_owned(),
        ExecutionOperation::PlaceOrder(PlaceOrder {
            symbol: "EURUSD".to_owned(),
            side: ExecOrderSide::Buy,
            kind: ExecOrderKind::Market,
            volume: "0.10".to_owned(),
            entry: "1.10000".to_owned(),
            stop_loss: None,
            take_profit: None,
            time_in_force: None,
            limit_price: None,
        }),
    )
    .expect("valid intent")
}

/// Builds a reconciliation snapshot that satisfies `ReconcileSnapshot::validate`
/// for the request the server sent, with `complete` set so the dispatch gate
/// opens.
fn complete_reconcile_snapshot(request: &ReconcileRequest) -> ReconcileSnapshot {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(1);
    ReconcileSnapshot {
        request_id: request.request_id.clone(),
        account_login: request.account_login.clone(),
        broker_server: request.broker_server.clone(),
        snapshot_id: "snap-1".to_owned(),
        history_from_ms: request.history_from_ms,
        history_to_ms: now,
        sequence_before: 0,
        sequence_after: 0,
        complete: true,
        captured_at_ms: now,
        positions: Vec::new(),
        active_orders: Vec::new(),
        history_orders: Vec::new(),
        history_deals: Vec::new(),
    }
}

/// Deadline for one frame a test expects, and for one binding to be reported.
const FRAME_DEADLINE: Duration = Duration::from_secs(2);

/// How long a closed connection may take to say so.
const CLOSED_DEADLINE: Duration = Duration::from_secs(1);

/// How long a socket that must stay silent is watched. The server task runs on
/// the test's own runtime and has already flushed by the time the other socket
/// answered, so a frame meant for the silent socket would already be queued.
const QUIET_DEADLINE: Duration = Duration::from_millis(200);

/// The frame limits the history reader offers in these tests: inside both
/// defaults, so the negotiated limits are the service's own offering.
const SERVICE_FRAME_BYTES: u32 = 4 * 1024 * 1024;
const SERVICE_TICKS_PER_PAGE: u32 = 100_000;

/// What one history reader connection offers when it binds: the transfer
/// limits it serves and the three history capabilities its `history_hello`
/// reports. The host serves a history capability exactly when the bound service
/// offers it, and refuses a service whose limits fall below the live session's.
#[derive(Debug, Clone, Copy)]
struct ServiceOffer {
    tick_price_counts: bool,
    tick_footprint_counts: bool,
    other_symbol_series: bool,
    limits: TransferLimits,
}

impl ServiceOffer {
    /// Every history capability, with the service's own frame limits.
    fn all() -> Self {
        Self {
            tick_price_counts: true,
            tick_footprint_counts: true,
            other_symbol_series: true,
            limits: TransferLimits {
                max_frame_bytes: SERVICE_FRAME_BYTES,
                max_ticks_per_page: SERVICE_TICKS_PER_PAGE,
            },
        }
    }

    /// No history capability beyond the raw reads, with the service's own frame
    /// limits: the host serves history exactly as it does for a service that
    /// offers no counted read and no other symbol's series.
    fn raw() -> Self {
        Self {
            tick_price_counts: false,
            tick_footprint_counts: false,
            other_symbol_series: false,
            limits: Self::all().limits,
        }
    }
}

/// The `history_hello` of one history reader connection for `account_login`:
/// the terminal, account and broker `valid_hello` handshakes, the shared test
/// token, the history reader version this build requires, and the transfer
/// limits and history capabilities `offer` names.
fn history_hello_for_account(account_login: &str, offer: ServiceOffer) -> Envelope {
    BridgeClient::envelope(
        MessageType::HistoryHello,
        "history-hello",
        None,
        serde_json::json!({
            "token": TEST_TOKEN,
            "terminal_id": "terminal-1",
            "terminal_build": 20250101,
            "account_login": account_login,
            "broker_server": "Broker-Demo",
            "history_reader_version": trading_core::protocol::history_reader_version(),
            "transfer_limits": offer.limits,
            "tick_price_counts": offer.tick_price_counts,
            "tick_footprint_counts": offer.tick_footprint_counts,
            "other_symbol_series": offer.other_symbol_series,
        }),
    )
}

/// The same history reader hello for the account `valid_hello` handshakes,
/// carried on the connection that serves `session`.
fn history_hello(session: Option<&str>, offer: ServiceOffer) -> Envelope {
    let hello = history_hello_for_account("001234", offer);
    let id = hello.id;
    let payload = hello.payload;
    BridgeClient::envelope(MessageType::HistoryHello, &id, session, payload)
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

/// Serves the bridge port with `handle_connection`, numbering connections like
/// `run_server`: the first `sessions` connections, or every connection until the
/// test ends when `sessions` is `None`.
async fn start_bridge_serving(
    state: BridgeState,
    adapter: ExecutionAdapterState,
    sessions: Option<u64>,
) -> BridgeHarness {
    let (listener, harness) = bind_bridge_port(&state, &adapter).await;
    let endpoint = test_endpoint(harness.addr);
    let events_dyn: Arc<dyn BridgeEvents> = harness.events.clone();
    tokio::spawn(async move {
        let mut connection = 0u64;
        loop {
            if sessions.is_some_and(|sessions| connection >= sessions) {
                return;
            }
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

/// A bridge that keeps accepting connections for the whole test: the EA and its
/// history reader are two connections to the same bridge port.
async fn start_bridge_for_both_peers() -> BridgeHarness {
    start_bridge_serving(
        BridgeState::default(),
        ExecutionAdapterState::new(ExecutionSafetyState::unavailable()),
        None,
    )
    .await
}

/// The same port with `state` and `adapter`, for a test that drives the
/// session's negotiated transfer limits or its journals itself.
async fn start_bridge_accepting(
    state: BridgeState,
    adapter: ExecutionAdapterState,
) -> BridgeHarness {
    start_bridge_serving(state, adapter, None).await
}

/// A loopback socket pair with no bridge behind it: the client end a frame
/// arrives on and the stream the test's own flush or inbound handler writes to.
async fn direct_socket_pair() -> (BridgeClient, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().unwrap();
    let client = BridgeClient::connect(addr).await.unwrap();
    let (stream, _) = listener.accept().await.unwrap();
    (client, stream)
}

/// A bridge with a live EA session: the EA's socket and the handshake that
/// established it. The client must stay alive for the session to stay live.
async fn start_ea_session_with_hello(hello: Envelope) -> (BridgeHarness, BridgeClient, Handshake) {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;
    (harness, ea, handshake)
}

/// A bridge with a live EA session handshaken with the default `valid_hello`.
async fn start_ea_session() -> (BridgeHarness, BridgeClient, Handshake) {
    start_ea_session_with_hello(valid_hello(None)).await
}

/// A default harness and the client whose EA side handshook with it, together
/// with the handshake that established the session.
async fn handshaken_client() -> (BridgeHarness, BridgeClient, Handshake) {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    (harness, client, handshake)
}

/// Sends `hello` on `ea` and returns the session the host established and the
/// `hello_ack` payload it answered with. The frames that follow the ack stay on
/// the socket, so only a test that reads no further EA frames uses this.
async fn handshake_ea(ea: &mut BridgeClient, hello: Envelope) -> (String, HelloAckPayload) {
    ea.send(hello).await.expect("send hello");
    let ack = ea.recv(FRAME_DEADLINE).await.expect("hello ack");
    assert_eq!(ack.message_type, MessageType::HelloAck);
    let payload: HelloAckPayload = serde_json::from_value(ack.payload).expect("hello ack payload");
    let session = ack.session_id.expect("a session is established");
    (session, payload)
}

/// Binds one history reader connection by sending `hello` to the live EA session
/// of `harness`, returning the bound socket and the ack frame that named that
/// session.
async fn bind_history_reader_with_hello(
    harness: &BridgeHarness,
    session: &str,
    hello: Envelope,
) -> (BridgeClient, Envelope) {
    let mut service = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the history reader");
    service.send(hello).await.expect("send the history hello");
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

/// Binds one history reader connection offering `offer` to the live EA session
/// of `harness`, returning the bound socket and the ack frame that named that
/// session.
async fn bind_history_reader(
    harness: &BridgeHarness,
    session: &str,
    offer: ServiceOffer,
) -> (BridgeClient, Envelope) {
    bind_history_reader_with_hello(harness, session, history_hello(None, offer)).await
}

/// The chart's window, which the host writes first on a newly bound history
/// reader: the request id it went out under and the window the service answers.
async fn read_window_request(service: &mut BridgeClient) -> (String, HistoryRequest) {
    let frame = service
        .recv(FRAME_DEADLINE)
        .await
        .expect("window history request");
    assert_eq!(frame.message_type, MessageType::HistoryRequest);
    let window =
        serde_json::from_value::<HistoryRequest>(frame.payload).expect("window history payload");
    // Only the first view is needed at connect; older pages are fetched on demand.
    assert_eq!(window.bars, trading_core::protocol::initial_history_bars());
    (frame.id, window)
}

/// A bridge with a live EA session and one history reader connection bound to
/// it, together with the ack the host answered that binding with and the chart's
/// window that binding asked the service for.
struct Attached {
    harness: BridgeHarness,
    ea: BridgeClient,
    service: BridgeClient,
    handshake: Handshake,
    ack: HistoryHelloAckPayload,
    window_id: String,
    window: HistoryRequest,
}

/// Completes an EA handshake with `ea_hello` on `harness` and attaches one
/// history reader that bound with `service_hello` to the session it
/// established, asserting nothing about the ack beyond its being one.
async fn attach_history_reader_with_hello(
    harness: BridgeHarness,
    ea_hello: Envelope,
    service_hello: Envelope,
) -> Attached {
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake_with_hello(&mut ea, ea_hello).await;
    let (mut service, frame) =
        bind_history_reader_with_hello(&harness, &handshake.session, service_hello).await;
    let (window_id, window) = read_window_request(&mut service).await;
    let ack = serde_json::from_value(frame.payload).expect("history hello ack payload");
    Attached {
        harness,
        ea,
        service,
        handshake,
        ack,
        window_id,
        window,
    }
}

/// Completes an EA handshake with `ea_hello` on `harness` and attaches one
/// history reader offering `offer` to the session it established.
async fn attach_history_reader_to(
    harness: BridgeHarness,
    ea_hello: Envelope,
    offer: ServiceOffer,
) -> Attached {
    attach_history_reader_with_hello(harness, ea_hello, history_hello(None, offer)).await
}

/// A bridge with the default EA handshake and one history reader bound to the
/// session it established, offering no history capability beyond the raw reads
/// and the service's own frame limits.
async fn attach_history_reader() -> Attached {
    attach_history_reader_with(ServiceOffer::raw()).await
}

/// The same with the history reader offering `offer`: the capabilities and the
/// transfer limits a test needs it to serve.
async fn attach_history_reader_with(offer: ServiceOffer) -> Attached {
    attach_history_reader_to(
        start_bridge_for_both_peers().await,
        valid_hello(None),
        offer,
    )
    .await
}

/// One valid candle, offset by `time_ms` so pages are distinguishable.
fn candle_json(time_ms: i64) -> serde_json::Value {
    serde_json::json!({
        "time_ms": time_ms,
        "open": "1.1",
        "high": "1.2",
        "low": "1.09",
        "close": "1.11",
        "tick_volume": 5,
        "spread": 2,
        "real_volume": 0
    })
}

/// The first instant of the ticks the streamed frames of these tests carry.
const TICK_STREAM_FROM_MS: i64 = 1_000;
/// The end of the ticks the streamed frames of these tests carry.
const TICK_STREAM_TO_MS: i64 = 2_000;

/// The plumbing the tick stream frame tests share: one frame of `symbol` over
/// `[from_ms, to_ms)` with a tick at each of `tick_times_ms`.
fn tick_stream_payload(
    symbol: &str,
    from_ms: i64,
    to_ms: i64,
    tick_times_ms: &[i64],
) -> serde_json::Value {
    let ticks: Vec<serde_json::Value> = tick_times_ms
        .iter()
        .map(|time_ms| {
            serde_json::json!({
                "time_ms": time_ms, "bid": "100.0", "ask": "100.1", "last": "0.0",
                "volume": 0, "volume_real": "0", "flags": 6,
            })
        })
        .collect();
    serde_json::json!({
        "symbol": symbol, "from_ms": from_ms, "to_ms": to_ms, "tick_size": "0.1", "ticks": ticks,
    })
}

/// Answers the chart's window on the history socket, leaving the server with
/// `EURUSD` candles in place — the state a page or a series read must not
/// disturb — and then takes the chart feed request the EA is asked to follow.
async fn answer_window_history(attached: &mut Attached) {
    let snapshot = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-window",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": attached.window_id,
            "symbol": attached.window.symbol,
            "timeframe": attached.window.timeframe,
            "complete": true,
            "candles": [candle_json(1_000), candle_json(2_000)],
        }),
    );
    attached.service.send(snapshot).await.unwrap();
    assert!(
        wait_until(FRAME_DEADLINE, || attached
            .harness
            .state
            .market
            .lock()
            .expect("market mutex poisoned")
            .symbol
            .as_deref()
            == Some("EURUSD"))
        .await,
        "window history applied"
    );
    let feed = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("chart feed request");
    assert_eq!(feed.message_type, MessageType::ChartFeedRequest);
    let feed: ChartFeedRequest = serde_json::from_value(feed.payload).expect("chart feed payload");
    assert_eq!(
        feed,
        ChartFeedRequest {
            symbol: attached.window.symbol.clone(),
            timeframe: attached.window.timeframe.clone(),
        }
    );
}

/// The payload of the first `event` the server emitted.
fn emitted(harness: &BridgeHarness, event: &str) -> serde_json::Value {
    harness
        .events
        .events()
        .into_iter()
        .find(|(name, _)| name == event)
        .map(|(_, payload)| payload)
        .expect("event emitted")
}

/// The session the live bridge connection serves is still `session`.
fn assert_live_session(attached: &Attached, session: &str) {
    assert_eq!(
        attached
            .harness
            .state
            .current_session
            .lock()
            .unwrap()
            .as_deref(),
        Some(session)
    );
}

/// A history reader attached to the default EA session, offering `offer`, whose
/// chart window is already answered.
async fn attach_reader_with_answered_window_for(offer: ServiceOffer) -> Attached {
    let mut attached = attach_history_reader_with(offer).await;
    answer_window_history(&mut attached).await;
    attached
}

/// `attach_reader_with_answered_window_for` with the default offer.
async fn attach_reader_with_answered_window() -> Attached {
    attach_reader_with_answered_window_for(ServiceOffer::raw()).await
}

/// Publishes a `GBPUSD` M1 market snapshot on the session, the way the chart
/// does when the user switches ticker.
fn publish_gbp_chart(harness: &BridgeHarness, session: &str) {
    let events: Arc<dyn BridgeEvents> = harness.events.clone();
    publish_market(
        &events,
        &harness.state,
        session,
        MarketSnapshot {
            symbol: Some("GBPUSD".into()),
            timeframe: Some("M1".into()),
            complete: true,
            candles: vec![],
        },
    );
}

/// Sends an `error` of `id` on the history connection that serves `session`,
/// the way the history reader reports a request it could not serve.
async fn send_history_error(attached: &mut Attached, id: &str, session: &str, message: &str) {
    let error = BridgeClient::envelope(
        MessageType::Error,
        id,
        Some(session),
        serde_json::json!({
            "code": "INTERNAL_ERROR",
            "message": message,
            "retryable": false
        }),
    );
    attached.service.send(error).await.unwrap();
}

/// Sends a `heartbeat` of `heartbeat_id` on the EA's socket and asserts the ack
/// that answers it. The history connection is in-order, so the ack proves the
/// server already dispatched every earlier frame.
async fn ack_ea_heartbeat(attached: &mut Attached, heartbeat_id: &str, sequence: u64) {
    let heartbeat = heartbeat_frame(heartbeat_id, Some(&attached.handshake.session), sequence);
    attached.ea.send(heartbeat).await.unwrap();
    let ack = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("session still open");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
}

/// `ack_ea_heartbeat`, and the session it was served for is still the live one.
async fn assert_ea_session_alive(attached: &mut Attached, heartbeat_id: &str, sequence: u64) {
    ack_ea_heartbeat(attached, heartbeat_id, sequence).await;
    assert_live_session(attached, &attached.handshake.session);
}

/// Sends a `heartbeat` of `heartbeat_id` on the history connection and asserts
/// the ack that answers it. That connection is in-order too, so the ack proves
/// the server already dispatched every earlier frame.
async fn ack_history_heartbeat(attached: &mut Attached, heartbeat_id: &str, sequence: u64) {
    let heartbeat = heartbeat_frame(heartbeat_id, Some(&attached.handshake.session), sequence);
    attached.service.send(heartbeat).await.unwrap();
    let ack = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("still connected");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
}

#[tokio::test]
async fn a_watch_daily_close_waits_for_the_window_and_its_failure_keeps_the_session_up() {
    use trading_core::protocol::{WatchQuote, WatchTick};

    const DAY_MS: i64 = 86_400_000;
    let mut attached = attach_history_reader().await;
    let state = attached.harness.state.clone();
    *state.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    let newest_open_ms = 1_699_996_800_000;
    let quote_tick_ms = newest_open_ms + 3_600_000;
    let daily_quote = |time_ms: i64| WatchQuote {
        symbol: "EURUSD".into(),
        tick: Some(WatchTick {
            time_ms,
            bid: "105.4".into(),
            ask: "105.6".into(),
            last: "105.5".into(),
        }),
        chart_mode: None,
        is_open: true,
    };
    {
        let mut daily = state.watch_daily.lock().unwrap();
        daily.store_quotes(&[daily_quote(quote_tick_ms)]);
    }
    state.wake_history();
    assert!(
        attached
            .service
            .recv(std::time::Duration::from_millis(100))
            .await
            .is_none(),
        "the daily read waits while the chart's window is awaited"
    );

    answer_window_history(&mut attached).await;
    let daily_request = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("daily history request");
    assert_eq!(daily_request.message_type, MessageType::HistoryRequest);
    assert!(daily_request.id.starts_with("rust-watch-daily-"));
    // `PromptHistoryPage` is host-only and serialize-only, so it is asserted as JSON.
    let page = &daily_request.payload;
    assert_eq!(page["wait_ms"], 0);
    assert_eq!(page["symbol"], "EURUSD");
    assert_eq!(page["timeframe"], "D1");
    assert_eq!(page["bars"], 2);
    assert!(page["before_ms"].is_i64());

    let session = attached.handshake.session.clone();
    let daily_id = daily_request.id;
    let snapshot = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-watch-daily",
        Some(&session),
        serde_json::json!({
            "request_id": daily_id,
            "symbol": "EURUSD",
            "timeframe": "D1",
            "complete": true,
            "candles": [
                {
                    "time_ms": newest_open_ms - DAY_MS, "open": "100", "high": "100",
                    "low": "100", "close": "100", "tick_volume": 0, "spread": 0,
                    "real_volume": 0
                },
                {
                    "time_ms": newest_open_ms, "open": "110", "high": "110",
                    "low": "110", "close": "110", "tick_volume": 0, "spread": 0,
                    "real_volume": 0
                }
            ],
        }),
    );
    attached.service.send(snapshot).await.unwrap();
    assert!(
        wait_until(FRAME_DEADLINE, || attached
            .harness
            .events
            .events()
            .iter()
            .any(|(name, _)| name == "watch-quotes"))
        .await,
        "the daily answer publishes the quote with its change"
    );
    let quotes = emitted(&attached.harness, "watch-quotes");
    assert_eq!(quotes["quotes"][0]["change"], "5.4");
    assert_eq!(quotes["quotes"][0]["changePercent"], "5.40");

    {
        let mut daily = state.watch_daily.lock().unwrap();
        daily.store_quotes(&[daily_quote(newest_open_ms + DAY_MS)]);
    }
    state.wake_history();
    let failed_request = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("second daily history request");
    assert_eq!(failed_request.message_type, MessageType::HistoryRequest);
    assert!(failed_request.id.starts_with("rust-watch-daily-"));
    send_history_error(
        &mut attached,
        &failed_request.id,
        &session,
        "daily history not built yet",
    )
    .await;

    assert_ea_session_alive(&mut attached, "hb-watch-daily", 21).await;
    ack_history_heartbeat(&mut attached, "hb-watch-daily-history", 22).await;
}
