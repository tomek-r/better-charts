//! Every open chart keeps its own indicator series reads: two charts can queue
//! the same key, a symbol change on one keeps the other's read, switching the
//! active chart keeps every read and an error names only the chart that asked,
//! and switching keeps the live profile read the host queued on the chart it
//! leaves.
use super::chart_answers_tests::{
    answer_window, attach_two_chart_reader, expect_second_window, SECOND_WINDOW_ID,
};
use super::indicator_series_tests::{
    send_series_snapshot, series_events, write_chart_series_page, SERIES_SYNC_TIMEOUT, WAIT,
};
use super::*;
use crate::bridge::commands::show_charts_inner;
use crate::bridge::profile_live::PROFILE_BARS_LIVE_KEY;

/// The key both charts use in these tests.
const SHARED_KEY: &str = "shared-h1";

/// The bars a newest-bars read of [`SHARED_KEY`] asks for.
const NEWEST_SERIES_BARS: u16 = 200;

/// The key a read of another series page is queued under, apart from
/// [`SHARED_KEY`], so it keeps a slot of its own.
const OTHER_PAGE_KEY: &str = "other-h1";

/// The chart symbol both charts show before any symbol change.
const CHART_SYMBOL: &str = "EURUSD";

/// Puts `chart` on [`CHART_SYMBOL`] so the route serves it without a window
/// answer.
fn show_chart_symbol(chart: &BridgeState) {
    let mut market = chart.market.lock().expect("market mutex poisoned");
    market.symbol = Some(CHART_SYMBOL.to_owned());
    market.timeframe = Some("H1".to_owned());
}

/// Two open charts with a history reader attached, both showing
/// [`CHART_SYMBOL`], and the handles of the active first chart and the second.
async fn attach_two_charts_on_one_symbol() -> (Attached, BridgeState, BridgeState) {
    let (attached, second) = attach_two_chart_reader().await;
    let first = attached
        .harness
        .state
        .for_chart(None)
        .expect("the active chart is open");
    show_chart_symbol(&first);
    show_chart_symbol(&second);
    (attached, first, second)
}

/// Waits for `count` `indicator-series` payloads and returns them.
async fn published_series(attached: &Attached, count: usize) -> Vec<serde_json::Value> {
    assert!(
        wait_until(WAIT, || series_events(&attached.harness).len() == count).await,
        "the {count} series must be published"
    );
    series_events(&attached.harness)
}

/// Whether `chart` still awaits its series read `request_id`.
fn chart_awaits_series(chart: &BridgeState, request_id: &str) -> bool {
    chart
        .indicator_series
        .lock()
        .expect("indicator series mutex poisoned")
        .awaits(request_id)
}

/// Queues one newest-bars read of [`SHARED_KEY`] on `chart`, without waiting for
/// the frame it will go out as.
fn queue_newest_series_read(chart: &BridgeState) {
    request_indicator_series_inner(
        chart,
        SHARED_KEY.to_owned(),
        CHART_SYMBOL.to_owned(),
        "H1".to_owned(),
        NEWEST_SERIES_BARS,
        None,
    )
    .expect("the chart's newest-bars read is queued");
}

/// The `indicator-series` payload published for `chart_id`, if any.
fn series_for<'a>(
    events: &'a [serde_json::Value],
    chart_id: &str,
) -> Option<&'a serde_json::Value> {
    events
        .iter()
        .find(|event| event["chartId"].as_str() == Some(chart_id))
}

/// The `indicator-series` payload published for `chart`, which must have been
/// answered.
fn answered_series<'a>(
    published: &'a [serde_json::Value],
    chart: &BridgeState,
) -> &'a serde_json::Value {
    series_for(published, chart.chart_id.as_str()).expect("the chart's series is published")
}

#[tokio::test]
async fn two_charts_queue_the_same_key_and_each_answer_names_its_chart() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    let first_chart_id = first.chart_id.as_str().to_owned();
    let second_chart_id = second.chart_id.as_str().to_owned();

    let (first_id, first_request) = write_chart_series_page(
        &first,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;
    let (second_id, second_request) = write_chart_series_page(
        &second,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(2_000),
    )
    .await;
    assert_ne!(first_id, second_id, "one page per chart");

    send_series_snapshot(
        &mut attached.service,
        &session,
        &first_id,
        &first_request,
        vec![candle_json(500)],
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &second_id,
        &second_request,
        vec![candle_json(700), candle_json(900)],
    )
    .await;

    let published = published_series(&attached, 2).await;
    let first_series = series_for(&published, &first_chart_id).expect("the first chart's series");
    let second_series =
        series_for(&published, &second_chart_id).expect("the second chart's series");
    assert_eq!(first_series["key"], SHARED_KEY);
    assert_eq!(second_series["key"], SHARED_KEY);
    assert_eq!(first_series["candles"].as_array().expect("array").len(), 1);
    assert_eq!(second_series["candles"].as_array().expect("array").len(), 2);
}

