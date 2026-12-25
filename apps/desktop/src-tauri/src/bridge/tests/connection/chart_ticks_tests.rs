//! Indicator ticks reads across two open charts: only one request is on the wire
//! at a time, and each chart keeps its own read, page and failure.
use super::chart_answers_tests::attach_two_chart_reader;
use super::indicator_ticks_tests::{
    read_ticks_page, send_ticks_snapshot, tick_json, ticks_events, write_ticks_page,
    TICKS_SYNC_TIMEOUT, WAIT,
};
use super::*;
use crate::bridge::commands::show_charts_inner;
use crate::bridge::profile_live::PROFILE_LIVE_KEY;

const SHARED_KEY: &str = "shared-ticks";
const OTHER_RANGE_KEY: &str = "other-range";
const CHART_SYMBOL: &str = "EURUSD";

/// Reports the chart's window landing on `symbol`, the way the bridge does.
fn show_chart_symbol(attached: &Attached, chart: &BridgeState, symbol: &str) {
    let events: Arc<dyn BridgeEvents> = attached.harness.events.clone();
    publish_market(
        &events,
        chart,
        &attached.handshake.session,
        MarketSnapshot {
            symbol: Some(symbol.to_owned()),
            timeframe: Some("M1".to_owned()),
            complete: true,
            candles: Vec::new(),
        },
    );
}

async fn attach_two_charts_on_one_symbol() -> (Attached, BridgeState, BridgeState) {
    let (attached, second) = attach_two_chart_reader().await;
    let state = &attached.harness.state;
    let first = state.for_chart(None).expect("the active chart is open");
    show_chart_symbol(&attached, &first, CHART_SYMBOL);
    show_chart_symbol(&attached, &second, CHART_SYMBOL);
    (attached, first, second)
}

fn queue_chart_ticks_page(chart: &BridgeState, from_ms: i64, to_ms: i64) {
    request_indicator_ticks_inner(
        chart,
        SHARED_KEY.to_owned(),
        CHART_SYMBOL.to_owned(),
        from_ms,
        to_ms,
        500,
    )
    .expect("the chart's read is queued");
}

/// Answers one chart's read with `ticks`, the way the history route does.
async fn answer_ticks_read(
    attached: &mut Attached,
    request_id: &str,
    request: &trading_core::protocol::TickHistoryRequest,
    ticks: Vec<serde_json::Value>,
) {
    let session = attached.handshake.session.clone();
    send_ticks_snapshot(
        &mut attached.service,
        &session,
        request_id,
        request,
        true,
        ticks,
    )
    .await;
}

#[tokio::test]
async fn two_charts_queue_the_same_key_and_each_answer_names_its_chart() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let (first_id, first_request) =
        write_ticks_page(&first, &mut attached.service, SHARED_KEY, 1_000, 2_000, 500).await;
    queue_chart_ticks_page(&second, 3_000, 4_000);
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "only one tick read is on the wire until it is answered"
    );

    let ticks = vec![tick_json(1_500, "25000.1", "25000.3")];
    answer_ticks_read(&mut attached, &first_id, &first_request, ticks).await;
    let (second_id, second_request) = read_ticks_page(&mut attached.service).await;
    assert_ne!(first_id, second_id, "one page per chart");
    let ticks = vec![tick_json(3_500, "25002.0", "25002.2")];
    answer_ticks_read(&mut attached, &second_id, &second_request, ticks).await;

    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 2).await,
        "both charts' pages must be published"
    );
    let published = ticks_events(&attached.harness);
    assert_eq!(published[0]["chartId"], first.chart_id.as_str());
    assert_eq!(published[0]["key"], SHARED_KEY);
    assert_eq!(published[0]["ticks"][0]["timeMs"], 1_500);
    assert_eq!(published[1]["chartId"], second.chart_id.as_str());
    assert_eq!(published[1]["key"], SHARED_KEY);
    assert_eq!(published[1]["ticks"][0]["timeMs"], 3_500);
}

#[tokio::test]
async fn two_charts_reading_one_tick_range_write_one_frame_and_each_get_its_answer() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let service = &mut attached.service;
    let (first_id, first_request) =
        write_ticks_page(&first, service, OTHER_RANGE_KEY, 3_000, 4_000, 500).await;

    // Both equal reads wait behind the range on the wire, so they still wait when it is claimed.
    queue_chart_ticks_page(&first, 1_000, 2_000);
    queue_chart_ticks_page(&second, 1_000, 2_000);
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "the equal reads wait until the range on the wire is answered"
    );

    let ticks = vec![tick_json(3_500, "25002.0", "25002.2")];
    answer_ticks_read(&mut attached, &first_id, &first_request, ticks).await;

    let (shared_id, shared_request) = read_ticks_page(&mut attached.service).await;
    assert_ne!(shared_id, first_id, "one frame for the two equal reads");
    assert_eq!(
        shared_request.from_ms, 1_000,
        "the range both charts asked for"
    );
    let ticks = vec![tick_json(1_500, "25000.1", "25000.3")];
    answer_ticks_read(&mut attached, &shared_id, &shared_request, ticks).await;

    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 3).await,
        "the one answer must publish a page per chart"
    );
    let published = ticks_events(&attached.harness);
    assert_eq!(published[0]["key"], OTHER_RANGE_KEY);
    assert_eq!(published[1]["chartId"], first.chart_id.as_str());
    assert_eq!(published[1]["key"], SHARED_KEY);
    assert_eq!(published[1]["ticks"][0]["timeMs"], 1_500);
    assert_eq!(published[2]["chartId"], second.chart_id.as_str());
    assert_eq!(published[2]["key"], SHARED_KEY);
    assert_eq!(published[2]["ticks"][0]["timeMs"], 1_500);
}

