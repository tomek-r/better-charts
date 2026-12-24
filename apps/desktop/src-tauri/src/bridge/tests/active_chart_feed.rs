//! Regression tests for the live feed of every open chart: a quote or a bar
//! follows every chart showing its symbol, whichever chart the handle works on,
//! and a bar no chart shows is dropped instead of ending the session.

use super::common::*;
use super::*;

/// The chart the bridge handle of these tests belongs to.
const MAIN_CHART: &str = "main";

/// The chart the tests make active.
const SECOND_CHART: &str = "second-chart";

/// The session the ready bridge serves.
const SESSION: &str = "session-1";

/// A candle of `time_ms` closing at `close`, with a high above its low.
fn candle(time_ms: i64, close: &str) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: "1.10000".into(),
        high: "1.20000".into(),
        low: "1.00000".into(),
        close: close.into(),
        tick_volume: 5,
        spread: 2,
        real_volume: 0,
    }
}

/// A candle of `time_ms` whose close is not a decimal.
fn malformed_candle(time_ms: i64) -> MarketCandle {
    candle(time_ms, "not-a-price")
}

/// The bar update `symbol` sends on `timeframe`, carrying `candle`.
fn bar_update(symbol: &str, timeframe: &str, candle: MarketCandle) -> BarUpdate {
    BarUpdate {
        symbol: symbol.into(),
        timeframe: timeframe.into(),
        candle,
    }
}

/// The quote `symbol` sends.
fn quote_update(symbol: &str) -> QuoteUpdate {
    QuoteUpdate {
        symbol: symbol.into(),
        time_ms: 1,
        bid: "1.10000".into(),
        ask: "1.10020".into(),
        last: "1.10010".into(),
        volume: 0,
        volume_real: "0".into(),
        flags: 6,
    }
}

/// Shows the first and the second chart with `active` active.
fn show_both_charts(bridge: &BridgeState, active: &str) {
    show_charts_inner(
        bridge,
        vec![MAIN_CHART.into(), SECOND_CHART.into()],
        active.into(),
    )
    .expect("showing both charts should succeed");
}

/// The handle of the open chart `chart_id`.
fn chart_handle(bridge: &BridgeState, chart_id: &str) -> BridgeState {
    bridge
        .for_chart(Some(chart_id))
        .expect("the chart should be open")
}

/// The market snapshot `symbol` shows on `timeframe`, with `candles`.
fn market_snapshot(symbol: &str, timeframe: &str, candles: Vec<MarketCandle>) -> MarketSnapshot {
    MarketSnapshot {
        symbol: Some(symbol.into()),
        timeframe: Some(timeframe.into()),
        complete: true,
        candles,
    }
}

/// Makes `chart_id` show `symbol` on `timeframe` with `candles`.
fn give_market(
    bridge: &BridgeState,
    chart_id: &str,
    symbol: &str,
    timeframe: &str,
    candles: Vec<MarketCandle>,
) {
    let chart = chart_handle(bridge, chart_id);
    *chart.market.lock().unwrap() = market_snapshot(symbol, timeframe, candles);
}

/// The `(time_ms, close)` pairs of the candles `chart_id` shows.
fn chart_candles(bridge: &BridgeState, chart_id: &str) -> Vec<(i64, String)> {
    let chart = chart_handle(bridge, chart_id);
    let market = chart.market.lock().unwrap();
    market
        .candles
        .iter()
        .map(|candle| (candle.time_ms, candle.close.clone()))
        .collect()
}

/// The candles `expected` describes, as `chart_candles` reads them.
fn expected_candles(expected: &[(i64, &str)]) -> Vec<(i64, String)> {
    expected
        .iter()
        .map(|(time_ms, close)| (*time_ms, (*close).to_owned()))
        .collect()
}

/// The quote `chart_id` holds.
fn chart_quote(bridge: &BridgeState, chart_id: &str) -> Option<QuoteView> {
    chart_handle(bridge, chart_id).quote.lock().unwrap().clone()
}

/// The symbol of the quote `chart_id` holds.
fn chart_quote_symbol(bridge: &BridgeState, chart_id: &str) -> Option<String> {
    chart_quote(bridge, chart_id).map(|quote| quote.symbol)
}

/// Shows the first and the second chart with the second one active: the first
/// shows NAS on M1, the active second one EURUSD on M5 with one candle.
fn bridge_with_eurusd_chart_active() -> BridgeState {
    let bridge = ready_bridge_for("NAS");
    show_both_charts(&bridge, MAIN_CHART);
    give_market(
        &bridge,
        MAIN_CHART,
        "NAS",
        "M1",
        vec![candle(1_000, "1.0300")],
    );
    give_market(
        &bridge,
        SECOND_CHART,
        "EURUSD",
        "M5",
        vec![candle(1_000, "1.1001")],
    );
    show_both_charts(&bridge, SECOND_CHART);
    // The EA offers both timeframes the charts show, so only an unknown text
    // is unsupported.
    bridge.status.lock().unwrap().supported_timeframes = vec!["M1".into(), "M5".into()];
    bridge
}

