//! Two open charts share one history request when they wait for the same
//! window or the same older page: one frame reaches the history service, every
//! waiting chart keeps its answer and an error reaches them all.
use super::chart_answers_tests::{
    answer_window, attach_two_chart_reader, event_payloads, WINDOW_SYNC_TIMEOUT,
};
use super::*;

/// The symbol both charts read in these tests.
const SHARED_SYMBOL: &str = "GBPUSD";

/// The interval of the shared window and page.
const SHARED_TIMEFRAME: &str = "M5";

/// The other interval a chart asks for while the symbol stays the same.
const OTHER_TIMEFRAME: &str = "M15";

/// The bars both charts ask for in an older page.
const PAGE_BARS: u16 = 1_000;

/// The instant the shared older page ends before.
const PAGE_BEFORE_MS: i64 = 1_000;

/// The instant the page that proves no extra frame was queued ends before.
const OTHER_PAGE_BEFORE_MS: i64 = 2_000;

/// The distance of the first candle of an answered page from its anchor.
const PAGE_CANDLE_STEP_MS: i64 = 1_000;

/// How many open charts share a read in these tests.
const SHARED_CHART_COUNT: usize = 2;

/// How many open charts receive the answer to one chart's own window.
const OWN_CHART_COUNT: usize = 1;

/// The newest window `symbol` shows in `timeframe`.
fn window_request(symbol: &str, timeframe: &str) -> HistoryRequest {
    HistoryRequest {
        symbol: symbol.to_owned(),
        timeframe: timeframe.to_owned(),
        bars: trading_core::protocol::initial_history_bars(),
        before_ms: None,
    }
}

/// The older page `symbol` shows in `timeframe` before `before_ms`.
fn page_request(symbol: &str, timeframe: &str, before_ms: i64) -> HistoryRequest {
    HistoryRequest {
        symbol: symbol.to_owned(),
        timeframe: timeframe.to_owned(),
        bars: PAGE_BARS,
        before_ms: Some(before_ms),
    }
}

/// Two open charts with a history reader attached and the active first chart's handle.
async fn attached_charts() -> (Attached, BridgeState, BridgeState) {
    let (attached, second) = attach_two_chart_reader().await;
    let first = attached
        .harness
        .state
        .for_chart(None)
        .expect("the active chart is open");
    (attached, first, second)
}

/// Asks `chart` for the newest `request` on the history service.
fn ask_window(chart: &BridgeState, request: HistoryRequest) {
    request_history_inner(chart, request.symbol, request.timeframe, request.bars)
        .expect("the window request is queued");
}

/// Queues the older `page` in `chart`'s slot the way the page command does. The
/// command cannot be called from a test, so this writes the slot it fills; the
/// caller wakes the host to flush it.
fn ask_page(chart: &BridgeState, page: HistoryRequest) {
    *chart
        .pending_history_page
        .lock()
        .expect("history mutex poisoned") = Some(page);
}

/// The request `slot` holds while its chart awaits an answer.
fn awaited_request(
    slot: &std::sync::Mutex<Option<(String, HistoryRequest)>>,
) -> Option<(String, HistoryRequest)> {
    slot.lock().expect("history mutex poisoned").clone()
}

/// The `event` payloads that name `SHARED_SYMBOL`.
fn shared_symbol_payloads(attached: &Attached, event: &str) -> Vec<serde_json::Value> {
    event_payloads(attached, event)
        .into_iter()
        .filter(|payload| payload["symbol"].as_str() == Some(SHARED_SYMBOL))
        .collect()
}

/// Waits until the harness has published `count` events named `event` for
/// `SHARED_SYMBOL` and returns those payloads. The handshake publishes an empty
/// market snapshot for the active chart before the test starts, so payloads
/// naming another symbol are that reset rather than an answer waited for here.
async fn published_payloads(
    attached: &Attached,
    event: &str,
    count: usize,
) -> Vec<serde_json::Value> {
    assert!(
        wait_until(FRAME_DEADLINE, || {
            shared_symbol_payloads(attached, event).len() == count
        })
        .await,
        "the {count} {event} events for {SHARED_SYMBOL} are published"
    );
    shared_symbol_payloads(attached, event)
}

/// The payload `payloads` holds for `chart`, which must be there.
fn payload_for_chart<'a>(
    payloads: &'a [serde_json::Value],
    chart: &BridgeState,
) -> &'a serde_json::Value {
    payloads
        .iter()
        .find(|payload| payload["chartId"].as_str() == Some(chart.chart_id.as_str()))
        .expect("the chart has its published payload")
}

/// The payloads `payloads` holds for `charts`, one per chart.
fn payloads_for_charts<'a>(
    payloads: &'a [serde_json::Value],
    charts: [&BridgeState; SHARED_CHART_COUNT],
) -> [&'a serde_json::Value; SHARED_CHART_COUNT] {
    charts.map(|chart| payload_for_chart(payloads, chart))
}

