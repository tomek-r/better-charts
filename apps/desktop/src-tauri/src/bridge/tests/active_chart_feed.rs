//! Regression tests for the live feed after a chart switch: quotes and bars
//! follow the active chart even when they arrive on the first chart's handle,
//! and a late bar of the previous chart is dropped instead of ending the
//! session.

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

/// Makes `chart_id` show `symbol` on `timeframe` with `candles`.
fn give_market(
    bridge: &BridgeState,
    chart_id: &str,
    symbol: &str,
    timeframe: &str,
    candles: Vec<MarketCandle>,
) {
    let chart = bridge
        .for_chart(Some(chart_id))
        .expect("the chart should be open");
    *chart.market.lock().unwrap() = MarketSnapshot {
        symbol: Some(symbol.into()),
        timeframe: Some(timeframe.into()),
        complete: true,
        candles,
    };
}

/// The `(time_ms, close)` pairs of the candles `chart_id` shows.
fn chart_candles(bridge: &BridgeState, chart_id: &str) -> Vec<(i64, String)> {
    let chart = bridge
        .for_chart(Some(chart_id))
        .expect("the chart should be open");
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

/// The handle of the first chart, like the app's managed state, after the
/// second chart was made active: the first shows NAS on M1, the active second
/// chart shows EURUSD on M5 with one candle.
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
fn the_active_charts_quote_is_accepted_on_the_first_charts_handle() {
    let bridge = bridge_with_eurusd_chart_active();
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());

    let accepted = accept_quote(&events, &bridge, SESSION, quote_update("EURUSD"))
        .expect("the active chart's quote should be accepted");

    assert_eq!(accepted.symbol, "EURUSD");
    assert!(
        accept_quote(&events, &bridge, SESSION, quote_update("NAS")).is_none(),
        "a quote of the previous chart should be dropped"
    );
}

#[test]
fn an_active_chart_bar_lands_only_in_the_active_charts_market() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("EURUSD", "M5", candle(2_000, "1.1002"));

    assert_eq!(
        accept_bar_update(&bridge, SESSION, &bar),
        BarUpdateAcceptance::Applied
    );

    assert_eq!(
        chart_candles(&bridge, SECOND_CHART),
        expected_candles(&[(1_000, "1.1001"), (2_000, "1.1002")])
    );
    assert_eq!(
        chart_candles(&bridge, MAIN_CHART),
        expected_candles(&[(1_000, "1.0300")])
    );
}

#[test]
fn a_late_bar_of_the_previous_chart_is_stale() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("NAS", "M1", candle(2_000, "1.0500"));

    assert_eq!(
        accept_bar_update(&bridge, SESSION, &bar),
        BarUpdateAcceptance::Stale
    );
}

#[test]
fn a_bar_of_the_active_symbol_on_another_timeframe_is_stale() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("EURUSD", "M1", candle(2_000, "1.1002"));

    assert_eq!(
        accept_bar_update(&bridge, SESSION, &bar),
        BarUpdateAcceptance::Stale
    );
}

#[test]
fn a_malformed_bar_of_the_active_chart_is_invalid() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("EURUSD", "M5", malformed_candle(2_000));

    assert_eq!(
        accept_bar_update(&bridge, SESSION, &bar),
        BarUpdateAcceptance::Invalid
    );
}

#[test]
fn a_bar_with_an_unsupported_timeframe_is_invalid() {
    let bridge = bridge_with_eurusd_chart_active();
    let bar = bar_update("GBPUSD", "X9", candle(2_000, "1.2500"));

    assert_eq!(
        accept_bar_update(&bridge, SESSION, &bar),
        BarUpdateAcceptance::Invalid
    );
}
