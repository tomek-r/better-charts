use super::*;
use trading_core::protocol::{ChartFeedRequest, ChartFeedsRequest, WatchQuotesRequest};

#[tokio::test]
async fn valid_heartbeat_publishes_status_and_returns_ack() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let heartbeat = heartbeat_frame("hb-2", Some(&handshake.session), 2);
    client.send(heartbeat).await.unwrap();

    let ack = client
        .recv(Duration::from_secs(2))
        .await
        .expect("heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(ack.session_id.as_deref(), Some(handshake.session.as_str()));
    assert_eq!(ack.payload["sequence"], 2);
    assert!(harness
        .state
        .status
        .lock()
        .unwrap()
        .last_heartbeat
        .is_some());
    assert!(harness.events.has_event("bridge-status"));
}

#[tokio::test]
async fn unsupported_client_message_closes_connection() {
    let (_harness, mut client, handshake) = handshaken_client().await;
    let session = handshake.session.clone();
    // Tick history is server -> EA only.
    client
        .send(BridgeClient::envelope(
            MessageType::TickHistoryRequest,
            "tick-1",
            Some(&session),
            serde_json::json!({"request_id": "x", "symbol": "EURUSD", "timeframe": "M1", "page": 0, "from_ms": 1, "limit": 100}),
        ))
        .await
        .unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("unsupported message error");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::InvalidMessage);
}

#[tokio::test]
async fn heartbeat_from_wrong_broker_closes_connection() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let session = handshake.session.clone();
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-1",
            Some(&session),
            serde_json::json!({"sequence": 1, "terminal_connected": true, "account_connected": true, "broker_server": "Other-Broker"}),
        ))
        .await
        .unwrap();
    // The server drops the connection (and publishes protocol error status).
    assert!(client.recv(Duration::from_secs(2)).await.is_none());
    let status = harness
        .events
        .events()
        .iter()
        .find(|(event, _)| event == "bridge-status")
        .map(|(_, payload)| payload.clone());
    let Some(status) = status else {
        return;
    };
    assert!(
        status.to_string().contains("ProtocolError") || status.to_string().contains("protocol"),
        "expected protocol error status, got {status}"
    );
}

