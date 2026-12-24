//! Every open chart owns its tick-profile load: a background chart's page is
//! answered on that chart, two charts' pages go out one at a time with the
//! active chart's first, a failed page names the chart that asked and leaves
//! another chart's load running, and a `bar-update` names the active chart.
use super::chart_answers_tests::{attach_two_chart_reader, published_event};
use super::transfer_profile_tests::start_tick_profile;
use super::*;
use trading_core::protocol::MarketTick;
use trading_core::volume_profile::{TICK_FLAG_ASK, TICK_FLAG_BID};

/// The symbol every profile load of these tests reads.
const PROFILE_SYMBOL: &str = "EURUSD";

/// The range the profile loads of these tests read.
const PROFILE_FROM_MS: i64 = 0;
const PROFILE_TO_MS: i64 = 1_000;

/// The tick limit the profile pages of these tests ask with.
const PROFILE_MAX_TICKS: u32 = 5_000;

/// The tick size and the quotes the answered profile pages of these tests report.
const PROFILE_TICK_SIZE: &str = "0.1";
const PROFILE_BID: &str = "100.0";
const PROFILE_ASK: &str = "100.1";

/// The gap between the ticks an answered page carries, and how many it carries.
const PROFILE_TICK_STEP_MS: i64 = 100;
const PROFILE_PAGE_TICKS: i64 = 3;

/// The prefix of the id a profile page travels the wire under.
const PROFILE_PAGE_PREFIX: &str = "rust-ticks-";

/// What the history reader says about a profile page it could not load.
const PROFILE_SYNC_TIMEOUT: &str = "tick history synchronization timed out";

/// The instant of the bar the EA pushes after the answered window's candles.
const BAR_AFTER_WINDOW_MS: i64 = 3_000;

/// The profile load of these tests: [`PROFILE_SYMBOL`] over the range they read.
fn profile_request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: PROFILE_SYMBOL.into(),
            from_ms: PROFILE_FROM_MS,
            to_ms: PROFILE_TO_MS,
            max_ticks: PROFILE_MAX_TICKS,
        },
        settings: ProfileSettings::default(),
    }
}

/// The active chart's handle.
fn active_chart(attached: &Attached) -> BridgeState {
    attached
        .harness
        .state
        .for_chart(None)
        .expect("the active chart is open")
}

/// Puts `chart` on [`PROFILE_SYMBOL`] so the route serves its profile pages.
fn show_profile_symbol(chart: &BridgeState) {
    chart.market.lock().expect("market mutex poisoned").symbol = Some(PROFILE_SYMBOL.into());
}

/// Two charts over a bound history reader, both showing [`PROFILE_SYMBOL`], and
/// the handle of the active first chart and of the second.
async fn attach_two_profile_charts() -> (Attached, BridgeState, BridgeState) {
    let (attached, second) = attach_two_chart_reader().await;
    let first = active_chart(&attached);
    show_profile_symbol(&first);
    show_profile_symbol(&second);
    (attached, first, second)
}

/// The id of the profile page `chart` awaits, if any.
fn awaited_profile_id(chart: &BridgeState) -> Option<String> {
    chart
        .expected_tick_profile
        .lock()
        .expect("tick profile mutex poisoned")
        .as_ref()
        .map(|(_, request_id, _)| request_id.clone())
}

/// One tick of the profile tape at `time_ms`: a bid and an ask move.
fn profile_tick(time_ms: i64) -> MarketTick {
    MarketTick {
        time_ms,
        bid: PROFILE_BID.into(),
        ask: PROFILE_ASK.into(),
        last: PROFILE_BID.into(),
        volume: 1,
        volume_real: "1".into(),
        flags: TICK_FLAG_BID | TICK_FLAG_ASK,
    }
}

/// The ticks the answered page of `wire` carries, all inside its range.
fn page_ticks(wire: &TickHistoryRequest) -> Vec<MarketTick> {
    (1..=PROFILE_PAGE_TICKS)
        .map(|index| profile_tick(wire.from_ms + index * PROFILE_TICK_STEP_MS))
        .collect()
}

/// The profile page the bridge wrote on the history connection, its type and id
/// checked to be one of these tests' profile pages.
async fn next_profile_page(attached: &mut Attached) -> Envelope {
    let page = attached
        .service
        .recv(FRAME_DEADLINE)
        .await
        .expect("the profile page reaches the wire");
    assert_eq!(page.message_type, MessageType::TickHistoryRequest);
    assert!(
        page.id.starts_with(PROFILE_PAGE_PREFIX),
        "a profile page travels under the profile prefix: {}",
        page.id
    );
    page
}

/// Answers the profile page `page` on the history connection with a complete
/// snapshot of its ticks, the way the reader ends a load.
async fn answer_profile_page(attached: &mut Attached, page: &Envelope) {
    let wire: TickHistoryRequest =
        serde_json::from_value(page.payload.clone()).expect("a profile page payload");
    let snapshot = TickHistorySnapshot {
        request_id: page.id.clone(),
        symbol: wire.symbol.clone(),
        from_ms: wire.from_ms,
        to_ms: wire.to_ms,
        tick_size: PROFILE_TICK_SIZE.into(),
        complete: true,
        synchronized: true,
        ticks: page_ticks(&wire),
    };
    let answer = BridgeClient::envelope(
        MessageType::TickHistorySnapshot,
        &page.id,
        Some(&attached.handshake.session),
        serde_json::to_value(snapshot).expect("a tick snapshot payload"),
    );
    attached
        .service
        .send(answer)
        .await
        .expect("answer the profile page");
}

