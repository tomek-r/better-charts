//! The desktop indicator series route end to end: the page it writes, the
//! `indicator-series` event it publishes, the latest request per key, the
//! correlated error and the symbol guard.
use super::*;

const WAIT: Duration = Duration::from_secs(2);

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

/// Every `indicator-series` payload emitted so far, in emission order.
fn series_events(harness: &BridgeHarness) -> Vec<serde_json::Value> {
    harness
        .events
        .events()
        .into_iter()
        .filter(|(event, _)| event == "indicator-series")
        .map(|(_, payload)| payload)
        .collect()
}

/// Queues one series read through the command and reads the page the history
/// connection wrote for it.
async fn write_series_page(
    harness: &BridgeHarness,
    service: &mut BridgeClient,
    key: &str,
    timeframe: &str,
    before_ms: Option<i64>,
) -> (String, HistoryRequest) {
    write_symbol_series_page(harness, service, key, "EURUSD", timeframe, before_ms).await
}

/// The same for any symbol: the chart's own, or one the bound history service
/// offers `other_symbol_series` for.
async fn write_symbol_series_page(
    harness: &BridgeHarness,
    service: &mut BridgeClient,
    key: &str,
    symbol: &str,
    timeframe: &str,
    before_ms: Option<i64>,
) -> (String, HistoryRequest) {
    request_indicator_series_inner(
        &harness.state,
        key.to_owned(),
        symbol.to_owned(),
        timeframe.to_owned(),
        200,
        before_ms,
    )
    .expect("series queued");
    let page = service.recv(WAIT).await.expect("series page on the wire");
    assert_eq!(page.message_type, MessageType::HistoryRequest);
    assert!(page.id.starts_with("rust-series-"));
    let request: HistoryRequest = serde_json::from_value(page.payload).expect("page payload");
    (page.id, request)
}

/// Answers a series page the way the history service does.
async fn send_series_snapshot(
    service: &mut BridgeClient,
    session: &str,
    request_id: &str,
    request: &HistoryRequest,
    candles: Vec<serde_json::Value>,
) {
    service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-series",
            Some(session),
            serde_json::json!({
                "request_id": request_id,
                "symbol": request.symbol,
                "timeframe": request.timeframe,
                "complete": true,
                "before_ms": request.before_ms,
                "candles": candles,
            }),
        ))
        .await
        .unwrap();
}

#[tokio::test]
async fn series_page_is_written_with_its_anchor_and_published_on_its_own_event() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let (request_id, request) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "macd-h1",
        "H1",
        Some(1_000),
    )
    .await;
    assert_eq!(request.symbol, "EURUSD");
    assert_eq!(request.timeframe, "H1");
    assert_eq!(request.bars, 200);
    assert_eq!(request.before_ms, Some(1_000));
    assert!(request.is_page(), "the service must serve it as a page");

    send_series_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        vec![candle_json(500), candle_json(900)],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series"))
        .await,
        "the series must be published"
    );
    let series = emitted(&attached.harness, "indicator-series");
    assert_eq!(series["key"], "macd-h1");
    assert_eq!(series["symbol"], "EURUSD");
    assert_eq!(series["timeframe"], "H1");
    assert_eq!(series["complete"], true);
    assert_eq!(series["beforeMs"], 1_000);
    assert_eq!(
        series["candles"].as_array().expect("candles array").len(),
        2
    );
    // A series read is not a chart page and not a market snapshot: the chart's
    // own candles and the order ticket's series stay untouched.
    assert!(!attached.harness.events.has_event("history-page"));
    let market = attached.harness.state.market.lock().unwrap();
    assert_eq!(market.candles.len(), 2);
    assert_eq!(market.candles[1].time_ms, 2_000);
    drop(market);
    assert!(attached
        .harness
        .state
        .indicator_series
        .lock()
        .unwrap()
        .take_awaited(&request_id)
        .is_none());
}

#[tokio::test]
async fn newest_bars_are_asked_for_past_the_wall_clock_and_echo_a_null_anchor() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let (request_id, request) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "rsi-m15",
        "M15",
        None,
    )
    .await;
    assert!(
        request.before_ms.is_some_and(|anchor| anchor > now_ms()),
        "the newest bars need an anchor past the wall clock"
    );

    send_series_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        vec![candle_json(2_000)],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series"))
        .await,
        "the newest series must be published"
    );
    assert_eq!(
        emitted(&attached.harness, "indicator-series")["beforeMs"],
        serde_json::Value::Null
    );
}

