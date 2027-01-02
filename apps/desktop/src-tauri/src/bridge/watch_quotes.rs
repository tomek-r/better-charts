//! The watchlist's quote feed: the frontend's watched symbols travel to the EA
//! as one `watch_quotes_request`, and the EA answers with `watch_quotes` frames
//! the bridge publishes to the window. Display only: nothing here feeds the
//! order ticket, risk or a dispatch gate.

use super::{bridge_emit, claim_for_session, session_gate, BridgeState, Inbound, InboundOutcome};
use serde::Serialize;
use trading_core::protocol::{Envelope, ErrorCode, WatchQuote, WatchQuotes, WatchQuotesRequest};

/// Off until the connected EA's hello reports the capability.
pub(crate) fn supports_watch_quotes(state: &BridgeState) -> bool {
    *state
        .watch_quotes
        .lock()
        .expect("watch quotes capability mutex poisoned")
}

/// Queues the watched symbols the window wants quotes for; an empty list stops
/// the feed, and a filled list needs a live session whose EA negotiated it.
pub(crate) fn watch_quotes_inner(state: &BridgeState, symbols: Vec<String>) -> Result<(), String> {
    let request = WatchQuotesRequest { symbols };
    request.validate().map_err(str::to_owned)?;
    let _gate = session_gate(state)?;
    let connected = state.has_session();
    let supported = supports_watch_quotes(state);
    if request.symbols.is_empty() && !(connected && supported) {
        return Ok(());
    }
    if !connected {
        return Err("MetaTrader 5 is not connected".into());
    }
    if !supported {
        return Err("The Expert Advisor in MetaTrader 5 does not send watchlist prices".into());
    }
    *state
        .watched_symbols
        .lock()
        .expect("watched symbols mutex poisoned") = request.symbols.clone();
    *state
        .pending_watch_quotes
        .lock()
        .expect("watch quotes mutex poisoned") = Some(request);
    state.wake_outbound();
    Ok(())
}

/// `watch_quotes`: accept a frame only from a session that negotiated the feed,
/// keep the entries of the latest watched list and publish what is left.
pub(crate) async fn watch_quotes_frame(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(frame) = serde_json::from_value::<WatchQuotes>(message.payload) else {
        return invalid_watch_quotes();
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        if !supports_watch_quotes(inbound.state) || frame.validate().is_err() {
            return invalid_watch_quotes();
        }
        let view = {
            let watched = inbound
                .state
                .watched_symbols
                .lock()
                .expect("watched symbols mutex poisoned");
            accept_watch_quotes(&watched, frame)
        };
        if let Some(view) = view {
            bridge_emit(inbound.events, "watch-quotes", view);
        }
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// Keeps only the entries that name a symbol of the latest watched list: an
/// entry for another symbol belongs to an older list, and `None` means nothing
/// is left to publish.
pub(crate) fn accept_watch_quotes(
    watched: &[String],
    mut frame: WatchQuotes,
) -> Option<WatchQuotesView> {
    frame.quotes.retain(|quote| watched.contains(&quote.symbol));
    frame.unavailable.retain(|symbol| watched.contains(symbol));
    if frame.quotes.is_empty() && frame.unavailable.is_empty() {
        return None;
    }
    Some(frame.into())
}

fn invalid_watch_quotes() -> InboundOutcome {
    InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid watch quotes")
}

/// camelCase payload of the `watch-quotes` Tauri event. Display only.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WatchQuotesView {
    pub(crate) quotes: Vec<WatchQuoteView>,
    pub(crate) unavailable: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WatchQuoteView {
    pub(crate) symbol: String,
    pub(crate) last_price: Option<String>,
    pub(crate) time_ms: Option<i64>,
    pub(crate) is_open: bool,
}

impl From<WatchQuotes> for WatchQuotesView {
    fn from(frame: WatchQuotes) -> Self {
        Self {
            quotes: frame.quotes.into_iter().map(WatchQuoteView::from).collect(),
            unavailable: frame.unavailable,
        }
    }
}

impl From<WatchQuote> for WatchQuoteView {
    fn from(quote: WatchQuote) -> Self {
        let last_price = quote.last_price().map(str::to_owned);
        let time_ms = quote.tick.as_ref().map(|tick| tick.time_ms);
        Self {
            symbol: quote.symbol,
            last_price,
            time_ms,
            is_open: quote.is_open,
        }
    }
}
