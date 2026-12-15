use super::*;

/// The older-history page the lazy loading of the chart asks for: one bar
/// strictly older than the anchor the window's oldest candle sits on.
fn page_request() -> HistoryRequest {
    HistoryRequest {
        symbol: "EURUSD".into(),
        timeframe: "M1".into(),
        bars: 1000,
        before_ms: Some(1_000),
    }
}

/// Queues `page_request` and reads the page request the history connection
/// wrote for it.
async fn queue_page(attached: &mut Attached) -> Envelope {
    *attached
        .harness
        .state
        .pending_history_page
        .lock()
        .expect("history page mutex poisoned") = Some(page_request());
    attached.harness.state.wake_outbound();
    let page_request = attached
        .service
        .recv(Duration::from_secs(2))
        .await
        .expect("page request on the history socket");
    assert_eq!(page_request.message_type, MessageType::HistoryRequest);
    assert!(
        page_request.id.starts_with("rust-history-page-"),
        "{}",
        page_request.id
    );
    page_request
}

#[tokio::test]
async fn history_page_response_is_ignored_after_the_symbol_changes() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    let page_request = queue_page(&mut attached).await;

    // The user switches ticker while the page is still in flight.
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
    assert!(attached
        .harness
        .state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned")
        .is_none());

    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-page",
            Some(&session),
            serde_json::json!({
                "request_id": page_request.id,
                "symbol": "EURUSD",
                "timeframe": "M1",
                "complete": true,
                "before_ms": 1_000,
                "candles": [candle_json(-1_000)],
            }),
        ))
        .await
        .unwrap();

    // Prove the server read the frame before asserting it published nothing:
    // the history connection is in-order, so a heartbeat ack that follows means
    // the page was already dispatched.
    attached
        .service
        .send(heartbeat_frame("hb-1", Some(&session), 1))
        .await
        .unwrap();
    let ack = attached
        .service
        .recv(Duration::from_secs(2))
        .await
        .expect("still connected");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert!(
        !attached.harness.events.has_event("history-page"),
        "a page for the previous ticker must not be prepended"
    );
}

#[tokio::test]
async fn history_page_is_published_without_replacing_the_market_snapshot() {
    let mut attached = attach_history_service().await;
    answer_window_history(&mut attached).await;
    let session = attached.handshake.session.clone();

    // Lazy loading asks for bars strictly older than the oldest held candle.
    let page_request = queue_page(&mut attached).await;
    let requested: HistoryRequest = serde_json::from_value(page_request.payload).unwrap();
    assert_eq!(requested.before_ms, Some(1_000));
    assert!(requested.is_page());

    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-page",
            Some(&session),
            serde_json::json!({
                "request_id": page_request.id,
                "symbol": "EURUSD",
                "timeframe": "M1",
                "complete": false,
                "before_ms": 1_000,
                "candles": [candle_json(-1_000), candle_json(0)],
            }),
        ))
        .await
        .unwrap();

    assert!(
        wait_until(Duration::from_secs(2), || attached
            .harness
            .events
            .has_event("history-page"))
        .await,
        "page published on its own event"
    );
    let (_, page) = attached
        .harness
        .events
        .events()
        .into_iter()
        .find(|(event, _)| event == "history-page")
        .expect("history-page payload");
    assert_eq!(page["symbol"], "EURUSD");
    assert_eq!(page["beforeMs"], 1_000);
    // `complete: false` is how the frontend learns history is exhausted.
    assert_eq!(page["complete"], false);
    assert_eq!(page["candles"].as_array().expect("candles array").len(), 2);
    // The window's candles and the live-feed anchors are untouched: the order
    // ticket and `bar_update` staleness still see the newest bars.
    let market = attached.harness.state.market.lock().unwrap();
    assert_eq!(market.candles.len(), 2);
    assert_eq!(market.candles[1].time_ms, 2_000);
    assert!(attached
        .harness
        .state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned")
        .is_none());
}