/// Asserts `published` names the shared symbol and timeframe.
fn assert_names_shared_market(published: &serde_json::Value) {
    assert_eq!(published["symbol"], SHARED_SYMBOL);
    assert_eq!(published["timeframe"], SHARED_TIMEFRAME);
}

/// Reads the page request the host wrote next, which must be `page`, and returns its id.
async fn read_page_request(attached: &mut Attached, page: &HistoryRequest) -> String {
    let written = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the page request is written");
    assert_eq!(written.message_type, MessageType::HistoryRequest);
    let request =
        serde_json::from_value::<HistoryRequest>(written.payload).expect("page request payload");
    assert_eq!(&request, page);
    written.id
}

/// Answers `page` under `request_id` on the history service socket.
async fn answer_page(attached: &mut Attached, request_id: &str, page: &HistoryRequest) {
    let before_ms = page
        .before_ms
        .expect("a page names the anchor it ends before");
    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-shared-page",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": request_id,
            "before_ms": before_ms,
            "complete": false,
            "symbol": page.symbol.clone(),
            "timeframe": page.timeframe.clone(),
            "candles": [
                candle_json(before_ms - PAGE_CANDLE_STEP_MS),
                candle_json(before_ms),
            ],
        }),
    );
    attached.service.send(answer).await.unwrap();
}

/// Asks `chart` for a page of another anchor and proves that page is the next
/// frame the host wrote, so no earlier extra frame was queued.
async fn prove_no_extra_frame_is_queued(attached: &mut Attached, chart: &BridgeState) {
    let page = page_request(SHARED_SYMBOL, SHARED_TIMEFRAME, OTHER_PAGE_BEFORE_MS);
    ask_page(chart, page.clone());
    attached.harness.state.wake_outbound();
    read_page_request(attached, &page).await;
}

/// Reads the window request the host wrote next, which must be `window`, and returns its id.
async fn read_window_frame(attached: &mut Attached, window: &HistoryRequest) -> String {
    let (window_id, written) = read_window_request(&mut attached.service).await;
    assert_eq!(&written, window);
    window_id
}

/// Asks `chart` for `window`, reads its frame and returns the request id.
async fn ask_and_read_window(
    attached: &mut Attached,
    chart: &BridgeState,
    window: &HistoryRequest,
) -> String {
    ask_window(chart, window.clone());
    attached.harness.state.wake_outbound();
    read_window_frame(attached, window).await
}

/// Asks both charts for `window` and reads the one frame the host wrote, proving
/// the next frame is a page of another anchor.
async fn shared_window_on_wire(
    attached: &mut Attached,
    first: &BridgeState,
    second: &BridgeState,
    window: &HistoryRequest,
) -> String {
    ask_window(first, window.clone());
    ask_window(second, window.clone());
    attached.harness.state.wake_outbound();
    let window_id = read_window_frame(attached, window).await;
    prove_no_extra_frame_is_queued(attached, first).await;
    window_id
}

#[tokio::test]
async fn two_charts_asking_for_the_same_window_write_one_frame_and_share_its_candles() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_SYMBOL, SHARED_TIMEFRAME);

    let window_id = shared_window_on_wire(&mut attached, &first, &second, &window).await;
    answer_window(&mut attached, &window_id, SHARED_SYMBOL, SHARED_TIMEFRAME).await;

    let snapshots = published_payloads(&attached, "market-snapshot", SHARED_CHART_COUNT).await;
    let [first_snapshot, second_snapshot] = payloads_for_charts(&snapshots, [&first, &second]);
    assert_eq!(first_snapshot["candles"], second_snapshot["candles"]);
    assert!(
        !first_snapshot["candles"]
            .as_array()
            .expect("snapshot candles array")
            .is_empty(),
        "the shared answer carries candles"
    );
    assert!(awaited_request(&first.expected_history).is_none());
    assert!(awaited_request(&second.expected_history).is_none());
}

#[tokio::test]
async fn a_chart_joining_a_window_already_on_the_wire_writes_no_second_frame() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_SYMBOL, SHARED_TIMEFRAME);

    let window_id = ask_and_read_window(&mut attached, &first, &window).await;
    ask_window(&second, window.clone());
    attached.harness.state.wake_outbound();
    // The second chart joins the frame already on the wire on the host's next
    // flush, so that flush has to happen before both slots name the request.
    prove_no_extra_frame_is_queued(&mut attached, &first).await;

    assert_eq!(
        awaited_request(&first.expected_history),
        Some((window_id.clone(), window.clone()))
    );
    assert_eq!(
        awaited_request(&second.expected_history),
        Some((window_id, window))
    );
}

