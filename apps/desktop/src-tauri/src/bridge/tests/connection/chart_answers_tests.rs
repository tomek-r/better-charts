//! Every history answer reaches the open chart that asked for it and names it: the bridge holds two
//! charts, the default one active, so an answer for the second touches only that chart's slots.
use super::*;
use crate::bridge::chart_registry::ChartId;
use crate::bridge::chart_tick_bars::{show_chart_tick_bars_inner, ChartTickGroupingInput};
use crate::bridge::views::QuoteView;

/// The second open chart of these tests; the default chart stays active.
const SECOND_CHART: &str = "second-chart";
/// The window and older-history page the second chart awaits, whose symbol no chart shows.
pub(super) const SECOND_WINDOW_ID: &str = "rust-history-second";
const SECOND_PAGE_ID: &str = "rust-history-page-second";
pub(super) const WINDOW_SYNC_TIMEOUT: &str = "history synchronization timed out";
const GBPUSD: &str = "GBPUSD";

const EURUSD: &str = "EURUSD";
const M5_TIMEFRAME: &str = "M5";
const M1_TIMEFRAME: &str = "M1";
const TICK_INTERVAL: &str = "10T";
const TICK_BAR_TICKS: u32 = 10;

/// The newest instant the new-session charts read back from, and the page bound their footprint
/// feeds follow.
const TICK_NEWEST_MS: i64 = 1_715_680_800_000;
const FOOTPRINT_PAGE_BOUND: u32 = 262_144;
/// The session the new-session charts held before the reader's session attached.
const OLD_SESSION: &str = "session-before-the-reader";

/// The bridge state with a second chart open beside its default one, the default one still active.
fn two_open_charts() -> BridgeState {
    let state = BridgeState::default();
    let second_id = ChartId::parse(SECOND_CHART).expect("chart id should be valid");
    state
        .charts
        .lock()
        .expect("chart registry mutex poisoned")
        .show(vec![ChartId::default(), second_id], ChartId::default())
        .expect("showing two charts should succeed");
    state
}

fn second_chart(state: &BridgeState) -> BridgeState {
    state
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart is open")
}

fn two_open_charts_on_the_old_session() -> (BridgeState, BridgeState) {
    let state = two_open_charts();
    let second = second_chart(&state);
    *state
        .current_session
        .lock()
        .expect("session mutex poisoned") = Some(OLD_SESSION.into());
    (state, second)
}

pub(super) async fn attach_two_chart_reader() -> (Attached, BridgeState) {
    let state = two_open_charts();
    let attached = attach_reader(state.clone()).await;
    (attached, second_chart(&state))
}

async fn attach_reader(state: BridgeState) -> Attached {
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let harness = start_bridge_accepting(state, adapter).await;
    attach_history_reader_to(harness, valid_hello(None), ServiceOffer::raw()).await
}

pub(super) fn expect_second_window(second: &BridgeState) {
    let request = HistoryRequest {
        symbol: GBPUSD.into(),
        timeframe: M5_TIMEFRAME.into(),
        bars: trading_core::protocol::initial_history_bars(),
        before_ms: None,
    };
    *second
        .expected_history
        .lock()
        .expect("history mutex poisoned") = Some((SECOND_WINDOW_ID.to_owned(), request));
}

pub(super) async fn answer_window(
    attached: &mut Attached,
    request_id: &str,
    symbol: &str,
    timeframe: &str,
) {
    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-window",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": request_id,
            "symbol": symbol,
            "timeframe": timeframe,
            "complete": true,
            "candles": [candle_json(1_000), candle_json(2_000)],
        }),
    );
    attached.service.send(answer).await.unwrap();
}

async fn send_bar_update(attached: &mut Attached, client_id: &str, symbol: &str, timeframe: &str) {
    let update = BridgeClient::envelope(
        MessageType::BarUpdate,
        client_id,
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": symbol,
            "timeframe": timeframe,
            "candle": candle_json(1_000),
        }),
    );
    attached.ea.send(update).await.unwrap();
}

