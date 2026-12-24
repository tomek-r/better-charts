//! Every history answer reaches the open chart that asked for it, and the event
//! naming the answer names that chart. The bridge holds two charts, the first of
//! them active: an answer for the second chart touches only that chart's slots
//! and queues no feed for the EA, and an answer whose chart is gone is dropped.
use super::*;
use crate::bridge::chart_registry::ChartId;
use crate::bridge::chart_tick_bars::{show_chart_tick_bars_inner, ChartTickGroupingInput};
use crate::bridge::views::QuoteView;

/// The second open chart of these tests; the default chart stays active.
const SECOND_CHART: &str = "second-chart";

/// The window the second chart awaits.
pub(super) const SECOND_WINDOW_ID: &str = "rust-history-second";

/// The older-history page the second chart awaits.
const SECOND_PAGE_ID: &str = "rust-history-page-second";

/// What the history reader says about a window it could not synchronize.
pub(super) const WINDOW_SYNC_TIMEOUT: &str = "history synchronization timed out";

/// The symbol the active chart's quote names, another than the second chart's window.
const ACTIVE_QUOTE_SYMBOL: &str = "EURUSD";

/// The session the charts of the new-session tests held before the reader's session attached.
const OLD_SESSION: &str = "session-before-the-reader";

/// The symbol the charts of the tick bars test show, the tick interval they draw and the ticks each
/// of its bars groups.
const TICK_SYMBOL: &str = "EURUSD";
const TICK_INTERVAL: &str = "10T";
const TICK_BAR_TICKS: u32 = 10;

/// The newest instant the charts of the new-session tests read back from.
const TICK_NEWEST_MS: i64 = 1_715_680_800_000;

/// The page bound the footprint feeds of these tests follow.
const FOOTPRINT_PAGE_BOUND: u32 = 262_144;

fn second_chart_id() -> ChartId {
    ChartId::parse(SECOND_CHART).expect("chart id should be valid")
}

/// The bridge state with a second chart open beside its default one, the
/// default one still active.
fn two_open_charts() -> BridgeState {
    let state = BridgeState::default();
    state
        .charts
        .lock()
        .expect("chart registry mutex poisoned")
        .show(
            vec![ChartId::default(), second_chart_id()],
            ChartId::default(),
        )
        .expect("showing two charts should succeed");
    state
}

/// Two open charts held on `OLD_SESSION`: the bridge state and the handle of the
/// second chart.
fn two_open_charts_on_the_old_session() -> (BridgeState, BridgeState) {
    let state = two_open_charts();
    let second = state
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart is open");
    *state
        .current_session
        .lock()
        .expect("session mutex poisoned") = Some(OLD_SESSION.into());
    (state, second)
}

/// A bridge over two open charts with a history reader bound to its live EA
/// session, and the handle of the second chart.
pub(super) async fn attach_two_chart_reader() -> (Attached, BridgeState) {
    let state = two_open_charts();
    let attached = attach_reader(state.clone()).await;
    let second = state
        .for_chart(Some(SECOND_CHART))
        .expect("the second chart is open");
    (attached, second)
}

/// A bridge over `state` with a history reader bound to its live EA session.
async fn attach_reader(state: BridgeState) -> Attached {
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let harness = start_bridge_accepting(state, adapter).await;
    let hello = valid_hello(None);
    attach_history_reader_to(harness, hello, ServiceOffer::raw()).await
}

/// Expects the second chart's window, `SECOND_WINDOW_ID`, to be answered.
pub(super) fn expect_second_window(second: &BridgeState) {
    let request = HistoryRequest {
        symbol: "GBPUSD".into(),
        timeframe: "M5".into(),
        bars: trading_core::protocol::initial_history_bars(),
        before_ms: None,
    };
    *second
        .expected_history
        .lock()
        .expect("history mutex poisoned") = Some((SECOND_WINDOW_ID.to_owned(), request));
}