#[tokio::test]
async fn flush_outbound_drains_pending_slots_in_order() {
    let (mut client, stream) = direct_socket_pair().await;
    let stream = stream.into_std().unwrap();
    let mut stream = tokio::net::TcpStream::from_std(stream).unwrap();

    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-x".to_owned());
    *state.pending_history.lock().unwrap() = Some(HistoryRequest {
        symbol: "EURUSD".to_owned(),
        timeframe: "M1".to_owned(),
        bars: 100,
        before_ms: None,
    });
    *state.pending_chart_feed.lock().unwrap() = Some(ChartFeedRequest {
        symbol: "EURUSD".to_owned(),
        timeframe: "M1".to_owned(),
    });
    *state.pending_watch_quotes.lock().unwrap() = Some(WatchQuotesRequest {
        symbols: vec!["EURUSD".to_owned(), "GBPUSD".to_owned()],
    });
    *state.pending_symbol_info.lock().unwrap() = Some(SymbolInfoRequest {
        symbol: "EURUSD".to_owned(),
    });
    *state.pending_symbol_search.lock().unwrap() = Some(SymbolSearchRequest {
        query: "eur".to_owned(),
        limit: 10,
    });
    *state.pending_risk.lock().unwrap() = Some((
        RiskQuoteRequest {
            draft_id: "draft-1".to_owned(),
            symbol: "EURUSD".to_owned(),
            side: OrderSide::Buy,
            entry: "1.10000".to_owned(),
            stop_loss: "1.09000".to_owned(),
            take_profit: None,
        },
        rust_decimal::Decimal::new(1, 2),
        rust_decimal::Decimal::from(100),
        1,
    ));
    *state.pending_order_check.lock().unwrap() = Some((
        OrderCheckRequest {
            draft_id: "draft-1".to_owned(),
            account_login: "001234".to_owned(),
            broker_server: "Broker-Demo".to_owned(),
            symbol: "EURUSD".to_owned(),
            side: OrderSide::Buy,
            order_kind: OrderKind::Market,
            volume: "0.10".to_owned(),
            entry: "1.10000".to_owned(),
            stop_loss: Some("1.09000".to_owned()),
            take_profit: None,
            time_in_force: None,
            limit_price: None,
        },
        1,
    ));
    *state.pending_reconciliation.lock().unwrap() = Some(PendingReconciliation {
        session_id: "session-x".to_owned(),
        request: ReconcileRequest {
            request_id: "rust-recon-1".to_owned(),
            account_login: "001234".to_owned(),
            broker_server: "Broker-Demo".to_owned(),
            history_from_ms: 0,
            max_history_orders: 100,
            max_history_deals: 100,
        },
    });
    // Open the dispatch gate and enqueue a command.
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    adapter.session_started_for_session("session-x", true, "001234", "Broker-Demo");
    adapter.set_reconciliation_complete(true);
    adapter
        .enqueue(
            "cmd-1".to_owned(),
            MessageType::OrderSubmitRequest,
            serde_json::json!({ "command_id": "cmd-1" }),
            Some(place_order_intent("cmd-1")),
            1,
        )
        .expect("queue command");

    flush_outbound(&mut stream, &state, &adapter, "session-x")
        .await
        .expect("flush");

    let mut types = Vec::new();
    for _ in 0..8 {
        let message = client.recv(Duration::from_secs(2)).await.expect("frame");
        types.push(message.message_type);
    }
    assert_eq!(
        types,
        vec![
            MessageType::ChartFeedRequest,
            MessageType::SymbolInfoRequest,
            MessageType::SymbolSearchRequest,
            MessageType::RiskQuoteRequest,
            MessageType::OrderCheckRequest,
            MessageType::ReconcileRequest,
            MessageType::OrderSubmitRequest,
            MessageType::WatchQuotesRequest,
        ]
    );
    // Slots were claimed, not re-queued: the EA's own flush writes the chart feed
    // request it is asked to follow, and never the chart's window.
    assert!(
        state.pending_chart_feed.lock().unwrap().is_none(),
        "the chart feed request was claimed"
    );
    assert!(
        state.pending_watch_quotes.lock().unwrap().is_none(),
        "the watchlist request was claimed"
    );
    assert!(
        state.pending_history.lock().unwrap().is_some(),
        "the EA's flush never writes the chart's window"
    );
    assert!(state.pending_reconciliation.lock().unwrap().is_none());
    assert_eq!(adapter.queue_status().in_flight.as_deref(), Some("cmd-1"));
    cleanup_journal(&journal);
}

#[tokio::test]
async fn superseded_session_cannot_claim_new_session_outbound_slots() {
    let (mut client, mut stream) = direct_socket_pair().await;

    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-new".to_owned());
    let request = ChartFeedRequest {
        symbol: "EURUSD".to_owned(),
        timeframe: "M1".to_owned(),
    };
    *state.pending_chart_feed.lock().unwrap() = Some(request.clone());
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));

    flush_outbound(&mut stream, &state, &adapter, "session-old")
        .await
        .expect("superseded flush is a no-op");

    assert_eq!(
        state.pending_chart_feed.lock().unwrap().as_ref(),
        Some(&request)
    );
    assert!(client.recv(Duration::from_millis(20)).await.is_none());
    cleanup_journal(&journal);
}

