//! Two open charts share one window or page request: one frame reaches the
//! history service, every waiter keeps its answer, an error reaches them all.
use super::chart_answers_tests::{
    answer_window, attach_two_chart_reader, event_payloads, WINDOW_SYNC_TIMEOUT,
};
use super::*;

const SHARED_SYMBOL: &str = "GBPUSD";
const SHARED_TIMEFRAME: &str = "M5";
const OTHER_TIMEFRAME: &str = "M15";
const PAGE_BARS: u16 = 1_000;
const PAGE_BEFORE_MS: i64 = 1_000;
const OTHER_PAGE_BEFORE_MS: i64 = 2_000;
const CANDLE_STEP_MS: i64 = 1_000;
const BOTH_CHARTS: usize = 2;
const ONE_CHART: usize = 1;

fn window_request(timeframe: &str) -> HistoryRequest {
    HistoryRequest {
        symbol: SHARED_SYMBOL.to_owned(),
        timeframe: timeframe.to_owned(),
        bars: trading_core::protocol::initial_history_bars(),
        before_ms: None,
    }
}

fn page_request(before_ms: i64) -> HistoryRequest {
    HistoryRequest {
        bars: PAGE_BARS,
        before_ms: Some(before_ms),
        ..window_request(SHARED_TIMEFRAME)
    }
}

async fn attached_charts() -> (Attached, BridgeState, BridgeState) {
    let (attached, second) = attach_two_chart_reader().await;
    let state = &attached.harness.state;
    let first = state.for_chart(None).expect("the active chart is open");
    (attached, first, second)
}

fn ask_window(chart: &BridgeState, window: HistoryRequest) {
    request_history_inner(chart, window.symbol, window.timeframe, window.bars)
        .expect("the window request is queued");
}

/// Writes the slot the page command fills: a test cannot call that command.
fn ask_page(chart: &BridgeState, page: &HistoryRequest) {
    *chart
        .pending_history_page
        .lock()
        .expect("history mutex poisoned") = Some(page.clone());
}

fn awaited_request<T: Clone>(slot: &std::sync::Mutex<Option<T>>) -> Option<T> {
    slot.lock().expect("history mutex poisoned").clone()
}

async fn published_payloads(
    attached: &Attached,
    event: &str,
    count: usize,
) -> Vec<serde_json::Value> {
    let shared = || {
        // The handshake's empty snapshot for the active chart names another symbol.
        let mut payloads = event_payloads(attached, event);
        payloads.retain(|payload| payload["symbol"] == SHARED_SYMBOL);
        payloads
    };
    assert!(
        wait_until(FRAME_DEADLINE, || shared().len() == count).await,
        "the {count} {event} events for {SHARED_SYMBOL} are published"
    );
    shared()
}

fn payload_for_chart(payloads: &[serde_json::Value], chart: &BridgeState) -> serde_json::Value {
    payloads
        .iter()
        .find(|payload| payload["chartId"].as_str() == Some(chart.chart_id.as_str()))
        .expect("the chart has its published payload")
        .clone()
}

fn payloads_for_charts(
    payloads: &[serde_json::Value],
    charts: [&BridgeState; BOTH_CHARTS],
) -> [serde_json::Value; BOTH_CHARTS] {
    charts.map(|chart| payload_for_chart(payloads, chart))
}

async fn read_page_request(attached: &mut Attached, page: &HistoryRequest) -> String {
    let frame = attached.service.recv(FRAME_DEADLINE).await;
    let written = frame.expect("the page request is written");
    assert_eq!(written.message_type, MessageType::HistoryRequest);
    let request = serde_json::from_value::<HistoryRequest>(written.payload).expect("page payload");
    assert_eq!(&request, page);
    written.id
}

/// Queues another anchor's page, which proves no extra frame was queued before it.
async fn prove_no_extra_frame_is_queued(attached: &mut Attached, chart: &BridgeState) {
    let page = page_request(OTHER_PAGE_BEFORE_MS);
    ask_page(chart, &page);
    attached.harness.state.wake_outbound();
    read_page_request(attached, &page).await;
}

