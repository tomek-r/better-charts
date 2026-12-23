//! Handler for the EA's `tick_stream` frames: the chart symbol's ticks, pushed
//! as the EA reads them, extend the host's live tick stream.

use super::{claim_for_session, Inbound, InboundOutcome};
use trading_core::protocol::{Envelope, ErrorCode, TickStream};

/// `tick_stream`: keep the chart symbol's pushed ticks for the live tick reads.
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
        // The stream holds the chart symbol alone: a frame of another symbol is
        // from before a chart symbol change and has nowhere to go.
        let chart_symbol = inbound
            .state
            .active_market()
            .lock()
            .expect("market mutex poisoned")
            .symbol
            .clone();
        if chart_symbol.as_deref() != Some(frame.symbol.as_str()) {
            return InboundOutcome::Continue;
        }
        inbound
            .state
            .live_ticks
            .lock()
            .expect("live ticks mutex poisoned")
            .extend(&frame);
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}
