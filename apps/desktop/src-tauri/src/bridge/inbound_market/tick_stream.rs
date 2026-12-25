//! Handler for the EA's `tick_stream` frames: the chart symbol's ticks, pushed
//! as the EA reads them, extend the live tick stream of every open chart
//! showing that symbol.

use super::{claim_for_session, BridgeState, Inbound, InboundOutcome};
use trading_core::protocol::{Envelope, ErrorCode, TickStream};

/// `tick_stream`: keep the pushed ticks for the live tick reads of every open
/// chart that shows the frame's symbol.
pub(crate) async fn tick_stream(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(frame) = serde_json::from_value::<TickStream>(message.payload) else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid tick stream");
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        let negotiated = *inbound
            .state
            .tick_stream
            .lock()
            .expect("tick stream capability mutex poisoned");
        if !negotiated {
            return InboundOutcome::ErrorFrame(
                ErrorCode::InvalidMessage,
                "tick stream not negotiated",
            );
        }
        let max_ticks = inbound
            .state
            .transfer_limits
            .lock()
            .expect("transfer limits mutex poisoned")
            .max_ticks_per_page;
        if frame.validate(max_ticks).is_err() {
            return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid tick stream");
        }
        for chart in inbound.state.open_charts() {
            extend_live_ticks_of_symbol(&chart, &frame);
        }
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// Extends the live ticks of `chart` with `frame` when the chart shows the frame's
/// symbol; a chart's stream holds its own symbol alone, so a frame of another
/// symbol has nowhere to go there.
fn extend_live_ticks_of_symbol(chart: &BridgeState, frame: &TickStream) {
    let chart_symbol = chart
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .clone();
    if chart_symbol.as_deref() != Some(frame.symbol.as_str()) {
        return;
    }
    chart
        .live_ticks
        .lock()
        .expect("live ticks mutex poisoned")
        .extend(frame);
}