#[test]
fn a_background_charts_quote_lands_on_that_chart_alone() {
    let bridge = bridge_with_eurusd_chart_active();
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    let active = chart_handle(&bridge, SECOND_CHART);
    let background = chart_handle(&bridge, MAIN_CHART);
    accept_quote(&events, &active, SESSION, quote_update("EURUSD"))
        .expect("the active chart's quote should be accepted");

    let accepted = accept_quote(&events, &background, SESSION, quote_update("NAS"))
        .expect("the background chart's quote should be accepted");

    assert_eq!(accepted.symbol, "NAS");
    assert_eq!(
        chart_quote_symbol(&bridge, MAIN_CHART).as_deref(),
        Some("NAS")
    );
    assert_eq!(
        chart_quote_symbol(&bridge, SECOND_CHART).as_deref(),
        Some("EURUSD"),
        "the active chart keeps its own quote"
    );
}

#[test]
fn a_background_charts_bar_lands_on_that_chart_alone() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("NAS", "M1", candle(2_000, "1.0500"));

    let acceptance = accept_bar_update(&chart_handle(&bridge, MAIN_CHART), SESSION, &bar);

    assert_eq!(acceptance, BarUpdateAcceptance::Applied);
    assert_eq!(
        chart_candles(&bridge, MAIN_CHART),
        expected_candles(&[(1_000, "1.0300"), (2_000, "1.0500")])
    );
    assert_eq!(
        chart_candles(&bridge, SECOND_CHART),
        expected_candles(&[(1_000, "1.1001")]),
        "the active chart's candles stay"
    );
}

#[test]
fn two_charts_of_one_symbol_and_timeframe_both_take_the_bar() {
    let bridge = bridge_with_eurusd_chart_active();
    give_market(
        &bridge,
        MAIN_CHART,
        "EURUSD",
        "M5",
        vec![candle(1_000, "1.1001")],
    );
    let main = chart_handle(&bridge, MAIN_CHART);
    let second = chart_handle(&bridge, SECOND_CHART);
    let bar = bar_update("EURUSD", "M5", candle(2_000, "1.1002"));

    let first = accept_bar_update(&main, SESSION, &bar);
    let other = accept_bar_update(&second, SESSION, &bar);

    assert_eq!(first, BarUpdateAcceptance::Applied);
    assert_eq!(other, BarUpdateAcceptance::Applied);
    for chart_id in [MAIN_CHART, SECOND_CHART] {
        assert_eq!(
            chart_candles(&bridge, chart_id),
            expected_candles(&[(1_000, "1.1001"), (2_000, "1.1002")]),
            "both charts showing the symbol and timeframe take the bar"
        );
    }
}

#[test]
fn a_bar_no_chart_shows_is_stale() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("GBPUSD", "M1", candle(2_000, "1.2500"));

    for chart_id in [MAIN_CHART, SECOND_CHART] {
        assert_eq!(
            accept_bar_update(&chart_handle(&bridge, chart_id), SESSION, &bar),
            BarUpdateAcceptance::Stale,
            "{chart_id} shows no GBPUSD"
        );
    }
}

#[test]
fn a_bar_of_the_charts_symbol_on_another_timeframe_is_stale() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("EURUSD", "M1", candle(2_000, "1.1002"));

    assert_eq!(
        accept_bar_update(&chart_handle(&bridge, SECOND_CHART), SESSION, &bar),
        BarUpdateAcceptance::Stale
    );
}

#[test]
fn a_background_charts_symbol_change_keeps_the_active_charts_quote_and_order_check() {
    let bridge = bridge_with_eurusd_chart_active();
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    let active = chart_handle(&bridge, SECOND_CHART);
    let background = chart_handle(&bridge, MAIN_CHART);
    accept_quote(&events, &active, SESSION, quote_update("EURUSD"))
        .expect("the active chart's quote should be accepted");
    accept_quote(&events, &background, SESSION, quote_update("NAS"))
        .expect("the background chart's quote should be accepted");
    // The switch the fixture made cleared the order check the ready bridge
    // filled, so fill it again before the background chart changes symbol.
    *bridge.validated_order_check.lock().unwrap() = Some(ValidatedOrderCheck {
        result: OrderCheckResult {
            symbol: "EURUSD".into(),
            ..order_check_result_for_test()
        },
        draft_version: 7,
    });
    assert!(
        bridge.validated_order_check.lock().unwrap().is_some(),
        "the active chart holds a validated order check"
    );

    publish_market(
        &events,
        &background,
        SESSION,
        market_snapshot("GBPUSD", "M1", vec![candle(1_000, "1.2500")]),
    );

    assert!(
        bridge.validated_order_check.lock().unwrap().is_some(),
        "a background chart's symbol change leaves the validated order check alone"
    );
    assert_eq!(
        chart_quote_symbol(&bridge, MAIN_CHART),
        None,
        "the background chart's own quote belongs to the symbol it replaced"
    );
    assert_eq!(
        chart_quote_symbol(&bridge, SECOND_CHART).as_deref(),
        Some("EURUSD"),
        "another chart's symbol change leaves the active chart's quote alone"
    );
}

#[test]
fn a_malformed_bar_is_invalid() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("EURUSD", "M5", malformed_candle(2_000));

    assert_eq!(
        accept_bar_update(&chart_handle(&bridge, SECOND_CHART), SESSION, &bar),
        BarUpdateAcceptance::Invalid
    );
}

#[test]
fn a_bar_with_an_unsupported_timeframe_is_invalid() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("GBPUSD", "X9", candle(2_000, "1.2500"));

    assert_eq!(
        accept_bar_update(&chart_handle(&bridge, SECOND_CHART), SESSION, &bar),
        BarUpdateAcceptance::Invalid
    );
}