/// Sends a `QuoteUpdate` of `symbol` priced `[bid, ask, last]` over the EA connection.
async fn send_quote_update(
    attached: &mut Attached,
    client_id: &str,
    symbol: &str,
    prices: [&str; 3],
) {
    let update = BridgeClient::envelope(
        MessageType::QuoteUpdate,
        client_id,
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": symbol,
            "time_ms": 1_000,
            "bid": prices[0],
            "ask": prices[1],
            "last": prices[2],
            "volume": 1,
            "volume_real": "1",
            "flags": 0,
        }),
    );
    attached.ea.send(update).await.unwrap();
}

fn market_snapshot_for(attached: &Attached, symbol: &str) -> Option<serde_json::Value> {
    event_payloads(attached, "market-snapshot")
        .into_iter()
        .find(|payload| payload["symbol"] == symbol)
}

pub(super) async fn published_event(attached: &Attached, event: &str) -> serde_json::Value {
    assert!(
        wait_until(FRAME_DEADLINE, || attached.harness.events.has_event(event)).await,
        "the {event} event is published"
    );
    emitted(&attached.harness, event)
}

pub(super) fn event_payloads(attached: &Attached, event: &str) -> Vec<serde_json::Value> {
    let events = attached.harness.events.events();
    events
        .into_iter()
        .filter(|(name, _)| name == event)
        .map(|(_, payload)| payload)
        .collect()
}

#[tokio::test]
async fn bar_and_quote_updates_are_published_for_the_charts_that_show_them() {
    let (mut attached, second) = attach_two_chart_reader().await;
    for chart in [&attached.harness.state, &second] {
        let mut market = chart.market.lock().expect("market mutex poisoned");
        market.symbol = Some(EURUSD.into());
        market.timeframe = Some(M5_TIMEFRAME.into());
    }

    send_bar_update(&mut attached, "bar-shown", EURUSD, M5_TIMEFRAME).await;
    let shown_prices = ["1.10000", "1.10020", "1.10010"];
    send_quote_update(&mut attached, "quote-shown", EURUSD, shown_prices).await;

    assert!(
        wait_until(FRAME_DEADLINE, || {
            event_payloads(&attached, "bar-update").len() == 2
                && event_payloads(&attached, "quote-update").len() == 1
        })
        .await,
        "the shown bar and quote are published"
    );
    let bar_events = event_payloads(&attached, "bar-update");
    let mut chart_ids: Vec<&str> = bar_events
        .iter()
        .map(|payload| {
            payload["chartId"]
                .as_str()
                .expect("a bar update names its chart")
        })
        .collect();
    chart_ids.sort();
    assert_eq!(chart_ids, vec!["main", SECOND_CHART]);
    assert_eq!(
        event_payloads(&attached, "quote-update").len(),
        1,
        "a quote update is published once"
    );

    send_bar_update(&mut attached, "bar-unshown", GBPUSD, M1_TIMEFRAME).await;
    let unshown_prices = ["1.30000", "1.30020", "1.30010"];
    send_quote_update(&mut attached, "quote-unshown", GBPUSD, unshown_prices).await;
    assert_ea_session_alive(&mut attached, "hb-unshown", 1).await;

    assert_eq!(
        event_payloads(&attached, "bar-update").len(),
        2,
        "a bar no chart shows emits no bar-update"
    );
    assert_eq!(
        event_payloads(&attached, "quote-update").len(),
        1,
        "a quote no chart shows emits no quote-update"
    );
}