#[tokio::test]
async fn heartbeat_market_session_is_stored_and_clears_when_absent() {
    let (harness, mut client, handshake) = handshaken_client().await;

    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-ms-1",
            Some(&handshake.session),
            serde_json::json!({
                "sequence": 11,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "market_session": {
                    "symbol": "NAS100",
                    "is_open": true,
                    "trade_mode": 4,
                    "server_time_ms": crate::test_clock::broker_morning_ms()
                }
            }),
        ))
        .await
        .unwrap();
    let ack = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    {
        let status = harness.state.status.lock().unwrap();
        let session = status.market_session.as_ref().expect("stored session");
        assert_eq!(session.symbol, "NAS100");
        assert!(session.is_open);
        assert_eq!(session.trade_mode, 4);
        assert_eq!(
            session.server_time_ms,
            crate::test_clock::broker_morning_ms()
        );
    }

    // A later heartbeat without the field clears the observation, so the
    // submission gate fails closed instead of trusting a stale session.
    let without_market_session = heartbeat_frame("hb-ms-2", Some(&handshake.session), 12);
    client.send(without_market_session).await.unwrap();
    let _ = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert!(harness
        .state
        .status
        .lock()
        .unwrap()
        .market_session
        .is_none());
}

#[tokio::test]
async fn heartbeat_broker_utc_offset_is_stored_and_invalid_offset_rejected() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let heartbeat = |id: &str, sequence: u64, offset: serde_json::Value| {
        BridgeClient::envelope(
            MessageType::Heartbeat,
            id,
            Some(&handshake.session),
            serde_json::json!({
                "sequence": sequence,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "broker_utc_offset_minutes": offset,
            }),
        )
    };

    client
        .send(heartbeat("hb-off-1", 21, serde_json::json!(330)))
        .await
        .unwrap();
    let ack = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(
        harness
            .state
            .status
            .lock()
            .unwrap()
            .broker_utc_offset_minutes,
        Some(330)
    );

    // A heartbeat without the field (older EA) clears it.
    let without_offset = heartbeat_frame("hb-off-3", Some(&handshake.session), 23);
    client.send(without_offset).await.unwrap();
    let _ = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(
        harness
            .state
            .status
            .lock()
            .unwrap()
            .broker_utc_offset_minutes,
        None
    );

    // An offset that is no 15-minute step is a malformed heartbeat: rejected
    // like a malformed market session, and never stored.
    client
        .send(heartbeat("hb-off-2", 24, serde_json::json!(7)))
        .await
        .unwrap();
    let error = client.recv(Duration::from_secs(2)).await.expect("error");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::InvalidMessage);
    assert_eq!(
        harness
            .state
            .status
            .lock()
            .unwrap()
            .broker_utc_offset_minutes,
        None
    );
}

#[tokio::test]
async fn heartbeat_with_malformed_market_session_is_rejected() {
    let (harness, mut client, handshake) = handshaken_client().await;
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-ms-bad",
            Some(&handshake.session),
            serde_json::json!({
                "sequence": 13,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "market_session": {
                    "symbol": "   ",
                    "is_open": true,
                    "trade_mode": 4,
                    "server_time_ms": 1
                }
            }),
        ))
        .await
        .unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("error frame");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::InvalidMessage);
    assert!(harness
        .state
        .status
        .lock()
        .unwrap()
        .market_session
        .is_none());
}

#[tokio::test]
async fn heartbeat_from_a_stale_session_is_ignored_without_ack() {
    let (mut client, mut stream) = direct_socket_pair().await;

    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-current".to_owned());
    let events: Arc<dyn BridgeEvents> = RecordingEvents::new();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = Inbound {
        events: &events,
        state: &state,
        adapter: &adapter,
        session_id: "session-stale",
    };
    let mut last_heartbeat = tokio::time::Instant::now();
    let liveness_before = last_heartbeat;
    let message = heartbeat_frame("hb-stale", Some("session-stale"), 41);

    let outcome = heartbeat(&mut stream, &inbound, message, &mut last_heartbeat).await;

    // A superseded session neither answers the heartbeat nor refreshes
    // liveness: the frame is silently dropped.
    assert!(matches!(outcome, InboundOutcome::Continue));
    assert_eq!(last_heartbeat, liveness_before);
    assert!(state.status.lock().unwrap().last_heartbeat.is_none());
    assert!(client.recv(Duration::from_millis(50)).await.is_none());
}

