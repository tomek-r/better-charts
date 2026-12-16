use super::*;

#[tokio::test]
async fn invalid_reconciliation_identity_tears_down_without_relocking_session_gate() {
    let state = BridgeState::default();
    let journal = test_journal_path();
    let safety = ExecutionSafetyState::open(&journal);
    let adapter = ExecutionAdapterState::new(safety);
    let harness = start_bridge(state, adapter).await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["account_login"] = serde_json::Value::String("x".repeat(129));
    client.send(hello).await.unwrap();

    let ack = client
        .recv(Duration::from_secs(2))
        .await
        .expect("handshake ack precedes reconciliation request");
    assert_eq!(ack.message_type, MessageType::HelloAck);
    assert!(
        wait_until(Duration::from_secs(2), || {
            harness.state.status.lock().unwrap().state == BridgeConnectionState::ProtocolError
        })
        .await
    );
    cleanup_journal(&journal);
}

#[tokio::test]
async fn valid_history_snapshot_publishes_and_enables_quotes() {
    let mut attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    let snapshot = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-1",
        Some(&session),
        serde_json::json!({
            "request_id": attached.window_id,
            "symbol": attached.window.symbol,
            "timeframe": attached.window.timeframe,
            "complete": true,
            "candles": [candle_json(1)],
        }),
    );
    attached.service.send(snapshot).await.unwrap();
    // The window is answered on the history connection, so the EA is asked on
    // its own socket to follow it.
    let feed = attached
        .ea
        .recv(FRAME_DEADLINE)
        .await
        .expect("chart feed request");
    assert_eq!(feed.message_type, MessageType::ChartFeedRequest);
    // With a market symbol in place, matching quotes are accepted and
    // published; mismatching ones are silently dropped.
    attached
        .ea
        .send(BridgeClient::envelope(
            MessageType::QuoteUpdate,
            "quote-1",
            Some(&session),
            serde_json::json!({"symbol": "GBPUSD", "time_ms": 2, "bid": "1.25", "ask": "1.26", "last": "1.255", "volume": 5, "volume_real": "0", "flags": 0} ),
        ))
        .await
        .unwrap();
    attached
        .ea
        .send(BridgeClient::envelope(
            MessageType::QuoteUpdate,
            "quote-2",
            Some(&session),
            serde_json::json!({"symbol": "EURUSD", "time_ms": 3, "bid": "1.105", "ask": "1.107", "last": "1.106", "volume": 10, "volume_real": "0", "flags": 0} ),
        ))
        .await
        .unwrap();
    // Nothing here answers on the wire, so wait for the server task's
    // observable effects: the snapshot applied, its slot cleared, and the
    // matching quote published.
    let processed = wait_until(Duration::from_secs(2), || {
        attached.harness.events.has_event("market-snapshot")
            && attached
                .harness
                .state
                .market
                .lock()
                .expect("market mutex poisoned")
                .symbol
                .as_deref()
                == Some("EURUSD")
            && attached
                .harness
                .state
                .expected_history
                .lock()
                .expect("history mutex poisoned")
                .is_none()
            && attached.harness.events.quote_count("EURUSD") == 1
    })
    .await;
    assert!(processed, "snapshot applied and matching quote published");
    assert_eq!(
        attached.harness.events.quote_count("GBPUSD"),
        0,
        "only the symbol-matching quote publishes"
    );
    // After a filled order consumes margin, MT5 can report a deficit. This
    // account observation must not tear down the session or clear its bars.
    attached
        .ea
        .send(BridgeClient::envelope(
            MessageType::AccountSnapshot,
            "account-deficit",
            Some(&session),
            serde_json::json!({
                "account_login": "001234", "broker_server": "Broker-Demo", "currency": "USD",
                "balance": "100", "equity": "99", "margin": "100", "free_margin": "-1",
                "margin_level": "99", "leverage": 100, "margin_mode": 0,
                "trade_allowed": true, "expert_allowed": true
            }),
        ))
        .await
        .unwrap();
    assert!(
        wait_until(Duration::from_secs(2), || {
            attached
                .harness
                .state
                .account
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|account| account.free_margin == "-1")
        })
        .await
    );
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
    assert_eq!(
        attached.harness.state.market.lock().unwrap().candles.len(),
        1
    );
    attached.ea.send(BridgeClient::envelope(
        MessageType::Heartbeat, "heartbeat-after-deficit", Some(&session),
        serde_json::json!({"sequence": 1, "terminal_connected": true, "account_connected": true, "broker_server": "Broker-Demo"}),
    )).await.unwrap();
    assert_eq!(
        attached
            .ea
            .recv(Duration::from_secs(2))
            .await
            .unwrap()
            .message_type,
        MessageType::HeartbeatAck
    );
}

