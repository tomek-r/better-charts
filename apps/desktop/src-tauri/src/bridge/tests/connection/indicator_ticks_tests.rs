//! The desktop indicator ticks route end to end: the raw page it writes, the
//! `indicator-ticks` event it publishes, its own answer next to a tick profile
//! page, the latest request per key, the correlated error and the symbol guard.
use super::*;
use trading_core::volume_profile::RowLayout;

pub(super) const WAIT: Duration = Duration::from_secs(2);

/// What the history reader says about a ticks page it could not synchronize.
pub(super) const TICKS_SYNC_TIMEOUT: &str = "tick history synchronization timed out";

/// One tick as the history reader writes it, with distinguishable quotes.
pub(super) fn tick_json(time_ms: i64, bid: &str, ask: &str) -> serde_json::Value {
    serde_json::json!({
        "time_ms": time_ms,
        "bid": bid,
        "ask": ask,
        "last": "0",
        "volume": 0,
        "volume_real": "0",
        "flags": 6
    })
}

/// Shows `symbol` on the chart the way a window snapshot does, without paging
/// candles this route never reads.
pub(super) fn show_chart_symbol(harness: &BridgeHarness, symbol: &str) {
    *harness.state.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(symbol.into()),
        timeframe: Some("M1".into()),
        complete: true,
        candles: Vec::new(),
    };
}

/// Every `indicator-ticks` payload emitted so far, in emission order.
pub(super) fn ticks_events(harness: &BridgeHarness) -> Vec<serde_json::Value> {
    harness
        .events
        .events()
        .into_iter()
        .filter(|(event, _)| event == "indicator-ticks")
        .map(|(_, payload)| payload)
        .collect()
}

/// Reads the one ticks page the history connection wrote and asserts what the
/// route promises of it.
pub(super) async fn read_ticks_page(service: &mut BridgeClient) -> (String, TickHistoryRequest) {
    let page = service.recv(WAIT).await.expect("ticks page on the wire");
    assert_eq!(page.message_type, MessageType::TickHistoryRequest);
    assert!(page.id.starts_with("rust-indicator-ticks-"));
    assert!(
        page.payload.get("price_counts").is_none(),
        "the route never asks for price counts"
    );
    let request: TickHistoryRequest = serde_json::from_value(page.payload).expect("page payload");
    (page.id, request)
}

/// Queues one ticks read of `EURUSD` on `chart` through the command, and reads
/// the page the history connection wrote for it.
pub(super) async fn write_ticks_page(
    chart: &BridgeState,
    service: &mut BridgeClient,
    key: &str,
    from_ms: i64,
    to_ms: i64,
    max_ticks: u32,
) -> (String, TickHistoryRequest) {
    request_indicator_ticks_inner(
        chart,
        key.to_owned(),
        "EURUSD".into(),
        from_ms,
        to_ms,
        max_ticks,
    )
    .expect("ticks queued");
    read_ticks_page(service).await
}

/// Whether the history reader reports a ticks page synchronized.
#[derive(Clone, Copy)]
pub(super) enum TicksSynchronization {
    Synchronized,
    Unsynchronized,
}

/// Answers a ticks page the way the history reader 1.008 does: synchronized.
pub(super) async fn send_ticks_snapshot(
    service: &mut BridgeClient,
    session: &str,
    request_id: &str,
    request: &TickHistoryRequest,
    complete: bool,
    ticks: Vec<serde_json::Value>,
) {
    send_ticks_snapshot_as(
        service,
        session,
        request_id,
        request,
        complete,
        ticks,
        TicksSynchronization::Synchronized,
    )
    .await;
}

/// Answers a ticks page while reporting whether it is synchronized.
pub(super) async fn send_ticks_snapshot_as(
    service: &mut BridgeClient,
    session: &str,
    request_id: &str,
    request: &TickHistoryRequest,
    complete: bool,
    ticks: Vec<serde_json::Value>,
    synchronization: TicksSynchronization,
) {
    let synchronized = matches!(synchronization, TicksSynchronization::Synchronized);
    service
        .send(BridgeClient::envelope(
            MessageType::TickHistorySnapshot,
            "snap-ticks",
            Some(session),
            serde_json::json!({
                "request_id": request_id,
                "symbol": request.symbol,
                "from_ms": request.from_ms,
                "to_ms": request.to_ms,
                "tick_size": "0.1",
                "complete": complete,
                "synchronized": synchronized,
                "ticks": ticks,
            }),
        ))
        .await
        .unwrap();
}

/// A history reader attached to the default session, its chart showing
/// `EURUSD`, plus the session its history connection serves.
async fn attach_with_eurusd_chart() -> (Attached, String) {
    let attached = attach_history_reader().await;
    let session = attached.handshake.session.clone();
    show_chart_symbol(&attached.harness, "EURUSD");
    (attached, session)
}