#[tokio::test]
async fn two_keys_in_flight_each_answer_under_their_own_key() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let first = write_series_page(
        &attached.harness,
        &mut attached.service,
        "ema-h4",
        "H4",
        Some(1_000),
    )
    .await;
    let second = write_series_page(
        &attached.harness,
        &mut attached.service,
        "rsi-d1",
        "D1",
        Some(1_000),
    )
    .await;
    assert_ne!(first.0, second.0, "one id per request");

    send_series_snapshot(
        &mut attached.service,
        &session,
        &second.0,
        &second.1,
        vec![candle_json(500)],
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &first.0,
        &first.1,
        vec![candle_json(400), candle_json(800)],
    )
    .await;

    assert!(
        wait_until(WAIT, || series_events(&attached.harness).len() == 2).await,
        "both series must be published"
    );
    let series = series_events(&attached.harness);
    assert_eq!(series[0]["key"], "rsi-d1");
    assert_eq!(series[1]["key"], "ema-h4");
    assert_eq!(series[1]["timeframe"], "H4");
}

#[tokio::test]
async fn a_second_request_for_one_key_drops_the_first_response() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let (replaced_id, replaced) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "ema-h4",
        "H4",
        Some(2_000),
    )
    .await;
    let (current_id, current) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "ema-h4",
        "H4",
        Some(1_000),
    )
    .await;

    send_series_snapshot(
        &mut attached.service,
        &session,
        &replaced_id,
        &replaced,
        vec![candle_json(1_500)],
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &current_id,
        &current,
        vec![candle_json(500)],
    )
    .await;

    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series"))
        .await,
        "the newest request must be published"
    );
    let published = series_events(&attached.harness);
    assert_eq!(published.len(), 1, "the replaced response is ignored");
    assert_eq!(published[0]["beforeMs"], 1_000);
    assert_eq!(
        published[0]["candles"][0]["time_ms"], 500,
        "the newest request's candles are the ones published"
    );
}

#[tokio::test]
async fn correlated_series_error_reports_unavailable_and_keeps_the_session() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();
    let (request_id, _) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "macd-h1",
        "H1",
        Some(1_000),
    )
    .await;

    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::Error,
            &request_id,
            Some(&session),
            serde_json::json!({
                "code": "INTERNAL_ERROR",
                "message": "history page synchronization timed out",
                "retryable": false
            }),
        ))
        .await
        .unwrap();
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series-unavailable"))
        .await,
        "the failed series must be reported"
    );
    let unavailable = emitted(&attached.harness, "indicator-series-unavailable");
    assert_eq!(unavailable["key"], "macd-h1");
    assert_eq!(unavailable["symbol"], "EURUSD");
    assert_eq!(unavailable["timeframe"], "H1");
    assert_eq!(
        unavailable["message"],
        "history page synchronization timed out"
    );
    assert!(!attached.harness.events.has_event("indicator-series"));

    // The EA session, its reconciliation request and the chart's slots are intact.
    attached
        .ea
        .send(heartbeat_frame("hb-series", Some(&session), 1))
        .await
        .unwrap();
    let ack = attached.ea.recv(WAIT).await.expect("session still open");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(
        attached
            .harness
            .state
            .current_session
            .lock()
            .unwrap()
            .as_deref(),
        Some(session.as_str())
    );
    assert!(attached
        .harness
        .state
        .indicator_series
        .lock()
        .unwrap()
        .take_awaited(&request_id)
        .is_none());
}

#[tokio::test]
async fn series_request_for_another_symbol_is_refused() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;

    assert_eq!(
        request_indicator_series_inner(
            &attached.harness.state,
            "macd-h1".into(),
            "GBPUSD".into(),
            "H1".into(),
            200,
            None,
        ),
        Err("symbol is not the chart's symbol".to_owned())
    );
    assert!(attached
        .harness
        .state
        .indicator_series
        .lock()
        .unwrap()
        .claim_waiting(&attached.harness.state.next_request_id)
        .is_empty());
}