#[tokio::test]
async fn a_chart_feeds_hello_gets_the_ack_flag_and_one_feeds_request() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let mut hello = valid_hello(None);
    hello.payload["chart_feeds"] = serde_json::json!(true);
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;
    assert!(
        handshake.ack.chart_feeds,
        "the ack negotiates following every open chart's feed"
    );

    let (mut service, _) =
        bind_history_reader(&harness, &handshake.session, ServiceOffer::raw()).await;
    let (window_id, window) = read_window_request(&mut service).await;
    let snapshot = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-window",
        Some(&handshake.session),
        serde_json::json!({
            "request_id": window_id,
            "symbol": window.symbol,
            "timeframe": window.timeframe,
            "complete": true,
            "candles": [candle_json(1_000), candle_json(2_000)],
        }),
    );
    service.send(snapshot).await.unwrap();

    let frame = ea.recv(FRAME_DEADLINE).await.expect("chart feeds request");
    assert_eq!(frame.message_type, MessageType::ChartFeedsRequest);
    assert!(frame.id.starts_with("rust-chart-feeds-"));
    let request: ChartFeedsRequest =
        serde_json::from_value(frame.payload).expect("chart feeds payload");
    assert_eq!(
        request,
        ChartFeedsRequest {
            feeds: vec![ChartFeedRequest {
                symbol: window.symbol.clone(),
                timeframe: window.timeframe.clone(),
            }],
            active_symbol: Some(window.symbol),
        }
    );
}

#[tokio::test]
async fn a_watch_quotes_hello_gets_the_ack_flag_back_both_ways() {
    for offered in [true, false] {
        let harness = start_bridge_for_both_peers().await;
        let mut ea = BridgeClient::connect(harness.addr)
            .await
            .expect("connect the EA");
        let mut hello = valid_hello(None);
        hello.payload["watch_quotes"] = serde_json::json!(offered);

        let (_, ack) = handshake_ea(&mut ea, hello).await;

        assert_eq!(ack.watch_quotes, offered);
        assert_eq!(*harness.state.watch_quotes.lock().unwrap(), offered);
    }
}

#[tokio::test]
async fn a_price_frame_of_the_ea_reaches_the_window_and_keeps_the_session() {
    let harness = start_bridge_for_both_peers().await;
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");
    let mut hello = valid_hello(None);
    hello.payload["watch_quotes"] = serde_json::json!(true);
    let handshake = complete_handshake_with_hello(&mut ea, hello).await;
    *harness.state.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];

    ea.send(BridgeClient::envelope(
        MessageType::WatchQuotes,
        "watch-eurusd-1",
        Some(&handshake.session),
        serde_json::json!({
            "quotes": [{
                "symbol": "EURUSD",
                "tick": {
                    "time_ms": 1_700_000_000_000i64,
                    "bid": "1.10000",
                    "ask": "1.10020",
                    "last": "1.10010",
                },
                "chart_mode": null,
                "is_open": true,
            }],
            "unavailable": [],
        }),
    ))
    .await
    .unwrap();

    let (_, payload) = tokio::time::timeout(
        FRAME_DEADLINE,
        harness
            .events
            .first_from(0, |event, _payload| event == "watch-quotes"),
    )
    .await
    .expect("the price frame reaches the window");
    assert_eq!(payload["quotes"][0]["symbol"], "EURUSD");
    assert_eq!(
        *harness.state.current_session.lock().unwrap(),
        Some(handshake.session)
    );
}

#[tokio::test]
async fn a_new_session_clears_the_previous_watchlist_slots() {
    let harness = start_bridge_for_both_peers().await;
    *harness.state.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    *harness.state.pending_watch_quotes.lock().unwrap() = Some(WatchQuotesRequest {
        symbols: vec!["EURUSD".into()],
    });
    let mut ea = BridgeClient::connect(harness.addr)
        .await
        .expect("connect the EA");

    let _ = complete_handshake_with_hello(&mut ea, valid_hello(None)).await;

    assert!(harness.state.watched_symbols.lock().unwrap().is_empty());
    assert!(harness.state.pending_watch_quotes.lock().unwrap().is_none());
}