#[tokio::test]
async fn two_charts_asking_one_series_page_write_one_frame_and_each_get_its_answer() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    queue_newest_series_read(&first);
    queue_newest_series_read(&second);

    // Both reads waited when the page was claimed for the wire, so the one frame
    // carries them both.
    let shared = attached
        .service
        .recv(WAIT)
        .await
        .expect("the shared page must be flushed");
    assert_eq!(shared.message_type, MessageType::HistoryRequest);
    let shared_page: HistoryRequest =
        serde_json::from_value(shared.payload.clone()).expect("a history page on the wire");

    // The joined read wrote nothing more, so the next frame is the other page's.
    let (other_id, other_request) = write_chart_series_page(
        &second,
        &mut attached.service,
        OTHER_PAGE_KEY,
        CHART_SYMBOL,
        "H1",
        Some(2_000),
    )
    .await;
    assert_ne!(other_id, shared.id, "one frame per question");
    assert_eq!(other_request.before_ms, Some(2_000), "the other page");

    send_series_snapshot(
        &mut attached.service,
        &session,
        &shared.id,
        &shared_page,
        vec![candle_json(500)],
    )
    .await;

    let published = published_series(&attached, 2).await;
    let first_series = answered_series(&published, &first);
    let second_series = answered_series(&published, &second);
    assert_eq!(first_series["key"], SHARED_KEY);
    assert_eq!(second_series["key"], SHARED_KEY);
    assert_eq!(first_series["candles"][0]["time_ms"], 500);
    assert_eq!(second_series["candles"][0]["time_ms"], 500);
}

#[tokio::test]
async fn an_equal_series_read_queued_while_one_is_on_the_wire_gets_a_frame_of_its_own() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    queue_newest_series_read(&first);
    let first_frame = attached
        .service
        .recv(WAIT)
        .await
        .expect("the first read must be flushed");
    let first_page: HistoryRequest =
        serde_json::from_value(first_frame.payload.clone()).expect("a history page on the wire");

    // The frame on the wire was asked for before this read, so this read is
    // answered by data read after it and writes a frame of its own.
    queue_newest_series_read(&second);
    let second_frame = attached
        .service
        .recv(WAIT)
        .await
        .expect("the equal read must be flushed");
    assert_eq!(second_frame.message_type, MessageType::HistoryRequest);
    let second_page: HistoryRequest =
        serde_json::from_value(second_frame.payload.clone()).expect("a history page on the wire");
    assert_ne!(second_frame.id, first_frame.id, "one frame per read");
    assert_eq!(second_page, first_page, "both frames ask for the same page");

    send_series_snapshot(
        &mut attached.service,
        &session,
        &first_frame.id,
        &first_page,
        vec![candle_json(500)],
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &second_frame.id,
        &second_page,
        vec![candle_json(700)],
    )
    .await;

    let published = published_series(&attached, 2).await;
    let first_series = answered_series(&published, &first);
    let second_series = answered_series(&published, &second);
    assert_eq!(first_series["candles"][0]["time_ms"], 500);
    assert_eq!(second_series["candles"][0]["time_ms"], 700);
}

