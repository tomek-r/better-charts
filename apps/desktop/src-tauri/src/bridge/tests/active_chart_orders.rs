//! Regression tests: once a second chart is open, an order is judged against
//! the active chart's symbol, not the first chart's.
use super::common::*;
use super::dispatch::temp_adapter_state;
use super::*;
use crate::bridge::chart_registry::ChartId;

/// The second chart's id. Opening it makes it the active chart while `bridge`
/// stays a handle of the first chart, like the app's managed state.
const SECOND_CHART: &str = "second-chart";

/// Opens a second chart as the active one, showing `symbol` (`None`: the chart
/// has no symbol until its first tick).
fn open_active_second_chart(bridge: &BridgeState, symbol: Option<&str>) {
    let second = ChartId::parse(SECOND_CHART).unwrap();
    bridge
        .charts
        .lock()
        .unwrap()
        .show(vec![ChartId::default(), second.clone()], second)
        .unwrap();
    bridge
        .for_chart(Some(SECOND_CHART))
        .unwrap()
        .market
        .lock()
        .unwrap()
        .symbol = symbol.map(str::to_owned);
}

#[test]
fn an_order_for_the_active_chart_is_queued() {
    let (path, adapter) = temp_adapter_state();
    let bridge = ready_bridge_for("EURUSD");
    open_active_second_chart(&bridge, Some("EURUSD"));
    report_market_session(&bridge, "EURUSD", true);

    submit_valid_order(&bridge, &adapter, "EURUSD").unwrap();

    assert_eq!(
        adapter.queue_status().pending,
        1,
        "the active chart's symbol admits the order into the queue"
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn an_order_for_a_background_chart_is_refused() {
    let (path, adapter) = temp_adapter_state();
    let bridge = ready_bridge_for("NAS");
    open_active_second_chart(&bridge, Some("EURUSD"));
    report_market_session(&bridge, "NAS", true);

    assert_eq!(
        submit_valid_order(&bridge, &adapter, "NAS").unwrap_err(),
        "order symbol does not match active chart"
    );
    assert_eq!(
        adapter.queue_status().pending,
        0,
        "the background chart's order never reaches the queue"
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn an_active_chart_without_a_window_takes_no_order() {
    let (path, adapter) = temp_adapter_state();
    let bridge = ready_bridge_for("NAS");
    open_active_second_chart(&bridge, None);
    report_market_session(&bridge, "NAS", true);

    assert_eq!(
        submit_valid_order(&bridge, &adapter, "NAS").unwrap_err(),
        "market snapshot is unavailable"
    );
    assert_eq!(
        adapter.queue_status().pending,
        0,
        "an order cannot queue while the active chart has no symbol"
    );
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_closed_market_still_refuses_the_active_charts_order() {
    let (path, adapter) = temp_adapter_state();
    let bridge = ready_bridge_for("EURUSD");
    open_active_second_chart(&bridge, Some("EURUSD"));
    report_market_session(&bridge, "EURUSD", false);

    assert_eq!(
        submit_valid_order(&bridge, &adapter, "EURUSD").unwrap_err(),
        "market is closed for this symbol"
    );
    assert_eq!(
        adapter.queue_status().pending,
        0,
        "a closed session refuses the active chart's order"
    );
    let _ = std::fs::remove_file(path);
}