#[tokio::test]
async fn a_window_answer_fills_only_the_chart_that_asked_for_it() {
    let (mut attached, second) = attach_two_chart_reader().await;
    expect_second_window(&second);
    let held_quote = QuoteView {
        symbol: EURUSD.into(),
        time_ms: 1_000,
        bid: "1.10000".into(),
        ask: "1.10020".into(),
        last: "1.10010".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    };
    let chart = &attached.harness.state;
    *chart.quote.lock().expect("quote mutex poisoned") = Some(held_quote);

    answer_window(&mut attached, SECOND_WINDOW_ID, GBPUSD, M5_TIMEFRAME).await;

    assert!(
        wait_until(FRAME_DEADLINE, || market_snapshot_for(&attached, GBPUSD)
            .is_some())
        .await,
        "the snapshot of GBPUSD is published"
    );
    let published = market_snapshot_for(&attached, GBPUSD).expect("the snapshot is published");
    assert_eq!(published["chartId"], SECOND_CHART);
    assert_eq!(published["symbol"], GBPUSD);
    assert_eq!(published["timeframe"], M5_TIMEFRAME);
    assert_eq!(published["complete"], true);
    assert_eq!(published["candles"].as_array().expect("array").len(), 2);
    // The active chart keeps its own quote.
    let chart = &attached.harness.state;
    let quote = chart.quote.lock().expect("quote mutex poisoned").clone();
    let kept = quote.expect("the active chart's quote is kept");
    assert_eq!(kept.symbol, EURUSD);
    // Only the chart that asked for the window holds it.
    let slot = &chart.market;
    assert!(
        slot.lock().expect("market mutex poisoned").symbol.is_none(),
        "the active chart's market stays untouched"
    );
    let expected = &second.expected_history;
    assert!(expected.lock().expect("history mutex poisoned").is_none());
    // The EA follows one feed, the active chart's: this answer queues none.
    let feed = &chart.pending_chart_feed;
    assert!(feed.lock().expect("chart feed mutex poisoned").is_none());
    assert!(
        attached.ea.recv(QUIET_DEADLINE).await.is_none(),
        "no chart feed is sent for another chart's window"
    );
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn a_page_answer_is_published_with_the_chart_that_asked_for_it() {
    let (mut attached, second) = attach_two_chart_reader().await;
    let request = HistoryRequest {
        symbol: GBPUSD.into(),
        timeframe: M5_TIMEFRAME.into(),
        bars: 1000,
        before_ms: Some(1_000),
    };
    *second
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = Some((SECOND_PAGE_ID.to_owned(), request));
    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-page",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": SECOND_PAGE_ID,
            "symbol": GBPUSD,
            "timeframe": M5_TIMEFRAME,
            "complete": false,
            "before_ms": 1_000,
            "candles": [candle_json(-1_000), candle_json(0)],
        }),
    );
    attached.service.send(answer).await.unwrap();

    let published = published_event(&attached, "history-page").await;
    assert_eq!(published["chartId"], SECOND_CHART);
    assert_eq!(published["symbol"], GBPUSD);
    assert_eq!(published["timeframe"], M5_TIMEFRAME);
    assert_eq!(published["beforeMs"], 1_000);
    assert_eq!(published["complete"], false);
    assert_eq!(published["candles"].as_array().expect("array").len(), 2);
    let page = &second.expected_history_page;
    assert!(page.lock().expect("history page mutex poisoned").is_none());
    // A page never replaces the market snapshot the chart shows.
    assert!(market_snapshot_for(&attached, GBPUSD).is_none());
}