/// The `volume-100` ticks page of `[1_000, 2_000)` asking for at most 500
/// ticks: the page a test queued on its attached history reader.
struct VolumeTicksPage {
    attached: Attached,
    session: String,
    request_id: String,
    request: TickHistoryRequest,
}

/// Attaches a history reader showing `EURUSD` on its chart and queues the
/// `volume-100` ticks page on it.
async fn queue_volume_ticks_page() -> VolumeTicksPage {
    let (mut attached, session) = attach_with_eurusd_chart().await;
    let (request_id, request) = write_ticks_page(
        &attached.harness.state,
        &mut attached.service,
        "volume-100",
        1_000,
        2_000,
        500,
    )
    .await;
    VolumeTicksPage {
        attached,
        session,
        request_id,
        request,
    }
}

/// Answers the awaited tick profile page with one candle and waits for the
/// `tick-profile` event it publishes.
async fn answer_tick_profile_page(
    attached: &mut Attached,
    request_id: &str,
    request: &TickHistoryRequest,
) {
    send_ticks_snapshot(
        &mut attached.service,
        &attached.handshake.session,
        request_id,
        request,
        true,
        vec![tick_json(500, "25001.0", "25001.2")],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached.harness.events.has_event("tick-profile")).await,
        "the profile page must still be published"
    );
}

#[tokio::test]
async fn ticks_page_is_written_with_its_range_and_published_on_its_own_event() {
    let VolumeTicksPage {
        mut attached,
        session,
        request_id,
        request,
    } = queue_volume_ticks_page().await;
    assert_eq!(request.symbol, "EURUSD");
    assert_eq!(request.from_ms, 1_000);
    assert_eq!(request.to_ms, 2_000);
    assert_eq!(request.max_ticks, 500);

    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        true,
        vec![
            tick_json(1_100, "25000.1", "25000.3"),
            tick_json(1_900, "25000.4", "25000.6"),
        ],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the ticks must be published"
    );
    let page = emitted(&attached.harness, "indicator-ticks");
    assert_eq!(
        page["chartId"],
        attached.harness.state.chart_id.as_str(),
        "the page names the chart that asked for it"
    );
    assert_eq!(page["key"], "volume-100");
    assert_eq!(page["symbol"], "EURUSD");
    assert_eq!(page["fromMs"], 1_000);
    assert_eq!(page["toMs"], 2_000);
    assert_eq!(page["complete"], true);
    assert_eq!(
        page["ticks"].as_array().expect("ticks array").len(),
        2,
        "every tick of the page is published"
    );
    // Prices stay the decimal strings the wire carries.
    assert_eq!(page["ticks"][0]["timeMs"], 1_100);
    assert_eq!(page["ticks"][0]["bid"], "25000.1");
    assert_eq!(page["ticks"][0]["ask"], "25000.3");
    assert_eq!(page["ticks"][0]["last"], "0");
    assert_eq!(page["ticks"][0]["volume"], 0);
    assert!(page["ticks"][0].get("volumeReal").is_none());
    // The tick's MT5 flags ride along so tick charts can tell a buy from a sell.
    assert_eq!(page["ticks"][0]["flags"], 6);

    // A ticks read is neither a profile page nor a profile event.
    assert!(!attached.harness.events.has_event("tick-profile"));
    assert!(!attached.harness.events.has_event("tick-profile-progress"));
    let state = &attached.harness.state;
    assert!(state.pending_tick_profile.lock().unwrap().is_none());
    assert!(state.expected_tick_profile.lock().unwrap().is_none());
    assert!(state.tick_controller.lock().unwrap().active.is_none());
    assert!(ticks_slots(state).take_only_awaited(&request_id).is_none());
}

#[tokio::test]
async fn a_tick_profile_page_waits_while_an_indicator_ticks_page_is_awaited() {
    let VolumeTicksPage {
        mut attached,
        session,
        request_id: ticks_id,
        request: ticks_request,
    } = queue_volume_ticks_page().await;

    // The profile asks for its own page while the ticks page awaits its answer:
    // the history connection serves one tick request at a time, so the profile's
    // page stays pending instead of cancelling the ticks read.
    request_tick_profile_inner(
        &attached.harness.state,
        "EURUSD".into(),
        100,
        1_000,
        RowLayout::default(),
        70,
    )
    .expect("profile queued");
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "no profile page may go out while the ticks page is awaited"
    );
    assert!(attached
        .harness
        .state
        .pending_tick_profile
        .lock()
        .unwrap()
        .is_some());

    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &ticks_id,
        &ticks_request,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the ticks page must be published"
    );

    let profile_page = attached
        .service
        .recv(WAIT)
        .await
        .expect("the profile page follows the ticks answer");
    assert_eq!(profile_page.message_type, MessageType::TickHistoryRequest);
    assert!(profile_page.id.starts_with("rust-ticks-"));
    let profile_request: TickHistoryRequest =
        serde_json::from_value(profile_page.payload).expect("profile payload");
    assert_eq!(profile_request.from_ms, 100);
    assert_eq!(profile_request.to_ms, 1_000);

    answer_tick_profile_page(&mut attached, &profile_page.id, &profile_request).await;

    let ticks = emitted(&attached.harness, "indicator-ticks");
    assert_eq!(ticks["key"], "volume-100");
    assert_eq!(ticks["ticks"][0]["bid"], "25000.1");
    let profile = emitted(&attached.harness, "tick-profile");
    assert_eq!(profile["fromMs"], 100);
    assert_eq!(profile["endMs"], 1_000);
    assert_live_session(&attached, &session);
}

