//! The watchlist's quote feed: the frontend's watched symbols travel to the EA
//! as one `watch_quotes_request`, and the EA answers with `watch_quotes` frames
//! the bridge publishes to the window. Display only: nothing here feeds the
//! order ticket, risk or a dispatch gate.

use super::watch_daily::WatchDailyCloses;
use super::{bridge_emit, claim_for_session, session_gate, BridgeState, Inbound, InboundOutcome};
use serde::Serialize;
use std::time::Instant;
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
    let watched = request.symbols.clone();
    *state
        .watched_symbols
        .lock()
        .expect("watched symbols mutex poisoned") = watched.clone();
    state
        .watch_daily
        .lock()
        .expect("watch daily mutex poisoned")
        .watch_list_changed(&watched);
    *state
        .pending_watch_quotes
        .lock()
        .expect("watch quotes mutex poisoned") = Some(request);
    state.wake_outbound();
    Ok(())
}

/// `watch_quotes`: accept a frame only from a session that negotiated the feed,
/// keep the entries of the latest watched list, store and publish the quotes
/// with their daily change, and wake the history read only when a symbol is due.
pub(crate) async fn watch_quotes_frame(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(frame) = serde_json::from_value::<WatchQuotes>(message.payload) else {
        return invalid_watch_quotes();
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        if !supports_watch_quotes(inbound.state) || frame.validate().is_err() {
            return invalid_watch_quotes();
        }
        let watched = inbound
            .state
            .watched_symbols
            .lock()
            .expect("watched symbols mutex poisoned")
            .clone();
        let Some(frame) = accept_watch_quotes(&watched, frame) else {
            return InboundOutcome::Continue;
        };
        let (view, due) = {
            let mut daily = inbound
                .state
                .watch_daily
                .lock()
                .expect("watch daily mutex poisoned");
            daily.store_quotes(&frame.quotes);
            let view = WatchQuotesView::from_frame(frame, &daily);
            let due = daily.any_due(&watched, Instant::now());
            (view, due)
        };
        bridge_emit(inbound.events, "watch-quotes", view);
        if due {
            inbound.state.wake_history();
        }
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// Republishes one watched symbol's newest quote, with the change its stored
/// daily close gives it.
pub(crate) fn publish_watch_quote(inbound: &Inbound<'_>, symbol: &str) {
    let is_watched = inbound
        .state
        .watched_symbols
        .lock()
        .expect("watched symbols mutex poisoned")
        .iter()
        .any(|watched| watched == symbol);
    if !is_watched {
        return;
    }
    let view = {
        let daily = inbound
            .state
            .watch_daily
            .lock()
            .expect("watch daily mutex poisoned");
        let Some(quote) = daily.quote(symbol) else {
            return;
        };
        WatchQuotesView {
            quotes: vec![WatchQuoteView::from_quote(quote, &daily)],
            unavailable: Vec::new(),
        }
    };
    bridge_emit(inbound.events, "watch-quotes", view);
}

/// Keeps only the entries that name a symbol of the latest watched list: an
/// entry for another symbol belongs to an older list, and `None` means nothing
/// is left to publish.
pub(crate) fn accept_watch_quotes(
    watched: &[String],
    mut frame: WatchQuotes,
) -> Option<WatchQuotes> {
    frame.quotes.retain(|quote| watched.contains(&quote.symbol));
    frame.unavailable.retain(|symbol| watched.contains(symbol));
    if frame.quotes.is_empty() && frame.unavailable.is_empty() {
        return None;
    }
    Some(frame)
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
    pub(crate) change: Option<String>,
    pub(crate) change_percent: Option<String>,
}

impl WatchQuotesView {
    fn from_frame(frame: WatchQuotes, daily: &WatchDailyCloses) -> Self {
        let WatchQuotes {
            quotes,
            unavailable,
        } = frame;
        Self {
            quotes: quotes
                .iter()
                .map(|quote| WatchQuoteView::from_quote(quote, daily))
                .collect(),
            unavailable,
        }
    }
}

impl WatchQuoteView {
    fn from_quote(quote: &WatchQuote, daily: &WatchDailyCloses) -> Self {
        let (change, change_percent) = match daily.change_for(quote) {
            Some(change) => (Some(change.change), Some(change.percent)),
            None => (None, None),
        };
        Self {
            symbol: quote.symbol.clone(),
            last_price: quote.last_price().map(str::to_owned),
            time_ms: quote.tick.as_ref().map(|tick| tick.time_ms),
            is_open: quote.is_open,
            change,
            change_percent,
        }
    }
}