#[tokio::test]
async fn an_equal_tick_read_queued_while_one_is_on_the_wire_gets_a_frame_of_its_own() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let (first_id, first_request) =
        write_ticks_page(&first, &mut attached.service, SHARED_KEY, 1_000, 2_000, 500).await;

    // Queued behind the frame on the wire, so it gets data read later and a frame of its own.
    queue_chart_ticks_page(&second, 1_000, 2_000);
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "the equal read waits while the frame on the wire is answered"
    );

    let ticks = vec![tick_json(1_500, "25000.1", "25000.3")];
    answer_ticks_read(&mut attached, &first_id, &first_request, ticks).await;

    let (second_id, second_request) = read_ticks_page(&mut attached.service).await;
    assert_ne!(second_id, first_id, "one frame per read");
    let ticks = vec![tick_json(1_700, "25001.0", "25001.2")];
    answer_ticks_read(&mut attached, &second_id, &second_request, ticks).await;

    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 2).await,
        "each chart's answer must be published"
    );
    let published = ticks_events(&attached.harness);
    assert_eq!(published[0]["chartId"], first.chart_id.as_str());
    assert_eq!(published[0]["ticks"][0]["timeMs"], 1_500);
    assert_eq!(published[1]["chartId"], second.chart_id.as_str());
    assert_eq!(published[1]["ticks"][0]["timeMs"], 1_700);
}

#[tokio::test]
async fn a_symbol_change_on_the_second_chart_keeps_the_first_charts_read() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let (first_id, first_request) =
        write_ticks_page(&first, &mut attached.service, SHARED_KEY, 1_000, 2_000, 500).await;
    queue_chart_ticks_page(&second, 3_000, 4_000);
    show_chart_symbol(&attached, &second, "GBPUSD");

    assert!(
        ticks_slots(&first).awaits(&first_id),
        "the chart whose symbol did not change keeps its awaited read"
    );

    let ticks = vec![tick_json(1_500, "25000.1", "25000.3")];
    answer_ticks_read(&mut attached, &first_id, &first_request, ticks).await;
    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 1).await,
        "the kept read must be published"
    );
    let published = ticks_events(&attached.harness);
    assert_eq!(published[0]["chartId"], first.chart_id.as_str());
    assert_eq!(published[0]["symbol"], CHART_SYMBOL);
    assert!(
        attached.service.recv(WAIT).await.is_none(),
        "the second chart's read belongs to the symbol it left"
    );
}

#[tokio::test]
async fn switching_the_active_chart_keeps_both_charts_reads_and_the_live_profile_read() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let (first_id, _) =
        write_ticks_page(&first, &mut attached.service, SHARED_KEY, 1_000, 2_000, 500).await;
    queue_chart_ticks_page(&second, 3_000, 4_000);
    let live_read = IndicatorTicksRequest::build(
        PROFILE_LIVE_KEY.to_owned(),
        CHART_SYMBOL.to_owned(),
        5_000,
        6_000,
        500,
        500,
    )
    .expect("a live profile read the route serves");
    queue_indicator_ticks(&first, live_read);

    show_charts_inner(
        &attached.harness.state,
        vec![
            first.chart_id.as_str().to_owned(),
            second.chart_id.as_str().to_owned(),
        ],
        second.chart_id.as_str().to_owned(),
    )
    .expect("showing the two charts should succeed");

    assert!(
        ticks_slots(&first).awaits(&first_id),
        "the first chart keeps the read it awaits"
    );
    assert_eq!(
        ticks_slots(&first)
            .take_waiting(|request| request.key == PROFILE_LIVE_KEY)
            .len(),
        1,
        "the live profile read the first chart queued survives the switch"
    );
    assert_eq!(
        ticks_slots(&second)
            .take_waiting(|request| request.key == SHARED_KEY)
            .len(),
        1,
        "the new active chart keeps the read it queued"
    );
}

#[tokio::test]
async fn an_error_for_the_second_charts_read_names_it() {
    let (mut attached, first, second) = attach_two_charts_on_one_symbol().await;
    let session = attached.handshake.session.clone();

    let (first_id, first_request) =
        write_ticks_page(&first, &mut attached.service, SHARED_KEY, 1_000, 2_000, 500).await;
    queue_chart_ticks_page(&second, 3_000, 4_000);

    let ticks = vec![tick_json(1_500, "25000.1", "25000.3")];
    answer_ticks_read(&mut attached, &first_id, &first_request, ticks).await;
    assert!(
        wait_until(WAIT, || ticks_events(&attached.harness).len() == 1).await,
        "the first chart's page must be published"
    );

    let (second_id, _) = read_ticks_page(&mut attached.service).await;
    send_history_error(&mut attached, &second_id, &session, TICKS_SYNC_TIMEOUT).await;
    assert!(
        wait_until(WAIT, || attached
            .harness
            .events
            .has_event("indicator-ticks-unavailable"))
        .await,
        "the second chart's failure must be reported"
    );
    let unavailable = emitted(&attached.harness, "indicator-ticks-unavailable");
    assert_eq!(unavailable["chartId"], second.chart_id.as_str());
    assert_eq!(unavailable["key"], SHARED_KEY);
    assert_eq!(unavailable["symbol"], CHART_SYMBOL);
    assert_eq!(unavailable["message"], TICKS_SYNC_TIMEOUT);
    assert_eq!(
        ticks_events(&attached.harness).len(),
        1,
        "only the first chart's page is published"
    );
    assert_live_session(&attached, &session);
}