#[tokio::test]
async fn stale_history_snapshot_is_ignored_without_closing() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    let session = handshake.session.clone();
    // The snapshot answers a request id the server never sent: stale.
    client
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-1",
            Some(&session),
            serde_json::json!({
                "request_id": "rust-history-not-sent",
                "symbol": "EURUSD",
                "timeframe": "M1",
                "complete": true,
                "candles": []
            }),
        ))
        .await
        .unwrap();
    // Nothing is published and the connection must still accept heartbeats.
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-1",
            Some(&session),
            serde_json::json!({"sequence": 1, "terminal_connected": true, "account_connected": true, "broker_server": "Broker-Demo"}),
        ))
        .await
        .unwrap();
    let ack = client
        .recv(Duration::from_secs(2))
        .await
        .expect("still alive after stale snapshot");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
    // Receiving the ack proves the server already processed the stale
    // snapshot (connection data is in-order). The handshake publishes one
    // default market snapshot, so assert on content, not presence: the stale
    // answer must not have filled in a symbol.
    assert!(harness
        .events
        .events()
        .iter()
        .filter(|(event, _)| event == "market-snapshot")
        .all(|(_, payload)| payload["symbol"].is_null()));
}

#[tokio::test]
async fn handshake_success_establishes_session() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let handshake = complete_handshake(&mut client, &harness).await;
    assert_eq!(
        handshake.transfer_limits,
        trading_core::protocol::TransferLimits::default()
    );
    let session = handshake.session.clone();
    assert!(!session.is_empty());
    assert!(harness.events.has_event("bridge-status"));
    assert!(
        harness
            .state
            .status
            .lock()
            .expect("status mutex poisoned")
            .terminal
            .as_deref()
            == Some("terminal-1")
    );
    // The connection stays alive: a heartbeat round-trips.
    client
        .send(BridgeClient::envelope(
            MessageType::Heartbeat,
            "hb-1",
            Some(&session),
            serde_json::json!({"sequence": 1, "terminal_connected": true, "account_connected": true, "broker_server": "Broker-Demo"}),
        ))
        .await
        .unwrap();
    let ack = client
        .recv(Duration::from_secs(2))
        .await
        .expect("heartbeat ack");
    assert_eq!(ack.message_type, MessageType::HeartbeatAck);
}

#[tokio::test]
async fn session_mismatch_closes_connection() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let _ = complete_handshake(&mut client, &harness).await;
    // Data for a different session is a protocol error, not a stale drop.
    client
        .send(BridgeClient::envelope(
            MessageType::QuoteUpdate,
            "quote-1",
            Some("someone-else"),
            serde_json::json!({"symbol": "EURUSD", "time_ms": 1, "bid": "1.1", "ask": "1.11", "last": "1.1", "volume": 0, "volume_real": "0", "flags": 0} ),
        ))
        .await
        .unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("session mismatch error");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::SessionMismatch);
    assert!(harness
        .state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none());
}

#[tokio::test]
async fn handshake_rejects_token_mismatch() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut envelope = valid_hello(None);
    *envelope.payload.get_mut("token").unwrap() = serde_json::json!("wrong-token");
    client.send(envelope).await.unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("auth failure");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::AuthFailed);
    assert!(!payload.retryable);
}

#[tokio::test]
async fn handshake_rejects_unsupported_version() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut envelope = valid_hello(None);
    envelope.v = 999;
    client.send(envelope).await.unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("version error frame");
    assert_eq!(error.message_type, MessageType::Error);
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::UnsupportedVersion);
    assert!(!payload.retryable);
    // The server closes the connection afterwards.
    assert!(client.recv(Duration::from_secs(1)).await.is_none());
}

#[tokio::test]
async fn handshake_requires_hello() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    // A quote update cannot precede the handshake.
    client
        .send(BridgeClient::envelope(
            MessageType::QuoteUpdate,
            "quote-1",
            None,
            serde_json::json!({"symbol": "EURUSD", "time_ms": 1, "bid": "1.1", "ask": "1.11", "last": "1.1", "volume": 0, "volume_real": "0", "flags": 0} ),
        ))
        .await
        .unwrap();
    let error = client
        .recv(Duration::from_secs(2))
        .await
        .expect("handshake required error");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::HandshakeRequired);
    assert!(!payload.retryable);
    assert!(harness
        .events
        .events()
        .iter()
        .any(|(event, _)| event == "bridge-status"));
}