#[tokio::test]
async fn each_watch_quotes_command_writes_one_request_frame() {
    let (mut client, stream) = direct_socket_pair().await;
    let stream = stream.into_std().unwrap();
    let mut stream = tokio::net::TcpStream::from_std(stream).unwrap();
    let state = BridgeState::default();
    *state.current_session.lock().unwrap() = Some("session-x".to_owned());
    *state.watch_quotes.lock().unwrap() = true;
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    let symbols = vec!["EURUSD".to_owned(), "GBPUSD".to_owned()];

    for _ in 0..2 {
        watch_quotes_inner(&state, symbols.clone()).unwrap();
        flush_outbound(&mut stream, &state, &adapter, "session-x")
            .await
            .expect("flush");
        let frame = client
            .recv(Duration::from_secs(2))
            .await
            .expect("watch quotes request");
        assert_eq!(frame.message_type, MessageType::WatchQuotesRequest);
        assert!(frame.id.starts_with("rust-watch-quotes-"));
        let request: WatchQuotesRequest = serde_json::from_value(frame.payload).expect("payload");
        assert_eq!(
            request,
            WatchQuotesRequest {
                symbols: symbols.clone(),
            }
        );
    }
    assert!(
        client.recv(Duration::from_millis(20)).await.is_none(),
        "each command writes one request frame"
    );
    cleanup_journal(&journal);
}

#[tokio::test]
async fn an_ea_without_chart_feeds_still_gets_the_single_chart_feed_request() {
    let mut attached = attach_history_reader().await;
    assert!(
        !attached.handshake.ack.chart_feeds,
        "an EA without the capability does not negotiate following several feeds"
    );

    answer_window_history(&mut attached).await;
}

#[tokio::test]
async fn heartbeat_market_sessions_list_is_stored_with_the_status() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let server_time_ms = crate::test_clock::broker_morning_ms();
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-sessions-list",
            Some(&handshake.session),
            serde_json::json!({
                "sequence": 31,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "market_sessions": [
                    {
                        "symbol": "EURUSD",
                        "is_open": true,
                        "trade_mode": 4,
                        "server_time_ms": server_time_ms
                    },
                    {
                        "symbol": "GBPUSD",
                        "is_open": false,
                        "trade_mode": 4,
                        "server_time_ms": server_time_ms
                    }
                ]
            }),
        ))
        .await
        .unwrap();
    let ack = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    let status = harness
        .state
        .status
        .lock()
        .expect("bridge status mutex poisoned");
    assert!(status.market_session.is_none());
    assert_eq!(status.market_sessions.len(), 2);
    assert_eq!(status.market_sessions[0].symbol, "EURUSD");
    assert!(status.market_sessions[0].is_open);
    assert_eq!(status.market_sessions[1].symbol, "GBPUSD");
    assert!(!status.market_sessions[1].is_open);
    let json = serde_json::to_value(&*status).expect("serialize status");
    assert_eq!(json["marketSessions"].as_array().map(Vec::len), Some(2));
}

#[tokio::test]
async fn heartbeat_without_a_list_stores_its_market_session_in_the_sessions() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let server_time_ms = crate::test_clock::broker_morning_ms();
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-sessions-single",
            Some(&handshake.session),
            serde_json::json!({
                "sequence": 32,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "market_session": {
                    "symbol": "USDJPY",
                    "is_open": true,
                    "trade_mode": 4,
                    "server_time_ms": server_time_ms
                }
            }),
        ))
        .await
        .unwrap();
    let ack = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    let status = harness
        .state
        .status
        .lock()
        .expect("bridge status mutex poisoned");
    let session = status.market_session.as_ref().expect("single session");
    assert_eq!(session.symbol, "USDJPY");
    assert!(session.is_open);
    assert_eq!(status.market_sessions.len(), 1);
    assert_eq!(status.market_sessions[0].symbol, "USDJPY");
    assert!(status.market_sessions[0].is_open);
}

