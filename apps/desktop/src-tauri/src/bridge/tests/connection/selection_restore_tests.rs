//! A reconnect of the same terminal and account reopens the chart selection the
//! previous session was showing, not the EA's chart symbol and the default
//! timeframe. A window the terminal cannot synchronize in time is reported as
//! unavailable and kept for the next session; only a selection the terminal
//! rejects, ending the session with a protocol error, is replaced once by the
//! chart symbol.
use super::*;

const WAIT: Duration = Duration::from_secs(2);

/// A live EA session and the history reader bound to it, with the chart's window
/// that binding asked the reader for.
struct OpenedSession {
    ea: BridgeClient,
    handshake: Handshake,
    service: BridgeClient,
    window_id: String,
    window: HistoryRequest,
}

/// Handshakes the EA with `hello`, binds a history reader offering the raw reads
/// and takes the window that binding asks the reader for.
async fn open_session(harness: &BridgeHarness, hello: Envelope) -> OpenedSession {
    let account_login = hello.payload["account_login"]
        .as_str()
        .expect("the EA hello names its account")
        .to_owned();
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;
    let offer = ServiceOffer::raw();
    // The reader serves the account the EA handshook: the host matches the two.
    let (mut service, _ack) = bind_history_reader_with_hello(
        harness,
        &handshake.session,
        history_hello_for_account(&account_login, offer),
    )
    .await;
    let (window_id, window) = read_window_request(&mut service).await;
    OpenedSession {
        ea,
        handshake,
        service,
        window_id,
        window,
    }
}

fn history_snapshot(request_id: &str, symbol: &str, timeframe: &str) -> serde_json::Value {
    serde_json::json!({
        "request_id": request_id,
        "symbol": symbol,
        "timeframe": timeframe,
        "complete": true,
        "candles": [
            {"time_ms": 1, "open": "1.1", "high": "1.2", "low": "1.09", "close": "1.11", "tick_volume": 5, "spread": 2, "real_volume": 0}
        ]
    })
}

/// The next window request the server writes, skipping the other frames it
/// sends after a selection.
async fn next_window_request(service: &mut BridgeClient) -> (String, HistoryRequest) {
    loop {
        let frame = service.recv(WAIT).await.expect("window history request");
        if frame.message_type == MessageType::HistoryRequest {
            let request = serde_json::from_value(frame.payload).expect("history payload");
            return (frame.id, request);
        }
    }
}

/// Sends the window error of `id` on the history connection, the way a reader
/// that cannot serve the window answers it.
async fn send_window_error(service: &mut BridgeClient, id: &str, session: &str, message: &str) {
    service
        .send(BridgeClient::envelope(
            MessageType::Error,
            id,
            Some(session),
            serde_json::json!({
                "code": "INTERNAL_ERROR",
                "message": message,
                "retryable": false
            }),
        ))
        .await
        .unwrap();
}

/// Plays the user picking `symbol` and `timeframe` in the session and waits
/// until that window is on screen.
async fn show_user_selection(
    harness: &BridgeHarness,
    opened: &mut OpenedSession,
    symbol: &str,
    timeframe: &str,
) {
    request_history_inner(
        &harness.state,
        symbol.into(),
        timeframe.into(),
        trading_core::protocol::initial_history_bars(),
    )
    .expect("selection queued");
    let (id, request) = next_window_request(&mut opened.service).await;
    assert_eq!(selection(&request), (symbol, timeframe));
    opened
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-user",
            Some(&opened.handshake.session),
            history_snapshot(&id, symbol, timeframe),
        ))
        .await
        .unwrap();
    let shown = wait_until(WAIT, || {
        harness.state.market.lock().unwrap().symbol.as_deref() == Some(symbol)
    })
    .await;
    assert!(shown, "the user's selection is on screen");
}

/// Closes the EA's socket and its history reader and waits until the server
/// ended that session.
async fn drop_connection(harness: &BridgeHarness, opened: OpenedSession) {
    drop(opened);
    let ended = wait_until(WAIT, || {
        harness.state.current_session.lock().unwrap().is_none()
    })
    .await;
    assert!(ended, "the session ended");
}

fn hello_with(mutate: impl FnOnce(&mut serde_json::Value)) -> Envelope {
    let mut hello = valid_hello(None);
    mutate(&mut hello.payload);
    hello
}

fn selection(request: &HistoryRequest) -> (&str, &str) {
    (request.symbol.as_str(), request.timeframe.as_str())
}

/// The payload of the `event` the host emitted.
fn emitted_payload(harness: &BridgeHarness, event: &str) -> serde_json::Value {
    harness
        .events
        .events()
        .into_iter()
        .find(|(emitted, _)| emitted == event)
        .expect("the emitted event is recorded")
        .1
}

/// A bridge whose first session showed the user's GBPUSD/H1 selection and then
/// closed: the state every reconnect below starts from.
async fn harness_after_closed_user_selection() -> BridgeHarness {
    let harness = start_bridge_for_both_peers().await;
    let mut first = open_session(&harness, valid_hello(None)).await;
    show_user_selection(&harness, &mut first, "GBPUSD", "H1").await;
    drop_connection(&harness, first).await;
    harness
}