#[tokio::test]
async fn invalid_window_snapshot_closes_only_the_history_connection() {
    let mut attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    // Answer the chart's window with a different symbol: valid framing,
    // invalid semantics.
    let snapshot = serde_json::json!({
        "request_id": attached.window_id,
        "symbol": "GBPUSD",
        "timeframe": attached.window.timeframe,
        "complete": true,
        "candles": []
    });
    attached
        .service
        .send(BridgeClient::envelope(
            MessageType::HistorySnapshot,
            "snap-1",
            Some(&session),
            snapshot,
        ))
        .await
        .unwrap();
    let error = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("invalid message error");
    let payload: ErrorPayload = serde_json::from_value(error.payload).unwrap();
    assert_eq!(payload.code, ErrorCode::InvalidMessage);
    assert!(
        attached.service.recv(CLOSED_DEADLINE).await.is_none(),
        "the history connection closes after a bad window answer"
    );
    assert_eq!(
        attached
            .harness
            .state
            .current_session
            .lock()
            .expect("session mutex poisoned")
            .as_deref(),
        Some(attached.handshake.session.as_str())
    );
    assert!(
        wait_until(FRAME_DEADLINE, || {
            attached
                .harness
                .state
                .pending_history
                .lock()
                .expect("history mutex poisoned")
                .is_some()
        })
        .await,
        "the awaited window is handed back for the next history reader"
    );
}

#[tokio::test]
async fn handshake_publishes_peer_timeframes() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["supported_timeframes"] = serde_json::json!(["MN1", "M2", "M1"]);
    complete_handshake_with_hello(&mut client, hello).await;
    assert_eq!(
        harness.state.status.lock().unwrap().supported_timeframes,
        ["M1", "M2", "MN1"]
    );
    assert!(harness.events.events().iter().any(|(event, payload)| {
        event == "bridge-status"
            && payload["supportedTimeframes"] == serde_json::json!(["M1", "M2", "MN1"])
    }));
}

#[tokio::test]
async fn handshake_rejects_invalid_timeframe_capabilities() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["supported_timeframes"] = serde_json::json!(["M1", "M7"]);
    client.send(hello).await.unwrap();
    let reply = client.recv(Duration::from_secs(2)).await.unwrap();
    assert_eq!(reply.message_type, MessageType::Error);
    assert_eq!(reply.payload["code"], "INVALID_MESSAGE");
    assert!(harness.state.current_session.lock().unwrap().is_none());
}

#[tokio::test]
async fn handshake_requires_timeframe_capabilities() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello
        .payload
        .as_object_mut()
        .unwrap()
        .remove("supported_timeframes");
    client.send(hello).await.unwrap();
    let reply = client.recv(Duration::from_secs(2)).await.unwrap();
    assert_eq!(reply.message_type, MessageType::Error);
    let message = "MT5 bridge sent an invalid connection handshake. Recompile and reattach BetterChartsBridge in MT5.";
    assert_eq!(reply.payload["message"], message);
    assert!(
        wait_until(Duration::from_secs(1), || {
            harness.state.status.lock().unwrap().message.as_deref() == Some(message)
        })
        .await
    );
    assert!(harness.state.current_session.lock().unwrap().is_none());
}

#[tokio::test]
async fn malformed_handshake_has_actionable_copy_without_echoing_payload_values() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["terminal_build"] = serde_json::json!("private-value");
    client.send(hello).await.unwrap();
    let reply = client.recv(Duration::from_secs(2)).await.unwrap();
    assert_eq!(reply.message_type, MessageType::Error);
    assert_eq!(reply.payload["message"], "MT5 bridge sent an invalid connection handshake. Recompile and reattach BetterChartsBridge in MT5.");
    assert!(harness.state.current_session.lock().unwrap().is_none());
}