#[tokio::test]
async fn market_sessions_clear_when_the_session_ends() {
    let (harness, mut client, handshake) = handshaken_client().await;
    let server_time_ms = crate::test_clock::broker_morning_ms();
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-sessions-cleared",
            Some(&handshake.session),
            serde_json::json!({
                "sequence": 33,
                "terminal_connected": true,
                "account_connected": true,
                "broker_server": "Broker-Demo",
                "market_sessions": [
                    {
                        "symbol": "EURUSD",
                        "is_open": true,
                        "trade_mode": 4,
                        "server_time_ms": server_time_ms
                    }
                ]
            }),
        ))
        .await
        .unwrap();
    let ack = client.recv(Duration::from_secs(2)).await.expect("ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    assert_eq!(
        harness
            .state
            .status
            .lock()
            .expect("bridge status mutex poisoned")
            .market_sessions
            .len(),
        1
    );

    drop(client);

    assert!(
        wait_until(FRAME_DEADLINE, || {
            let status = harness
                .state
                .status
                .lock()
                .expect("bridge status mutex poisoned");
            status.market_session.is_none() && status.market_sessions.is_empty()
        })
        .await,
        "the market sessions clear when the session ends"
    );
}

#[tokio::test]
async fn flush_outbound_writes_every_open_charts_symbol_info_active_first() {
    let (mut client, stream) = direct_socket_pair().await;
    let stream = stream.into_std().unwrap();
    let mut stream = tokio::net::TcpStream::from_std(stream).unwrap();

    let state = BridgeState::default();
    let active_id = state.active_chart().chart_id.clone();
    let second_id = crate::bridge::chart_registry::ChartId::parse("second-chart")
        .expect("chart id should be valid");
    state
        .charts
        .lock()
        .unwrap()
        .show(vec![active_id.clone(), second_id], active_id)
        .expect("showing two charts should succeed");
    *state.current_session.lock().unwrap() = Some("session-two".to_owned());
    let active = state
        .for_chart(None)
        .expect("the active chart should be open");
    let background = state
        .for_chart(Some("second-chart"))
        .expect("the second chart should be open");
    *active.pending_symbol_info.lock().unwrap() = Some(SymbolInfoRequest {
        symbol: "EURUSD".to_owned(),
    });
    *background.pending_symbol_info.lock().unwrap() = Some(SymbolInfoRequest {
        symbol: "GBPUSD".to_owned(),
    });
    let journal = test_journal_path();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::open(&journal));
    adapter.session_started_for_session("session-two", true, "001234", "Broker-Demo");
    adapter.set_reconciliation_complete(true);

    flush_outbound(&mut stream, &state, &adapter, "session-two")
        .await
        .expect("flush");

    let mut symbols = Vec::new();
    let mut request_ids = Vec::new();
    for _ in 0..2 {
        let frame = client.recv(Duration::from_secs(2)).await.expect("frame");
        assert_eq!(frame.message_type, MessageType::SymbolInfoRequest);
        let request: SymbolInfoRequest =
            serde_json::from_value(frame.payload).expect("symbol info payload");
        symbols.push(request.symbol);
        request_ids.push(frame.id);
    }
    assert_eq!(symbols, vec!["EURUSD".to_owned(), "GBPUSD".to_owned()]);
    let awaited_ids = [&active, &background].map(|chart| {
        chart
            .expected_symbol_info
            .lock()
            .unwrap()
            .as_ref()
            .expect("the request is awaited")
            .0
            .clone()
    });
    assert_eq!(request_ids, awaited_ids.to_vec());
    assert!(active.pending_symbol_info.lock().unwrap().is_none());
    assert!(background.pending_symbol_info.lock().unwrap().is_none());
    cleanup_journal(&journal);
}