async fn ask_and_read_window(
    attached: &mut Attached,
    chart: &BridgeState,
    window: &HistoryRequest,
) -> String {
    ask_window(chart, window.clone());
    attached.harness.state.wake_outbound();
    let (window_id, written) = read_window_request(&mut attached.service).await;
    assert_eq!(&written, window);
    window_id
}

async fn shared_window_on_wire(
    attached: &mut Attached,
    first: &BridgeState,
    second: &BridgeState,
    window: &HistoryRequest,
) -> String {
    ask_window(first, window.clone());
    ask_window(second, window.clone());
    attached.harness.state.wake_outbound();
    let (window_id, written) = read_window_request(&mut attached.service).await;
    assert_eq!(&written, window);
    prove_no_extra_frame_is_queued(attached, first).await;
    window_id
}

#[tokio::test]
async fn two_charts_asking_for_the_same_window_write_one_frame_and_share_its_candles() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_TIMEFRAME);

    let window_id = shared_window_on_wire(&mut attached, &first, &second, &window).await;
    answer_window(&mut attached, &window_id, SHARED_SYMBOL, SHARED_TIMEFRAME).await;

    let snapshots = published_payloads(&attached, "market-snapshot", BOTH_CHARTS).await;
    let [first_snapshot, second_snapshot] = payloads_for_charts(&snapshots, [&first, &second]);
    assert_eq!(first_snapshot["candles"], second_snapshot["candles"]);
    let candles = first_snapshot["candles"].as_array().expect("candles");
    assert!(!candles.is_empty(), "the shared answer carries candles");
    assert!(awaited_request(&first.expected_history).is_none());
    assert!(awaited_request(&second.expected_history).is_none());
}

#[tokio::test]
async fn a_chart_joining_a_window_already_on_the_wire_writes_no_second_frame() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_TIMEFRAME);

    let window_id = ask_and_read_window(&mut attached, &first, &window).await;
    ask_window(&second, window.clone());
    attached.harness.state.wake_outbound();
    // The second chart joins the frame on this flush, which must precede the asserts.
    prove_no_extra_frame_is_queued(&mut attached, &first).await;

    let expected = Some((window_id, window));
    assert_eq!(awaited_request(&first.expected_history), expected);
    assert_eq!(awaited_request(&second.expected_history), expected);
}

#[tokio::test]
async fn windows_of_one_symbol_with_another_interval_reach_only_their_chart() {
    let (mut attached, first, second) = attached_charts().await;
    let first_window = window_request(SHARED_TIMEFRAME);
    let second_window = window_request(OTHER_TIMEFRAME);

    ask_window(&first, first_window.clone());
    ask_window(&second, second_window.clone());
    attached.harness.state.wake_outbound();

    // The active chart is flushed first.
    let (first_id, written_first) = read_window_request(&mut attached.service).await;
    let (second_id, written_second) = read_window_request(&mut attached.service).await;
    assert_ne!(first_id, second_id);
    assert_eq!(written_first, first_window);
    assert_eq!(written_second, second_window);

    answer_window(&mut attached, &first_id, SHARED_SYMBOL, SHARED_TIMEFRAME).await;
    let after_first = published_payloads(&attached, "market-snapshot", ONE_CHART).await;
    let own_snapshot = payload_for_chart(&after_first, &first);
    assert_eq!(own_snapshot["timeframe"], SHARED_TIMEFRAME);

    answer_window(&mut attached, &second_id, SHARED_SYMBOL, OTHER_TIMEFRAME).await;
    let after_second = published_payloads(&attached, "market-snapshot", BOTH_CHARTS).await;
    let [first_snapshot, second_snapshot] = payloads_for_charts(&after_second, [&first, &second]);
    assert_eq!(first_snapshot["timeframe"], SHARED_TIMEFRAME);
    assert_eq!(second_snapshot["timeframe"], OTHER_TIMEFRAME);
}