#[tokio::test]
async fn a_symbol_change_on_the_second_chart_keeps_the_first_charts_read() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    let first_chart_id = first.chart_id.as_str().to_owned();

    let (first_id, first_request) = write_chart_series_page(
        &first,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;
    let (second_id, _) = write_chart_series_page(
        &second,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;

    expect_second_window(&second);
    answer_window(&mut attached, SECOND_WINDOW_ID, "GBPUSD", "M5").await;
    ack_history_heartbeat(&mut attached, "hb-second-symbol", 1).await;

    assert!(
        !chart_awaits_series(&second, &second_id),
        "the chart whose symbol changed drops its own series"
    );
    assert!(
        chart_awaits_series(&first, &first_id),
        "the other chart keeps its series"
    );

    send_series_snapshot(
        &mut attached.service,
        &session,
        &first_id,
        &first_request,
        vec![candle_json(500)],
    )
    .await;
    let published = published_series(&attached, 1).await;
    let first_series = series_for(&published, &first_chart_id).expect("the kept read is answered");
    assert_eq!(first_series["key"], SHARED_KEY);
    assert_eq!(first_series["symbol"], CHART_SYMBOL);
}

#[tokio::test]
async fn switching_the_active_chart_keeps_both_charts_reads() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    let first_chart_id = first.chart_id.as_str().to_owned();
    let second_chart_id = second.chart_id.as_str().to_owned();

    let (first_id, first_request) = write_chart_series_page(
        &first,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;
    let (second_id, second_request) = write_chart_series_page(
        &second,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;

    show_charts_inner(
        &attached.harness.state,
        vec![first_chart_id.clone(), second_chart_id.clone()],
        second_chart_id.clone(),
    )
    .expect("showing the two charts should succeed");

    assert!(
        chart_awaits_series(&first, &first_id),
        "the first chart keeps its series"
    );
    assert!(
        chart_awaits_series(&second, &second_id),
        "the new active chart keeps its series"
    );

    send_series_snapshot(
        &mut attached.service,
        &session,
        &first_id,
        &first_request,
        vec![candle_json(500)],
    )
    .await;
    send_series_snapshot(
        &mut attached.service,
        &session,
        &second_id,
        &second_request,
        vec![candle_json(700)],
    )
    .await;

    let published = published_series(&attached, 2).await;
    assert!(series_for(&published, &first_chart_id).is_some());
    assert!(series_for(&published, &second_chart_id).is_some());
}

#[tokio::test]
async fn an_error_for_the_second_charts_read_names_it_and_keeps_the_first() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();
    let first_chart_id = first.chart_id.as_str().to_owned();

    let (first_id, first_request) = write_chart_series_page(
        &first,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;
    let (second_id, _) = write_chart_series_page(
        &second,
        &mut attached.service,
        SHARED_KEY,
        CHART_SYMBOL,
        "H1",
        Some(1_000),
    )
    .await;

    send_history_error(&mut attached, &second_id, &session, SERIES_SYNC_TIMEOUT).await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-series-unavailable"))
        .await,
        "the second chart's failure must be reported"
    );
    let unavailable = emitted(&attached.harness, "indicator-series-unavailable");
    assert_eq!(unavailable["chartId"], second.chart_id.as_str());
    assert_eq!(unavailable["key"], SHARED_KEY);
    assert_eq!(unavailable["symbol"], CHART_SYMBOL);
    assert_eq!(unavailable["timeframe"], "H1");
    assert_eq!(unavailable["message"], SERIES_SYNC_TIMEOUT);

    send_series_snapshot(
        &mut attached.service,
        &session,
        &first_id,
        &first_request,
        vec![candle_json(500)],
    )
    .await;
    let published = published_series(&attached, 1).await;
    let first_series =
        series_for(&published, &first_chart_id).expect("the first chart's read is kept");
    assert_eq!(first_series["key"], SHARED_KEY);
}

#[tokio::test]
async fn switching_the_active_chart_keeps_the_live_profile_read() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let first_chart_id = first.chart_id.as_str().to_owned();
    let second_chart_id = second.chart_id.as_str().to_owned();

    series_slots(&first).queue(IndicatorSeriesRequest {
        key: PROFILE_BARS_LIVE_KEY.to_owned(),
        before_ms: Some(1_000),
        page: HistoryRequest {
            symbol: CHART_SYMBOL.into(),
            timeframe: "M1".into(),
            bars: 3,
            before_ms: Some(1_000),
        },
    });
    attached.harness.state.wake_outbound();

    let frame = attached
        .service
        .recv(WAIT)
        .await
        .expect("the live profile read must be flushed");
    assert_eq!(frame.message_type, MessageType::HistoryRequest);
    let live_id = frame.id;

    assert!(
        chart_awaits_series(&first, &live_id),
        "the first chart awaits its live profile read"
    );

    show_charts_inner(
        &attached.harness.state,
        vec![first_chart_id, second_chart_id.clone()],
        second_chart_id,
    )
    .expect("showing the two charts should succeed");

    assert!(
        chart_awaits_series(&first, &live_id),
        "the first chart keeps the live profile read the host queued on it"
    );
    assert!(
        !chart_awaits_series(&second, &live_id),
        "the read the first chart queued never reaches the second chart"
    );
}
