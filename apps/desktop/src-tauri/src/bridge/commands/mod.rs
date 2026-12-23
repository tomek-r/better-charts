//! The frontend command surface of the bridge, grouped by domain:
//! market/control traffic ([`market`]), draft preflight — risk preview and
//! order check ([`draft`]) — and gated order submission ([`execution`]).
//! Every item is re-exported here so the rest of the bridge (and the test
//! suite) keeps referring to them through the module prelude.

pub(crate) mod charts;
pub(crate) mod draft;
pub(crate) mod execution;
pub(crate) mod market;
pub(crate) mod partial_close_gate;

pub(crate) use self::charts::*;
pub(crate) use self::draft::*;
pub(crate) use self::execution::*;
pub(crate) use self::market::*;

use super::BridgeState;
use trading_core::protocol::OrderSide;

/// Whether a session is live. Every queueing command refuses an absent one with
/// the same words, exactly where it used to check.
fn require_connected(state: &BridgeState) -> Result<(), String> {
    if !state.has_session() {
        return Err("bridge is not connected".into());
    }
    Ok(())
}

/// Whether the connected EA negotiated `timeframe` in its handshake.
fn require_supported_timeframe(state: &BridgeState, timeframe: &str) -> Result<(), String> {
    let status = state.status.lock().expect("bridge status mutex poisoned");
    if status
        .supported_timeframes
        .iter()
        .any(|supported| supported == timeframe)
    {
        return Ok(());
    }
    Err("timeframe is not supported by the connected EA".into())
}

/// Whether `chart` shows `symbol`.
fn shows_symbol(chart: &BridgeState, symbol: &str) -> bool {
    chart
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .as_deref()
        == Some(symbol)
}

/// Whether `symbol` is the symbol the active chart shows.
fn chart_symbol_is(state: &BridgeState, symbol: &str) -> bool {
    shows_symbol(&state.active_chart(), symbol)
}

/// Parses the snake_case wire/Tauri spelling of an order side.
fn parse_order_side(side: &str) -> Result<OrderSide, String> {
    match side {
        "buy" => Ok(OrderSide::Buy),
        "sell" => Ok(OrderSide::Sell),
        _ => Err("invalid order side".into()),
    }
}