#[tokio::test]
async fn indicator_ticks_wait_while_a_tick_profile_page_is_awaited() {
    let (mut attached, session) = attach_with_eurusd_chart().await;

    // The tick profile's own page owns the history connection's one tick slot first.
    request_tick_profile_inner(
        &attached.harness.state,
        "EURUSD".into(),
        100,
        1_000,
        RowLayout::default(),
        70,
    )
    .expect("profile queued");
    let profile_page = attached
        .service
        .recv(WAIT)
        .await
        .expect("profile page on the wire");
    assert_eq!(profile_page.message_type, MessageType::TickHistoryRequest);
    assert!(profile_page.id.starts_with("rust-ticks-"));
    let profile_request: TickHistoryRequest =
        serde_json::from_value(profile_page.payload).expect("profile payload");

    request_indicator_ticks_inner(
        &attached.harness.state,
        "volume-100".into(),
        "EURUSD".into(),
        1_000,
        2_000,
        500,
    )
    .expect("ticks queued");
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "no ticks page may go out while the profile page is awaited"
    );
    assert!(!ticks_slots(&attached.harness.state).is_awaited());

    answer_tick_profile_page(&mut attached, &profile_page.id, &profile_request).await;

    let ticks_page = attached
        .service
        .recv(WAIT)
        .await
        .expect("the ticks page follows the profile answer");
    assert_eq!(ticks_page.message_type, MessageType::TickHistoryRequest);
    assert!(ticks_page.id.starts_with("rust-indicator-ticks-"));
    let ticks_request: TickHistoryRequest =
        serde_json::from_value(ticks_page.payload).expect("ticks payload");
    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &ticks_page.id,
        &ticks_request,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the queued ticks page must still be published"
    );
    assert_eq!(
        emitted(&attached.harness, "indicator-ticks")["key"],
        "volume-100"
    );
}

#[tokio::test]
async fn two_queued_keys_go_out_one_at_a_time_and_answer_under_their_own_key() {
    let (mut attached, session) = attach_with_eurusd_chart().await;

    // Two callers ask at once; the history connection serves one tick request at
    // a time, so only the oldest is written.
    request_indicator_ticks_inner(
        &attached.harness.state,
        "atr-14".into(),
        "EURUSD".into(),
        1_000,
        2_000,
        500,
    )
    .expect("first ticks queued");
    request_indicator_ticks_inner(
        &attached.harness.state,
        "sar-3".into(),
        "EURUSD".into(),
        3_000,
        4_000,
        400,
    )
    .expect("second ticks queued");

    let first = attached
        .service
        .recv(WAIT)
        .await
        .expect("the oldest page on the wire");
    assert_eq!(first.message_type, MessageType::TickHistoryRequest);
    assert!(first.id.starts_with("rust-indicator-ticks-"));
    let first_request: TickHistoryRequest =
        serde_json::from_value(first.payload).expect("first payload");
    assert_eq!(first_request.from_ms, 1_000);

    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "the second page waits for the first answer"
    );

    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &first.id,
        &first_request,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the first page must be published"
    );

    let second = attached
        .service
        .recv(WAIT)
        .await
        .expect("the second page follows the first answer");
    assert_eq!(second.message_type, MessageType::TickHistoryRequest);
    assert!(second.id.starts_with("rust-indicator-ticks-"));
    assert_ne!(second.id, first.id, "one id per request");
    let second_request: TickHistoryRequest =
        serde_json::from_value(second.payload).expect("second payload");
    assert_eq!(second_request.from_ms, 3_000);

    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &second.id,
        &second_request,
        false,
        vec![tick_json(3_500, "25002.0", "25002.2")],
    )
    .await;

    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 2).await,
        "both pages must be published"
    );
    let pages = ticks_events(&attached.harness);
    assert_eq!(pages[0]["key"], "atr-14");
    assert_eq!(pages[0]["fromMs"], 1_000);
    assert_eq!(pages[1]["key"], "sar-3");
    assert_eq!(pages[1]["complete"], false);
}