#[tokio::test]
async fn older_ea_reports_required_and_installed_versions_before_schema_validation() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["expert_version"] = serde_json::json!("0.6.0");
    hello
        .payload
        .as_object_mut()
        .unwrap()
        .remove("supported_timeframes");
    client.send(hello).await.unwrap();
    let reply = client.recv(Duration::from_secs(2)).await.unwrap();
    let message = format!("App requires MT5 bridge version {}, but installed bridge version is 0.6.0. Update and reattach BetterChartsBridge in MT5.", trading_core::protocol::expert_adviser_version());
    assert_eq!(reply.payload["code"], "UNSUPPORTED_VERSION");
    assert_eq!(reply.payload["message"], message);
    assert!(
        wait_until(Duration::from_secs(1), || {
            harness.state.status.lock().unwrap().message.as_deref() == Some(message.as_str())
        })
        .await
    );
    assert!(harness.state.current_session.lock().unwrap().is_none());
}

/// What a refused handshake left behind: the status the UI reads through the
/// `get_bridge_status` view and the last `bridge-status` payload it received.
struct RefusedHandshake {
    status: BridgeStatus,
    event: serde_json::Value,
}

/// Refuses `hello` after `mutate` edits its payload, and waits until the
/// refusal is published.
async fn refused_handshake(
    mutate: impl FnOnce(&mut serde_json::Map<String, serde_json::Value>),
) -> RefusedHandshake {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    let mut hello = valid_hello(None);
    mutate(hello.payload.as_object_mut().unwrap());
    client.send(hello).await.unwrap();
    let reply = client.recv(Duration::from_secs(2)).await.unwrap();
    assert_eq!(reply.message_type, MessageType::Error);
    let message = reply.payload["message"].as_str().unwrap().to_owned();
    assert!(
        wait_until(Duration::from_secs(1), || {
            harness.state.status.lock().unwrap().message.as_deref() == Some(message.as_str())
        })
        .await,
        "the refusal reaches the UI"
    );
    let status = harness.state.status.lock().unwrap().clone();
    let event = harness
        .events
        .events()
        .into_iter()
        .rev()
        .find(|(name, _)| name == "bridge-status")
        .map(|(_, payload)| payload)
        .expect("a refusal publishes the bridge status");
    RefusedHandshake { status, event }
}

#[tokio::test]
async fn outdated_ea_is_flagged_as_an_outdated_component() {
    let refused = refused_handshake(|payload| {
        payload.insert("expert_version".into(), serde_json::json!("0.6.0"));
    })
    .await;
    assert!(refused.status.component_outdated);
    assert_eq!(refused.event["componentOutdated"], true);
    assert_eq!(refused.event["tokenMismatch"], false);
    assert!(refused.event["message"]
        .as_str()
        .unwrap()
        .starts_with("App requires MT5 bridge version"));
}

#[tokio::test]
async fn other_refusals_are_not_flagged_as_an_outdated_component() {
    let refused = refused_handshake(|payload| {
        payload.insert("token".into(), serde_json::json!("wrong-token"));
    })
    .await;
    assert!(!refused.status.component_outdated);
    assert_eq!(refused.event["componentOutdated"], false);
    assert_eq!(refused.event["message"], "authentication failed");
}

#[tokio::test]
async fn token_mismatch_is_flagged_as_a_token_mismatch() {
    let refused = refused_handshake(|payload| {
        payload.insert("token".into(), serde_json::json!("wrong-token"));
    })
    .await;
    assert!(refused.status.token_mismatch);
    assert_eq!(refused.event["tokenMismatch"], true);
    assert_eq!(refused.event["componentOutdated"], false);
}

#[tokio::test]
async fn a_later_valid_handshake_clears_the_outdated_flag() {
    let state = BridgeState::default();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let refusing = start_bridge(state.clone(), adapter.clone()).await;
    let mut client = BridgeClient::connect(refusing.addr).await.unwrap();
    let mut hello = valid_hello(None);
    hello.payload["expert_version"] = serde_json::json!("0.6.0");
    client.send(hello).await.unwrap();
    assert!(client.recv(Duration::from_secs(2)).await.is_some());
    assert!(
        wait_until(Duration::from_secs(2), || {
            state.status.lock().unwrap().component_outdated
        })
        .await,
        "the flag is published with the refusal"
    );

    // The next connection presents the required versions: the flag must not
    // outlive the refusal that set it.
    let accepting = start_bridge(state.clone(), adapter).await;
    let mut client = BridgeClient::connect(accepting.addr).await.unwrap();
    complete_handshake(&mut client, &accepting).await;
    let status = state.status.lock().unwrap().clone();
    assert_eq!(status.state, BridgeConnectionState::Connected);
    assert_eq!(status.message, None);
    assert!(!status.component_outdated);
    assert!(!status.token_mismatch);
}