#[tokio::test]
async fn a_failed_window_names_the_chart_that_awaited_it_and_spares_the_others() {
    let (mut attached, second) = attach_two_chart_reader().await;
    expect_second_window(&second);
    let session = attached.handshake.session.clone();

    send_history_error(
        &mut attached,
        SECOND_WINDOW_ID,
        &session,
        WINDOW_SYNC_TIMEOUT,
    )
    .await;

    let published = published_event(&attached, "history-unavailable").await;
    assert_eq!(published["chartId"], SECOND_CHART);
    assert_eq!(published["symbol"], GBPUSD);
    assert_eq!(published["timeframe"], M5_TIMEFRAME);
    let expected = &second.expected_history;
    assert!(expected.lock().expect("history mutex poisoned").is_none());
    // The active chart still awaits its own window.
    let awaiting = &attached.harness.state.expected_history;
    let awaited = awaiting.lock().expect("history mutex poisoned").clone();
    assert_eq!(awaited.map(|(id, _)| id), Some(attached.window_id.clone()));
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn an_answer_for_a_chart_closed_meanwhile_is_dropped() {
    let (mut attached, second) = attach_two_chart_reader().await;
    expect_second_window(&second);
    let registry = &attached.harness.state.charts;
    registry
        .lock()
        .expect("chart registry mutex poisoned")
        .show(vec![ChartId::default()], ChartId::default())
        .expect("closing the second chart should succeed");

    answer_window(&mut attached, SECOND_WINDOW_ID, GBPUSD, M5_TIMEFRAME).await;
    // The history connection is in-order, so this ack proves the answer was
    // dispatched before the assertions below.
    ack_history_heartbeat(&mut attached, "hb-closed", 1).await;

    assert!(
        market_snapshot_for(&attached, GBPUSD).is_none(),
        "an answer for a closed chart is dropped"
    );
    assert!(!attached.harness.events.has_event("history-page"));
    let slot = &attached.harness.state.market;
    assert!(slot.lock().expect("market mutex poisoned").symbol.is_none());
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn a_bar_of_another_symbol_leaves_the_ea_session_alive() {
    let mut attached = attach_reader_with_answered_window().await;
    send_bar_update(&mut attached, "bar-other-symbol", GBPUSD, M1_TIMEFRAME).await;

    assert_ea_session_alive(&mut attached, "hb-other-bar", 1).await;

    assert!(
        !attached.harness.events.has_event("bar-update"),
        "a bar of another symbol is dropped, not published"
    );
}

#[tokio::test]
async fn a_new_session_drops_the_tick_bars_read_of_every_chart() {
    let (state, second) = two_open_charts_on_the_old_session();
    let charts = [("the default chart", &state), ("the second chart", &second)];
    for (name, chart) in charts {
        chart.market.lock().expect("market mutex poisoned").symbol = Some(EURUSD.into());
        start_tick_read(chart).expect("the chart shows its tick interval");
        assert!(holds_tick_read(chart), "{name} holds its tick bars read");
    }

    attach_reader(state.clone()).await;

    for (name, chart) in charts {
        assert!(!holds_tick_read(chart), "the new session drops {name}");
    }
}

/// Starts the tick bars read of `chart`'s tick interval, the newest instant the bridge knows.
fn start_tick_read(chart: &BridgeState) -> Result<(), String> {
    let grouping = ChartTickGroupingInput::Ticks {
        count: TICK_BAR_TICKS,
    };
    show_chart_tick_bars_inner(
        chart,
        EURUSD.into(),
        TICK_INTERVAL.into(),
        grouping,
        None,
        None,
        TICK_NEWEST_MS,
    )
}

fn holds_tick_read(chart: &BridgeState) -> bool {
    chart
        .chart_tick_read
        .lock()
        .expect("chart tick read mutex poisoned")
        .is_some()
}

#[tokio::test]
async fn a_new_session_drops_the_footprint_feed_of_every_chart() {
    let (state, second) = two_open_charts_on_the_old_session();
    let charts = [("the default chart", &state), ("the second chart", &second)];
    for (name, chart) in charts {
        follow_forming_footprint(chart);
        assert!(
            follows_a_forming_footprint(chart),
            "{name} follows a forming footprint"
        );
    }

    attach_reader(state.clone()).await;

    for (name, chart) in charts {
        assert!(
            !follows_a_forming_footprint(chart),
            "the new session drops {name}'s footprint feed"
        );
    }
}

/// Seeds `chart`'s footprint feed with a single bar the read end catches mid-bar, so the
/// feed follows that forming bar.
fn follow_forming_footprint(chart: &BridgeState) {
    let read_end_ms = TICK_NEWEST_MS + 1;
    let window = [trading_core::protocol::MarketCandle {
        time_ms: TICK_NEWEST_MS,
        open: "1.10000".into(),
        high: "1.10100".into(),
        low: "1.09900".into(),
        close: "1.10050".into(),
        tick_volume: 1,
        spread: 0,
        real_volume: 0,
    }];
    let forming =
        crate::footprint_feed::forming_bars(&window, read_end_ms).expect("the bar is forming");
    let mut feed = chart
        .footprint_feed
        .lock()
        .expect("footprint feed mutex poisoned");
    let _ = feed.start(
        crate::footprint_feed::footprint_window(&window, read_end_ms),
        trading_core::protocol::PriceBasis::Bid,
        FOOTPRINT_PAGE_BOUND,
    );
    let _ = feed.follow_forming_bar(forming, std::time::Instant::now(), FOOTPRINT_PAGE_BOUND);
}

fn follows_a_forming_footprint(chart: &BridgeState) -> bool {
    chart
        .footprint_feed
        .lock()
        .expect("footprint feed mutex poisoned")
        .live_edge_ms()
        .is_some()
}