#[tokio::test]
async fn a_second_request_for_one_key_drops_the_first_response() {
    let (mut attached, session) = attach_with_eurusd_chart().await;

    let replaced = write_ticks_page(
        &attached.harness.state,
        &mut attached.service,
        "volume-100",
        1_000,
        2_000,
        500,
    )
    .await;
    let current = write_ticks_page(
        &attached.harness.state,
        &mut attached.service,
        "volume-100",
        3_000,
        4_000,
        500,
    )
    .await;

    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &replaced.0,
        &replaced.1,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &current.0,
        &current.1,
        true,
        vec![tick_json(3_500, "25002.0", "25002.2")],
    )
    .await;

    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the newest request must be published"
    );
    let published = ticks_events(&attached.harness);
    assert_eq!(published.len(), 1, "the replaced response is ignored");
    assert_eq!(published[0]["fromMs"], 3_000);
    assert_eq!(
        published[0]["ticks"][0]["timeMs"], 3_500,
        "the newest request's ticks are the ones published"
    );
}

#[tokio::test]
async fn correlated_ticks_error_reports_unavailable_and_keeps_the_session() {
    let VolumeTicksPage {
        mut attached,
        session,
        request_id,
        ..
    } = queue_volume_ticks_page().await;

    send_history_error(&mut attached, &request_id, &session, TICKS_SYNC_TIMEOUT).await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks-unavailable"))
        .await,
        "the failed page must be reported"
    );
    let unavailable = emitted(&attached.harness, "indicator-ticks-unavailable");
    assert_eq!(
        unavailable["chartId"],
        attached.harness.state.chart_id.as_str(),
        "the failure names the chart that asked for it"
    );
    assert_eq!(unavailable["key"], "volume-100");
    assert_eq!(unavailable["symbol"], "EURUSD");
    assert_eq!(unavailable["message"], TICKS_SYNC_TIMEOUT);
    assert!(!attached.harness.events.has_event("indicator-ticks"));
    assert!(!attached.harness.events.has_event("tick-profile-error"));

    // The EA session and the tick profile's slots stay as they were.
    assert_ea_session_alive(&mut attached, "hb-ticks", 1).await;
    assert!(ticks_slots(&attached.harness.state)
        .take_only_awaited(&request_id)
        .is_none());
}

#[tokio::test]
async fn a_stale_ticks_error_is_ignored() {
    let VolumeTicksPage {
        mut attached,
        session,
        request_id,
        request,
    } = queue_volume_ticks_page().await;
    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks"))
        .await,
        "the page must be published"
    );

    send_history_error(&mut attached, &request_id, &session, "late failure").await;
    // The history connection is in-order: a heartbeat ack that follows proves the
    // stale error was already dispatched (and ignored) when nothing was reported.
    ack_history_heartbeat(&mut attached, "hb-ticks-stale", 1).await;
    assert!(!attached
        .harness
        .events
        .has_event("indicator-ticks-unavailable"));
    // The EA session it was served for is untouched.
    ack_ea_heartbeat(&mut attached, "hb-ticks-stale-ea", 2).await;
}

#[tokio::test]
async fn ticks_request_for_another_symbol_is_refused() {
    let harness = default_harness().await;
    let mut client = BridgeClient::connect(harness.addr).await.unwrap();
    complete_handshake(&mut client, &harness).await;
    show_chart_symbol(&harness, "EURUSD");

    assert_eq!(
        request_indicator_ticks_inner(
            &harness.state,
            "volume-100".into(),
            "GBPUSD".into(),
            1_000,
            2_000,
            500,
        ),
        Err("symbol is not the chart's symbol".to_owned())
    );
    assert!(ticks_slots(&harness.state)
        .claim_next(&harness.state.next_request_id, std::time::Instant::now())
        .is_none());
}

#[tokio::test]
async fn symbol_change_drops_the_ticks_in_flight() {
    let VolumeTicksPage {
        mut attached,
        session,
        request_id,
        request,
    } = queue_volume_ticks_page().await;

    publish_gbp_chart(&attached.harness, &session);
    send_ticks_snapshot(
        &mut attached.service,
        &session,
        &request_id,
        &request,
        true,
        vec![tick_json(1_500, "25000.1", "25000.3")],
    )
    .await;
    // The history connection is in-order: a heartbeat ack that follows proves
    // the ticks snapshot was already dispatched (and ignored) when nothing was
    // published.
    ack_history_heartbeat(&mut attached, "hb-ticks-symbol", 1).await;
    assert!(
        !attached.harness.events.has_event("indicator-ticks"),
        "ticks for the previous symbol must not be published"
    );
    // The EA session the ticks were served for is untouched.
    ack_ea_heartbeat(&mut attached, "hb-ticks-symbol-ea", 2).await;
}