#[tokio::test]
async fn windows_of_one_symbol_with_another_interval_reach_only_their_chart() {
    let (mut attached, first, second) = attached_charts().await;
    let first_window = window_request(SHARED_SYMBOL, SHARED_TIMEFRAME);
    let second_window = window_request(SHARED_SYMBOL, OTHER_TIMEFRAME);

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
    let after_first = published_payloads(&attached, "market-snapshot", OWN_CHART_COUNT).await;
    assert_eq!(
        payload_for_chart(&after_first, &first)["timeframe"],
        SHARED_TIMEFRAME
    );

    answer_window(&mut attached, &second_id, SHARED_SYMBOL, OTHER_TIMEFRAME).await;
    let after_second = published_payloads(&attached, "market-snapshot", SHARED_CHART_COUNT).await;
    let [first_snapshot, second_snapshot] = payloads_for_charts(&after_second, [&first, &second]);
    assert_eq!(first_snapshot["timeframe"], SHARED_TIMEFRAME);
    assert_eq!(second_snapshot["timeframe"], OTHER_TIMEFRAME);
}

#[tokio::test]
async fn two_charts_asking_for_the_same_page_write_one_frame_and_each_publishes_it() {
    let (mut attached, first, second) = attached_charts().await;
    let page = page_request(SHARED_SYMBOL, SHARED_TIMEFRAME, PAGE_BEFORE_MS);

    ask_page(&first, page.clone());
    ask_page(&second, page.clone());
    attached.harness.state.wake_outbound();
    let page_id = read_page_request(&mut attached, &page).await;
    answer_page(&mut attached, &page_id, &page).await;

    let pages = published_payloads(&attached, "history-page", SHARED_CHART_COUNT).await;
    let [first_page, second_page] = payloads_for_charts(&pages, [&first, &second]);
    for published in [first_page, second_page] {
        assert_names_shared_market(published);
        assert_eq!(published["beforeMs"], PAGE_BEFORE_MS);
    }
    assert!(awaited_request(&first.expected_history_page).is_none());
    assert!(awaited_request(&second.expected_history_page).is_none());
    prove_no_extra_frame_is_queued(&mut attached, &first).await;
}

#[tokio::test]
async fn a_shared_window_error_reports_history_unavailable_for_both_charts() {
    let (mut attached, first, second) = attached_charts().await;
    let window = window_request(SHARED_SYMBOL, SHARED_TIMEFRAME);

    let window_id = shared_window_on_wire(&mut attached, &first, &second, &window).await;
    let session = attached.handshake.session.clone();
    send_history_error(&mut attached, &window_id, &session, WINDOW_SYNC_TIMEOUT).await;

    let unavailable =
        published_payloads(&attached, "history-unavailable", SHARED_CHART_COUNT).await;
    let [first_unavailable, second_unavailable] =
        payloads_for_charts(&unavailable, [&first, &second]);
    for published in [first_unavailable, second_unavailable] {
        assert_names_shared_market(published);
    }
    assert!(awaited_request(&first.expected_history).is_none());
    assert!(awaited_request(&second.expected_history).is_none());
}

#[tokio::test]
async fn the_first_chart_moving_on_keeps_the_shared_window_answer_for_the_second() {
    let (mut attached, first, second) = attached_charts().await;
    let shared_window = window_request(SHARED_SYMBOL, SHARED_TIMEFRAME);

    let shared_id = shared_window_on_wire(&mut attached, &first, &second, &shared_window).await;
    let moved_window = window_request(SHARED_SYMBOL, OTHER_TIMEFRAME);
    let moved_id = ask_and_read_window(&mut attached, &first, &moved_window).await;
    assert_ne!(moved_id, shared_id);

    answer_window(&mut attached, &shared_id, SHARED_SYMBOL, SHARED_TIMEFRAME).await;
    let after_shared = published_payloads(&attached, "market-snapshot", OWN_CHART_COUNT).await;
    let shared_recipient = payload_for_chart(&after_shared, &second);
    assert_eq!(shared_recipient["timeframe"], SHARED_TIMEFRAME);
    assert!(awaited_request(&second.expected_history).is_none());
    assert_eq!(
        awaited_request(&first.expected_history).map(|(id, _)| id),
        Some(moved_id.clone())
    );

    answer_window(&mut attached, &moved_id, SHARED_SYMBOL, OTHER_TIMEFRAME).await;
    let after_moved = published_payloads(&attached, "market-snapshot", SHARED_CHART_COUNT).await;
    let [moved_recipient, shared_chart_snapshot] =
        payloads_for_charts(&after_moved, [&first, &second]);
    assert_eq!(moved_recipient["timeframe"], OTHER_TIMEFRAME);
    assert_eq!(shared_chart_snapshot["timeframe"], SHARED_TIMEFRAME);
    assert!(awaited_request(&first.expected_history).is_none());
}