#[tokio::test]
async fn two_charts_asking_for_the_same_page_write_one_frame_and_each_publishes_it() {
    let (mut attached, first, second) = attached_charts().await;
    let page = page_request(PAGE_BEFORE_MS);

    ask_page(&first, &page);
    ask_page(&second, &page);
    attached.harness.state.wake_outbound();
    let page_id = read_page_request(&mut attached, &page).await;
    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-shared-page",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": page_id,
            "before_ms": PAGE_BEFORE_MS,
            "complete": false,
            "symbol": page.symbol,
            "timeframe": page.timeframe,
            "candles": [candle_json(PAGE_BEFORE_MS - CANDLE_STEP_MS), candle_json(PAGE_BEFORE_MS)],
        }),
    );
    attached.service.send(answer).await.unwrap();

    let pages = published_payloads(&attached, "history-page", BOTH_CHARTS).await;
    for published in payloads_for_charts(&pages, [&first, &second]) {
        assert_eq!(published["symbol"], SHARED_SYMBOL);
        assert_eq!(published["timeframe"], SHARED_TIMEFRAME);
        assert_eq!(published["beforeMs"], PAGE_BEFORE_MS);
    }
    assert!(awaited_request(&first.expected_history_page).is_none());
    assert!(awaited_request(&second.expected_history_page).is_none());
    prove_no_extra_frame_is_queued(&mut attached, &first).await;
}

#[tokio::test]
async fn a_shared_window_error_reports_history_unavailable_for_both_charts() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_TIMEFRAME);

    let window_id = shared_window_on_wire(&mut attached, &first, &second, &window).await;
    let session = attached.handshake.session.clone();
    send_history_error(&mut attached, &window_id, &session, WINDOW_SYNC_TIMEOUT).await;

    let unavailable = published_payloads(&attached, "history-unavailable", BOTH_CHARTS).await;
    for published in payloads_for_charts(&unavailable, [&first, &second]) {
        assert_eq!(published["symbol"], SHARED_SYMBOL);
        assert_eq!(published["timeframe"], SHARED_TIMEFRAME);
    }
    assert!(awaited_request(&first.expected_history).is_none());
    assert!(awaited_request(&second.expected_history).is_none());
}

#[tokio::test]
async fn the_first_chart_moving_on_keeps_the_shared_window_answer_for_the_second() {
    let (mut attached, first, second) = attached_charts().await;
    let shared_window = window_request(SHARED_TIMEFRAME);

    let shared_id = shared_window_on_wire(&mut attached, &first, &second, &shared_window).await;
    let moved_window = window_request(OTHER_TIMEFRAME);
    let moved_id = ask_and_read_window(&mut attached, &first, &moved_window).await;
    assert_ne!(moved_id, shared_id);

    answer_window(&mut attached, &shared_id, SHARED_SYMBOL, SHARED_TIMEFRAME).await;
    let after_shared = published_payloads(&attached, "market-snapshot", ONE_CHART).await;
    let shared_recipient = payload_for_chart(&after_shared, &second);
    assert_eq!(shared_recipient["timeframe"], SHARED_TIMEFRAME);
    assert!(awaited_request(&second.expected_history).is_none());
    let awaiting = awaited_request(&first.expected_history).map(|(id, _)| id);
    assert_eq!(awaiting, Some(moved_id.clone()));

    answer_window(&mut attached, &moved_id, SHARED_SYMBOL, OTHER_TIMEFRAME).await;
    let after_moved = published_payloads(&attached, "market-snapshot", BOTH_CHARTS).await;
    let [moved_payload, waiting_payload] = payloads_for_charts(&after_moved, [&first, &second]);
    assert_eq!(moved_payload["timeframe"], OTHER_TIMEFRAME);
    assert_eq!(waiting_payload["timeframe"], SHARED_TIMEFRAME);
    assert!(awaited_request(&first.expected_history).is_none());
}