/// The quote the active chart holds while another chart's window is answered.
fn active_chart_quote() -> QuoteView {
    QuoteView {
        symbol: ACTIVE_QUOTE_SYMBOL.into(),
        time_ms: 1_000,
        bid: "1.10000".into(),
        ask: "1.10020".into(),
        last: "1.10010".into(),
        volume: 1,
        volume_real: "1".into(),
        flags: 0,
    }
}

/// Answers the window `request_id` on the history connection with two candles
/// of `symbol` `timeframe`.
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

/// The `market-snapshot` payload the bridge published for `symbol`, if any.
fn market_snapshot_for(attached: &Attached, symbol: &str) -> Option<serde_json::Value> {
    attached
        .harness
        .events
        .events()
        .into_iter()
        .filter(|(event, _)| event == "market-snapshot")
        .map(|(_, payload)| payload)
        .find(|payload| payload["symbol"] == symbol)
}

/// Waits for the `market-snapshot` of `symbol` and returns its payload.
async fn published_market_snapshot(attached: &Attached, symbol: &str) -> serde_json::Value {
    assert!(
        wait_until(FRAME_DEADLINE, || market_snapshot_for(attached, symbol)
            .is_some())
        .await,
        "the snapshot of {symbol} is published"
    );
    market_snapshot_for(attached, symbol).expect("the snapshot is published")
}

/// Waits for `event` and returns its payload.
pub(super) async fn published_event(attached: &Attached, event: &str) -> serde_json::Value {
    assert!(
        wait_until(FRAME_DEADLINE, || attached.harness.events.has_event(event)).await,
        "the {event} event is published"
    );
    emitted(&attached.harness, event)
}

/// The symbol and timeframe both open charts show in the bar and quote test.
const SHOWN_SYMBOL: &str = "EURUSD";
const SHOWN_TIMEFRAME: &str = "M5";

/// The payloads of every `event` the harness has emitted.
pub(super) fn event_payloads(attached: &Attached, event: &str) -> Vec<serde_json::Value> {
    attached
        .harness
        .events
        .events()
        .into_iter()
        .filter(|(name, _)| name == event)
        .map(|(_, payload)| payload)
        .collect()
}

/// Makes both open charts show `symbol` and `timeframe`.
fn show_on_both_charts(attached: &Attached, second: &BridgeState, symbol: &str, timeframe: &str) {
    for chart in [&attached.harness.state, second] {
        let mut market = chart.market.lock().expect("market mutex poisoned");
        market.symbol = Some(symbol.into());
        market.timeframe = Some(timeframe.into());
    }
}