#[tokio::test]
async fn reconnect_of_the_same_account_reopens_the_users_selection() {
    let harness = harness_after_closed_user_selection().await;

    let second = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&second.window), ("GBPUSD", "H1"));
    assert!(!harness.events.has_event("selection-fallback"));
}

#[tokio::test]
async fn reconnect_of_another_account_starts_from_the_chart_symbol() {
    let harness = harness_after_closed_user_selection().await;

    let hello = hello_with(|payload| payload["account_login"] = serde_json::json!("009999"));
    let fresh = open_session(&harness, hello).await;
    assert_eq!(
        selection(&fresh.window),
        ("EURUSD", trading_core::protocol::default_timeframe())
    );
}

#[tokio::test]
async fn timeframe_the_terminal_no_longer_supports_is_not_reopened() {
    let harness = harness_after_closed_user_selection().await;

    let hello = hello_with(|payload| payload["supported_timeframes"] = serde_json::json!(["M1"]));
    let fresh = open_session(&harness, hello).await;
    assert_eq!(selection(&fresh.window), ("EURUSD", "M1"));
}

#[tokio::test]
async fn timed_out_restored_window_is_unavailable_and_reopened_by_the_next_session() {
    let harness = harness_after_closed_user_selection().await;

    let mut second = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&second.window), ("GBPUSD", "H1"));
    let id = second.window_id.clone();
    let session = second.handshake.session.clone();
    send_window_error(
        &mut second.service,
        &id,
        &session,
        "history synchronization timed out",
    )
    .await;

    let reported = wait_until(WAIT, || harness.events.has_event("history-unavailable")).await;
    assert!(reported, "the user is told the window is unavailable");
    assert_eq!(
        emitted_payload(&harness, "history-unavailable"),
        serde_json::json!({"chartId": "main", "symbol": "GBPUSD", "timeframe": "H1"})
    );
    assert!(!harness.events.has_event("selection-fallback"));
    assert_eq!(
        harness.state.current_session.lock().unwrap().as_deref(),
        Some(session.as_str()),
        "the session is not torn down"
    );

    // Nothing is asked for in its place: the next window request is the frontend
    // asking again for the saved window.
    request_history_inner(
        &harness.state,
        "GBPUSD".into(),
        "H1".into(),
        trading_core::protocol::initial_history_bars(),
    )
    .expect("the saved window is asked for again");
    let (_, asked_again) = next_window_request(&mut second.service).await;
    assert_eq!(selection(&asked_again), ("GBPUSD", "H1"));

    drop_connection(&harness, second).await;
    let third = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&third.window), ("GBPUSD", "H1"));
    assert!(!harness.events.has_event("selection-fallback"));
}

#[tokio::test]
async fn rejected_restored_symbol_is_not_asked_for_again_after_the_session_ends() {
    let harness = harness_after_closed_user_selection().await;

    let mut second = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&second.window), ("GBPUSD", "H1"));
    // An uncorrelated error on the EA's own socket: a protocol error that ends
    // the EA session while the restored window is awaited.
    second
        .ea
        .send(BridgeClient::envelope(
            MessageType::Error,
            "ea-1",
            Some(&second.handshake.session),
            serde_json::json!({
                "code": "INVALID_MESSAGE",
                "message": "unsupported history request",
                "retryable": false
            }),
        ))
        .await
        .unwrap();
    let ended = wait_until(WAIT, || {
        harness.state.current_session.lock().unwrap().is_none()
    })
    .await;
    assert!(ended, "the rejected request ends the session");

    let third = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&third.window), ("EURUSD", "M1"));
    assert!(wait_until(WAIT, || harness.events.has_event("selection-fallback")).await);
    assert_eq!(
        emitted_payload(&harness, "selection-fallback"),
        serde_json::json!({
            "chartId": "main",
            "symbol": "GBPUSD",
            "timeframe": "H1",
            "shownSymbol": "EURUSD"
        })
    );
}

#[tokio::test]
async fn plain_drop_before_the_restored_window_keeps_asking_for_the_users_selection() {
    let harness = harness_after_closed_user_selection().await;

    let second = open_session(&harness, valid_hello(None)).await;
    drop_connection(&harness, second).await;

    let third = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&third.window), ("GBPUSD", "H1"));
    assert!(!harness.events.has_event("selection-fallback"));
}

#[tokio::test]
async fn switching_to_another_account_and_back_reopens_the_previous_accounts_selection() {
    let harness = harness_after_closed_user_selection().await;

    // Another account of the same terminal opens its own default window.
    let hello = hello_with(|payload| payload["account_login"] = serde_json::json!("009999"));
    let mut fresh = open_session(&harness, hello).await;
    let default_window = ("EURUSD", trading_core::protocol::default_timeframe());
    assert_eq!(selection(&fresh.window), default_window);
    fresh
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-fresh",
            Some(&fresh.handshake.session),
            history_snapshot(&fresh.window_id, default_window.0, default_window.1),
        ))
        .await
        .unwrap();
    let shown = wait_until(WAIT, || {
        harness.state.market.lock().unwrap().symbol.as_deref() == Some(default_window.0)
    })
    .await;
    assert!(shown, "the other account's window is on screen");
    drop_connection(&harness, fresh).await;

    let third = open_session(&harness, valid_hello(None)).await;
    assert_eq!(selection(&third.window), ("GBPUSD", "H1"));
    assert!(!harness.events.has_event("selection-fallback"));
}