/// The `tick-profile` payloads the bridge published.
fn tick_profiles(attached: &Attached) -> Vec<serde_json::Value> {
    attached
        .harness
        .events
        .events()
        .into_iter()
        .filter(|(event, _)| event == "tick-profile")
        .map(|(_, payload)| payload)
        .collect()
}

/// Waits for the bridge to publish `count` `tick-profile` payloads and returns them.
async fn published_tick_profiles(attached: &Attached, count: usize) -> Vec<serde_json::Value> {
    assert!(
        wait_until(FRAME_DEADLINE, || tick_profiles(attached).len() == count).await,
        "the bridge publishes {count} tick profiles"
    );
    tick_profiles(attached)
}

/// The chart each of the `tick-profile` payloads names.
fn profile_chart_ids(profiles: &[serde_json::Value]) -> Vec<&str> {
    profiles
        .iter()
        .map(|profile| {
            profile["chartId"]
                .as_str()
                .expect("a profile names the chart that asked")
        })
        .collect()
}

#[tokio::test]
async fn a_background_charts_profile_page_is_answered_on_that_chart() {
    let (mut attached, first, second) = attach_two_profile_charts().await;
    let first_generation = first
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .generation;
    let second_chart_id = second.chart_id.as_str().to_owned();

    start_tick_profile(&second, profile_request());
    let page = next_profile_page(&mut attached).await;
    assert_eq!(
        awaited_profile_id(&second).as_deref(),
        Some(page.id.as_str()),
        "the background chart awaits the page it queued"
    );
    assert!(
        awaited_profile_id(&first).is_none(),
        "the active chart awaits no profile page"
    );

    answer_profile_page(&mut attached, &page).await;

    let published = published_tick_profiles(&attached, 1).await;
    assert_eq!(published.len(), 1);
    assert_eq!(published[0]["chartId"], second_chart_id.as_str());
    assert_eq!(
        first
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .generation,
        first_generation,
        "the other chart's controller is untouched"
    );
}

#[tokio::test]
async fn two_charts_profile_pages_go_out_one_at_a_time() {
    let (mut attached, first, second) = attach_two_profile_charts().await;
    let first_chart_id = first.chart_id.as_str().to_owned();
    let second_chart_id = second.chart_id.as_str().to_owned();

    // The background chart queues first: the active chart's page still goes out first.
    start_tick_profile(&second, profile_request());
    start_tick_profile(&first, profile_request());

    let active_page = next_profile_page(&mut attached).await;
    assert_eq!(
        awaited_profile_id(&first).as_deref(),
        Some(active_page.id.as_str()),
        "the active chart's page reaches the wire first"
    );
    assert!(
        awaited_profile_id(&second).is_none(),
        "one profile page is on the wire at a time"
    );

    answer_profile_page(&mut attached, &active_page).await;

    let background_page = next_profile_page(&mut attached).await;
    assert_ne!(background_page.id, active_page.id, "one page per chart");
    assert_eq!(
        awaited_profile_id(&second).as_deref(),
        Some(background_page.id.as_str()),
        "the background chart's page follows the answered one"
    );

    answer_profile_page(&mut attached, &background_page).await;

    let published = published_tick_profiles(&attached, 2).await;
    assert_eq!(
        profile_chart_ids(&published),
        vec![first_chart_id.as_str(), second_chart_id.as_str()],
        "each chart's page is answered on that chart"
    );
}

#[tokio::test]
async fn a_failed_profile_page_names_the_chart_that_asked() {
    let (mut attached, first, second) = attach_two_profile_charts().await;
    let session = attached.handshake.session.clone();
    let second_chart_id = second.chart_id.as_str().to_owned();

    // The active chart is mid-load; only the background chart's page is on the wire.
    first
        .tick_controller
        .lock()
        .expect("tick controller mutex poisoned")
        .begin(profile_request());
    start_tick_profile(&second, profile_request());
    let page = next_profile_page(&mut attached).await;

    send_history_error(&mut attached, &page.id, &session, PROFILE_SYNC_TIMEOUT).await;

    let published = published_event(&attached, "tick-profile-error").await;
    assert_eq!(published["chartId"], second_chart_id.as_str());
    assert!(
        first
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .active
            .is_some(),
        "the active chart's load keeps running"
    );
}

#[tokio::test]
async fn a_bar_update_names_the_active_chart() {
    let mut attached = attach_reader_with_answered_window().await;
    let active = active_chart(&attached);

    let bar = BridgeClient::envelope(
        MessageType::BarUpdate,
        "bar-active-chart",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": attached.window.symbol.as_str(),
            "timeframe": attached.window.timeframe.as_str(),
            "candle": candle_json(BAR_AFTER_WINDOW_MS),
        }),
    );
    attached.ea.send(bar).await.expect("send the bar");

    let published = published_event(&attached, "bar-update").await;
    assert_eq!(published["chartId"], active.chart_id.as_str());
    assert_eq!(published["symbol"], attached.window.symbol.as_str());
}