#[tokio::test]
async fn bar_and_quote_updates_are_published_for_the_charts_that_show_them() {
    let (mut attached, second) = attach_two_chart_reader().await;
    show_on_both_charts(&attached, &second, SHOWN_SYMBOL, SHOWN_TIMEFRAME);

    let bar = BridgeClient::envelope(
        MessageType::BarUpdate,
        "bar-shown",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": SHOWN_SYMBOL,
            "timeframe": SHOWN_TIMEFRAME,
            "candle": candle_json(1_000),
        }),
    );
    attached.ea.send(bar).await.unwrap();
    let quote = BridgeClient::envelope(
        MessageType::QuoteUpdate,
        "quote-shown",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": SHOWN_SYMBOL,
            "time_ms": 1_000,
            "bid": "1.10000",
            "ask": "1.10020",
            "last": "1.10010",
            "volume": 1,
            "volume_real": "1",
            "flags": 0,
        }),
    );
    attached.ea.send(quote).await.unwrap();

    let _ = published_event(&attached, "bar-update").await;
    let _ = published_event(&attached, "quote-update").await;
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

    let unshown_bar = BridgeClient::envelope(
        MessageType::BarUpdate,
        "bar-unshown",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": "GBPUSD",
            "timeframe": "M1",
            "candle": candle_json(1_000),
        }),
    );
    attached.ea.send(unshown_bar).await.unwrap();
    let unshown_quote = BridgeClient::envelope(
        MessageType::QuoteUpdate,
        "quote-unshown",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": "GBPUSD",
            "time_ms": 1_000,
            "bid": "1.30000",
            "ask": "1.30020",
            "last": "1.30010",
            "volume": 1,
            "volume_real": "1",
            "flags": 0,
        }),
    );
    attached.ea.send(unshown_quote).await.unwrap();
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
    *attached
        .harness
        .state
        .quote
        .lock()
        .expect("quote mutex poisoned") = Some(active_chart_quote());

    answer_window(&mut attached, SECOND_WINDOW_ID, "GBPUSD", "M5").await;

    let published = published_market_snapshot(&attached, "GBPUSD").await;
    assert_eq!(published["chartId"], SECOND_CHART);
    assert_eq!(published["symbol"], "GBPUSD");
    assert_eq!(published["timeframe"], "M5");
    assert_eq!(published["complete"], true);
    assert_eq!(published["candles"].as_array().expect("array").len(), 2);
    // The active chart keeps its own quote.
    let quote = attached
        .harness
        .state
        .quote
        .lock()
        .expect("quote mutex poisoned")
        .clone();
    let kept = quote.expect("the active chart's quote is kept");
    assert_eq!(kept.symbol, ACTIVE_QUOTE_SYMBOL);
    // Only the chart that asked for the window holds it.
    assert!(
        attached
            .harness
            .state
            .market
            .lock()
            .expect("market mutex poisoned")
            .symbol
            .is_none(),
        "the active chart's market stays untouched"
    );
    assert!(second
        .expected_history
        .lock()
        .expect("history mutex poisoned")
        .is_none());
    // The EA follows one feed, the active chart's: this answer queues none.
    assert!(attached
        .harness
        .state
        .pending_chart_feed
        .lock()
        .expect("chart feed mutex poisoned")
        .is_none());
    assert!(
        attached.ea.recv(QUIET_DEADLINE).await.is_none(),
        "no chart feed is sent for another chart's window"
    );
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn a_page_answer_is_published_with_the_chart_that_asked_for_it() {
    let (mut attached, second) = attach_two_chart_reader().await;
    let page = HistoryRequest {
        symbol: "GBPUSD".into(),
        timeframe: "M5".into(),
        bars: 1000,
        before_ms: Some(1_000),
    };
    *second
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = Some((SECOND_PAGE_ID.to_owned(), page));

    let answer = BridgeClient::envelope(
        MessageType::HistorySnapshot,
        "snap-page",
        Some(&attached.handshake.session),
        serde_json::json!({
            "request_id": SECOND_PAGE_ID,
            "symbol": "GBPUSD",
            "timeframe": "M5",
            "complete": false,
            "before_ms": 1_000,
            "candles": [candle_json(-1_000), candle_json(0)],
        }),
    );
    attached.service.send(answer).await.unwrap();

    let published = published_event(&attached, "history-page").await;
    assert_eq!(published["chartId"], SECOND_CHART);
    assert_eq!(published["symbol"], "GBPUSD");
    assert_eq!(published["timeframe"], "M5");
    assert_eq!(published["beforeMs"], 1_000);
    assert_eq!(published["complete"], false);
    assert_eq!(published["candles"].as_array().expect("array").len(), 2);
    assert!(second
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned")
        .is_none());
    // A page never replaces the market snapshot the chart shows.
    assert!(market_snapshot_for(&attached, "GBPUSD").is_none());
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
    assert_eq!(published["symbol"], "GBPUSD");
    assert_eq!(published["timeframe"], "M5");
    assert!(second
        .expected_history
        .lock()
        .expect("history mutex poisoned")
        .is_none());
    // The active chart still awaits its own window.
    let awaited = attached
        .harness
        .state
        .expected_history
        .lock()
        .expect("history mutex poisoned")
        .clone();
    assert_eq!(awaited.map(|(id, _)| id), Some(attached.window_id.clone()));
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn an_answer_for_a_chart_closed_meanwhile_is_dropped() {
    let (mut attached, second) = attach_two_chart_reader().await;
    expect_second_window(&second);
    attached
        .harness
        .state
        .charts
        .lock()
        .expect("chart registry mutex poisoned")
        .show(vec![ChartId::default()], ChartId::default())
        .expect("closing the second chart should succeed");

    answer_window(&mut attached, SECOND_WINDOW_ID, "GBPUSD", "M5").await;
    // The history connection is in-order, so this ack proves the answer was
    // dispatched before the assertions below.
    ack_history_heartbeat(&mut attached, "hb-closed", 1).await;

    assert!(
        market_snapshot_for(&attached, "GBPUSD").is_none(),
        "an answer for a closed chart is dropped"
    );
    assert!(!attached.harness.events.has_event("history-page"));
    assert!(attached
        .harness
        .state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .is_none());
    assert_ea_session_alive(&mut attached, "hb-window", 1).await;
}

#[tokio::test]
async fn a_bar_of_another_symbol_leaves_the_ea_session_alive() {
    let mut attached = attach_reader_with_answered_window().await;
    let bar = BridgeClient::envelope(
        MessageType::BarUpdate,
        "bar-other-symbol",
        Some(&attached.handshake.session),
        serde_json::json!({
            "symbol": "GBPUSD",
            "timeframe": "M1",
            "candle": candle_json(1_000),
        }),
    );
    attached.ea.send(bar).await.unwrap();

    assert_ea_session_alive(&mut attached, "hb-other-bar", 1).await;

    assert!(
        !attached.harness.events.has_event("bar-update"),
        "a bar of another symbol is dropped, not published"
    );
}

#[tokio::test]
async fn a_new_session_drops_the_tick_bars_read_of_every_chart() {
    let (state, second) = two_open_charts_on_the_old_session();
    for chart in [&state, &second] {
        chart.market.lock().expect("market mutex poisoned").symbol = Some(TICK_SYMBOL.into());
        start_tick_read(chart).expect("the chart shows its tick interval");
    }
    assert!(
        holds_tick_read(&state),
        "the default chart holds its tick bars read"
    );
    assert!(
        holds_tick_read(&second),
        "the second chart holds its tick bars read"
    );

    attach_reader(state.clone()).await;

    assert!(
        !holds_tick_read(&state),
        "the new session drops the default chart's read"
    );
    assert!(
        !holds_tick_read(&second),
        "the new session drops the second chart's read"
    );
}

/// Starts the tick bars read of `chart`'s tick interval, the newest instant the bridge knows.
fn start_tick_read(chart: &BridgeState) -> Result<(), String> {
    let grouping = ChartTickGroupingInput::Ticks {
        count: TICK_BAR_TICKS,
    };
    show_chart_tick_bars_inner(
        chart,
        TICK_SYMBOL.into(),
        TICK_INTERVAL.into(),
        grouping,
        None,
        None,
        TICK_NEWEST_MS,
    )
}

/// Whether `chart` holds a tick bars read.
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
    for chart in [&state, &second] {
        follow_forming_footprint(chart);
    }
    assert!(
        follows_a_forming_footprint(&state),
        "the default chart follows a forming footprint"
    );
    assert!(
        follows_a_forming_footprint(&second),
        "the second chart follows a forming footprint"
    );

    attach_reader(state.clone()).await;

    assert!(
        !follows_a_forming_footprint(&state),
        "the new session drops the default chart's footprint feed"
    );
    assert!(
        !follows_a_forming_footprint(&second),
        "the new session drops the second chart's footprint feed"
    );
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

/// Whether `chart`'s footprint feed follows a forming bar.
fn follows_a_forming_footprint(chart: &BridgeState) -> bool {
    chart
        .footprint_feed
        .lock()
        .expect("footprint feed mutex poisoned")
        .live_edge_ms()
        .is_some()
}
