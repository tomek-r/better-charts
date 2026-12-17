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

/// Answers the queued older-history page with a `history_snapshot` of `EURUSD`
/// M1 candles, marking it `complete` when the service has no older bars left.
async fn answer_page(
    attached: &mut Attached,
    request_id: &str,
    complete: bool,
    candles: Vec<serde_json::Value>,
) {
    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-page",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": request_id,
            "symbol": "EURUSD",
            "timeframe": "M1",
            "complete": complete,
            "before_ms": 1_000,
            "candles": candles,
        }),
    );
    attached.service.send(answer).await.unwrap();
}

#[tokio::test]
async fn history_page_response_is_ignored_after_the_symbol_changes() {
    let mut attached = attach_reader_with_answered_window().await;
    let session = attached.handshake.session.clone();

    let page_request = queue_page(&mut attached).await;

    // The user switches ticker while the page is still in flight.
    publish_gbp_chart(&attached.harness, &session);
    assert!(attached
        .harness
        .state
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned")
        .is_none());

    let page_candles = vec![candle_json(-1_000)];
    answer_page(&mut attached, &page_request.id, true, page_candles).await;

    // Prove the server read the frame before asserting it published nothing:
    // the history connection is in-order, so a heartbeat ack that follows means
    // the page was already dispatched.
    ack_history_heartbeat(&mut attached, "hb-1", 1).await;
    assert!(
        !attached.harness.events.has_event("history-page"),
        "a page for the previous ticker must not be prepended"
    );
}

#[tokio::test]
async fn history_page_is_published_without_replacing_the_market_snapshot() {
    let mut attached = attach_reader_with_answered_window().await;

    // Lazy loading asks for bars strictly older than the oldest held candle.
    let page_request = queue_page(&mut attached).await;
    let requested: HistoryRequest = serde_json::from_value(page_request.payload).unwrap();
    assert_eq!(requested.before_ms, Some(1_000));
    assert!(requested.is_page());

    let page_candles = vec![candle_json(-1_000), candle_json(0)];
    answer_page(&mut attached, &page_request.id, false, page_candles).await;

    assert!(
        wait_until(Duration::from_secs(2), || attached
            .harness
            .events
            .has_event("history-page"))
        .await,
        "page published on its own event"
    );
    let page = emitted(&attached.harness, "history-page");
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