#[tokio::test]
async fn symbol_change_drops_the_series_in_flight() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();
    let (request_id, request) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "macd-h1",
        "H1",
        Some(1_000),
    )
    .await;

    let events: Arc<dyn BridgeEvents> = attached.harness.events.clone();
    publish_market(
        &events,
        &attached.harness.state,
        &session,
        MarketSnapshot {
            symbol: Some("GBPUSD".into()),
            timeframe: Some("M1".into()),
            complete: true,
            candles: vec![],
        },
    );
    send_series_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        vec![candle_json(500)],
    )
    .await;
    // The history connection is in-order: a heartbeat ack that follows proves
    // the series snapshot was already dispatched (and ignored) when nothing was
    // published.
    attached
        .service
        .send(heartbeat_frame("hb-series-symbol", Some(&session), 1))
        .await
        .unwrap();
    let ack = attached.service.recv(WAIT).await.expect("still connected");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert!(
        !attached.harness.events.has_event("indicator-series"),
        "a series for the previous symbol must not be published"
    );
    // The EA session the series was served for is untouched.
    attached
        .ea
        .send(heartbeat_frame("hb-series-ea", Some(&session), 2))
        .await
        .unwrap();
    assert_eq!(
        attached
            .ea
            .recv(WAIT)
            .await
            .expect("session still open")
            .message_type,
        MessageType::HeartbeatAck
    );
}

#[tokio::test]
async fn other_symbol_with_empty_newest_page_is_marked_unavailable_for_the_session() {
    // The bound history service offers `other_symbol_series`, so it serves a
    // symbol the chart is not showing.
    let mut attached = attach_history_service_with(ServiceOffer {
        other_symbol_series: true,
        ..ServiceOffer::raw()
    })
    .await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let (request_id, request) = write_symbol_series_page(
        &attached.harness,
        &mut attached.service,
        "vix-h4",
        "VIX",
        "H4",
        None,
    )
    .await;
    assert_eq!(request.symbol, "VIX");
    assert_eq!(request.timeframe, "H4");
    send_series_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        vec![],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series-unavailable"))
        .await,
        "an empty newest page of another symbol must be reported"
    );
    let unavailable = emitted(&attached.harness, "indicator-series-unavailable");
    assert_eq!(unavailable["key"], "vix-h4");
    assert_eq!(unavailable["symbol"], "VIX");
    assert_eq!(unavailable["timeframe"], "H4");
    assert_eq!(
        unavailable["message"],
        "symbol returned no history on this broker"
    );
    assert!(
        !attached.harness.events.has_event("indicator-series"),
        "an empty page is not a series the indicator can draw"
    );
    assert!(
        is_unavailable_other_symbol(&attached.harness.state, "VIX"),
        "the broker's empty answer is remembered for the session"
    );

    // The session stops asking: the command refuses the symbol before it queues
    // anything to the history service.
    assert_eq!(
        request_indicator_series_inner(
            &attached.harness.state,
            "vix-h4".into(),
            "VIX".into(),
            "H4".into(),
            200,
            None,
        ),
        Err("symbol is not available on this broker".to_owned())
    );
    assert!(attached
        .harness
        .state
        .indicator_series
        .lock()
        .unwrap()
        .claim_waiting(&attached.harness.state.next_request_id)
        .is_empty());

    // Another session may reach a broker that lists the symbol, so the cache
    // ends with the session and the read is served again.
    clear_unavailable_other_symbols(&attached.harness.state);
    assert!(!is_unavailable_other_symbol(&attached.harness.state, "VIX"));
    let (_, reread) = write_symbol_series_page(
        &attached.harness,
        &mut attached.service,
        "vix-h4",
        "VIX",
        "H4",
        None,
    )
    .await;
    assert_eq!(reread.symbol, "VIX");
}

#[tokio::test]
async fn chart_symbol_with_empty_newest_page_is_not_marked_unavailable() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let (request_id, request) = write_series_page(
        &attached.harness,
        &mut attached.service,
        "ema-h4",
        "H4",
        None,
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        vec![],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series"))
        .await,
        "the chart's own symbol is always answered"
    );
    let series = emitted(&attached.harness, "indicator-series");
    assert_eq!(series["symbol"], "EURUSD");
    assert_eq!(series["candles"], serde_json::json!([]));
    assert!(
        !attached
            .harness
            .events
            .has_event("indicator-series-unavailable"),
        "an empty chart series is a real answer, not an unavailable symbol"
    );
    assert!(
        !is_unavailable_other_symbol(&attached.harness.state, "EURUSD"),
        "the chart's own symbol must stay readable"
    );
}
