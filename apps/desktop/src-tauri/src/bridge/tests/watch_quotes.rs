//! Tests for the watchlist quote feed: the command, the inbound frames, the
//! negotiated capability and the event the bridge publishes for the window.

use super::common::*;
use super::*;
use trading_core::protocol::{
    AccountSnapshot, WatchQuote, WatchQuotes, WatchQuotesRequest, WatchTick,
};

const SESSION: &str = "session-1";

/// A bridge with a live session whose EA negotiated the watchlist feed.
fn bridge_with_watch_quotes() -> BridgeState {
    let bridge = BridgeState::default();
    *bridge.current_session.lock().unwrap() = Some(SESSION.into());
    *bridge.watch_quotes.lock().unwrap() = true;
    bridge
}

fn watch_quote(
    symbol: &str,
    tick: Option<WatchTick>,
    chart_mode: Option<u32>,
    is_open: bool,
) -> WatchQuote {
    WatchQuote {
        symbol: symbol.into(),
        tick,
        chart_mode,
        is_open,
    }
}

fn watch_tick(time_ms: i64, bid: &str, ask: &str, last: &str) -> WatchTick {
    WatchTick {
        time_ms,
        bid: bid.into(),
        ask: ask.into(),
        last: last.into(),
    }
}

fn frame_payload(frame: &WatchQuotes) -> serde_json::Value {
    serde_json::to_value(frame).expect("the watch quotes frame encodes")
}

fn watch_quotes_envelope(payload: serde_json::Value) -> Envelope {
    Envelope {
        v: PROTOCOL_VERSION,
        message_type: MessageType::WatchQuotes,
        id: "watch-1".into(),
        session_id: Some(SESSION.into()),
        sent_at_ms: 1,
        payload,
    }
}

/// Delivers one inbound `watch_quotes` frame to the bridge and returns its
/// outcome with the events it emitted.
async fn deliver_watch_quotes(
    bridge: &BridgeState,
    payload: serde_json::Value,
) -> (InboundOutcome, Arc<RecordedEvents>) {
    let events = Arc::new(RecordedEvents::default());
    let events_dyn: Arc<dyn BridgeEvents> = events.clone();
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());
    let inbound = Inbound {
        events: &events_dyn,
        state: bridge,
        adapter: &adapter,
        session_id: SESSION,
    };
    let outcome = watch_quotes_frame(&inbound, watch_quotes_envelope(payload)).await;
    (outcome, events)
}

#[test]
fn a_filled_watchlist_waits_for_the_terminal() {
    let bridge = bridge_with_watch_quotes();

    watch_quotes_inner(&bridge, vec!["EURUSD".into(), "GBPUSD".into()]).unwrap();

    assert_eq!(
        *bridge.pending_watch_quotes.lock().unwrap(),
        Some(WatchQuotesRequest {
            symbols: vec!["EURUSD".into(), "GBPUSD".into()],
        })
    );
    assert_eq!(
        *bridge.watched_symbols.lock().unwrap(),
        vec!["EURUSD".to_owned(), "GBPUSD".to_owned()]
    );
}

#[test]
fn the_same_watchlist_sent_again_is_queued_again() {
    let bridge = bridge_with_watch_quotes();
    let symbols = vec!["EURUSD".to_owned()];
    watch_quotes_inner(&bridge, symbols.clone()).unwrap();
    let _ = bridge.pending_watch_quotes.lock().unwrap().take();

    watch_quotes_inner(&bridge, symbols).unwrap();

    assert_eq!(
        *bridge.pending_watch_quotes.lock().unwrap(),
        Some(WatchQuotesRequest {
            symbols: vec!["EURUSD".into()],
        })
    );
}

#[test]
fn a_filled_watchlist_without_a_session_is_refused() {
    let bridge = BridgeState::default();
    *bridge.watch_quotes.lock().unwrap() = true;

    let refused = watch_quotes_inner(&bridge, vec!["EURUSD".into()]);

    assert_eq!(refused, Err("MetaTrader 5 is not connected".into()));
    assert!(bridge.pending_watch_quotes.lock().unwrap().is_none());
    assert!(bridge.watched_symbols.lock().unwrap().is_empty());
}

#[test]
fn a_filled_watchlist_without_the_capability_is_refused() {
    let bridge = BridgeState::default();
    *bridge.current_session.lock().unwrap() = Some(SESSION.into());

    let refused = watch_quotes_inner(&bridge, vec!["EURUSD".into()]);

    assert_eq!(
        refused,
        Err("The Expert Advisor in MetaTrader 5 does not send watchlist prices".into())
    );
    assert!(bridge.pending_watch_quotes.lock().unwrap().is_none());
}

#[test]
fn an_empty_watchlist_without_a_session_or_the_capability_does_nothing() {
    for (session, capability) in [(false, false), (true, false), (false, true)] {
        let bridge = BridgeState::default();
        if session {
            *bridge.current_session.lock().unwrap() = Some(SESSION.into());
        }
        *bridge.watch_quotes.lock().unwrap() = capability;

        assert_eq!(watch_quotes_inner(&bridge, Vec::new()), Ok(()));
        assert!(bridge.pending_watch_quotes.lock().unwrap().is_none());
        assert!(bridge.watched_symbols.lock().unwrap().is_empty());
    }
}

#[test]
fn an_empty_watchlist_stops_the_feed() {
    let bridge = bridge_with_watch_quotes();
    watch_quotes_inner(&bridge, vec!["EURUSD".into()]).unwrap();
    let _ = bridge.pending_watch_quotes.lock().unwrap().take();

    watch_quotes_inner(&bridge, Vec::new()).unwrap();

    assert_eq!(
        *bridge.pending_watch_quotes.lock().unwrap(),
        Some(WatchQuotesRequest {
            symbols: Vec::new(),
        })
    );
    assert!(bridge.watched_symbols.lock().unwrap().is_empty());
}

#[test]
fn an_invalid_watchlist_is_refused() {
    let bridge = bridge_with_watch_quotes();

    for symbols in [
        vec![" ".to_owned()],
        vec!["EURUSD".to_owned(), "EURUSD".to_owned()],
    ] {
        assert_eq!(
            watch_quotes_inner(&bridge, symbols),
            Err("invalid watch quotes request".into())
        );
    }
    assert!(bridge.pending_watch_quotes.lock().unwrap().is_none());
}

#[test]
fn ending_the_session_clears_the_watchlist_and_its_pending_request() {
    let bridge = bridge_with_watch_quotes();
    watch_quotes_inner(&bridge, vec!["EURUSD".into()]).unwrap();
    let events: Arc<dyn BridgeEvents> = Arc::new(RecordedEvents::default());
    let adapter = ExecutionAdapterState::new(ExecutionSafetyState::unavailable());

    end_current_session(&events, &bridge, &adapter);

    assert!(bridge.watched_symbols.lock().unwrap().is_empty());
    assert!(bridge.pending_watch_quotes.lock().unwrap().is_none());
}

#[tokio::test]
async fn entries_for_symbols_outside_the_watchlist_are_dropped() {
    let bridge = bridge_with_watch_quotes();
    *bridge.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    let frame = WatchQuotes {
        quotes: vec![
            watch_quote(
                "EURUSD",
                Some(watch_tick(1_000, "1.10000", "1.10020", "1.10010")),
                None,
                true,
            ),
            watch_quote(
                "GBPUSD",
                Some(watch_tick(1_000, "1.30000", "1.30020", "1.30010")),
                None,
                true,
            ),
        ],
        unavailable: Vec::new(),
    };

    let (outcome, events) = deliver_watch_quotes(&bridge, frame_payload(&frame)).await;

    assert!(matches!(outcome, InboundOutcome::Continue));
    let emitted = events.named("watch-quotes");
    assert_eq!(emitted.len(), 1);
    assert_eq!(emitted[0]["quotes"].as_array().map(Vec::len), Some(1));
    assert_eq!(emitted[0]["quotes"][0]["symbol"], "EURUSD");
}

#[tokio::test]
async fn a_frame_left_with_nothing_watched_emits_no_event() {
    let bridge = bridge_with_watch_quotes();
    *bridge.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    let frame = WatchQuotes {
        quotes: vec![watch_quote(
            "GBPUSD",
            Some(watch_tick(1_000, "1.30000", "1.30020", "1.30010")),
            None,
            true,
        )],
        unavailable: vec!["USDJPY".into()],
    };

    let (outcome, events) = deliver_watch_quotes(&bridge, frame_payload(&frame)).await;

    assert!(matches!(outcome, InboundOutcome::Continue));
    assert!(events.named("watch-quotes").is_empty());
}

#[tokio::test]
async fn the_watch_quotes_event_is_camel_case_with_last_price_and_time() {
    let bridge = bridge_with_watch_quotes();
    *bridge.watched_symbols.lock().unwrap() = vec!["EURUSD".into(), "GBPUSD".into()];
    let frame = WatchQuotes {
        quotes: vec![watch_quote(
            "EURUSD",
            Some(watch_tick(
                1_700_000_000_000,
                "1.10000",
                "1.10020",
                "1.10010",
            )),
            Some(1),
            true,
        )],
        unavailable: vec!["GBPUSD".into()],
    };

    let (outcome, events) = deliver_watch_quotes(&bridge, frame_payload(&frame)).await;

    assert!(matches!(outcome, InboundOutcome::Continue));
    let emitted = events.named("watch-quotes");
    assert_eq!(emitted.len(), 1);
    assert_eq!(
        emitted[0],
        serde_json::json!({
            "quotes": [{
                "symbol": "EURUSD",
                "lastPrice": "1.10010",
                "timeMs": 1_700_000_000_000i64,
                "isOpen": true,
            }],
            "unavailable": ["GBPUSD"],
        })
    );
    assert!(emitted[0]["quotes"][0].get("last_price").is_none());
}

#[tokio::test]
async fn a_quote_without_a_tick_publishes_null_price_and_time() {
    let bridge = bridge_with_watch_quotes();
    *bridge.watched_symbols.lock().unwrap() = vec!["USDJPY".into()];
    let frame = WatchQuotes {
        quotes: vec![watch_quote("USDJPY", None, None, false)],
        unavailable: Vec::new(),
    };

    let (outcome, events) = deliver_watch_quotes(&bridge, frame_payload(&frame)).await;

    assert!(matches!(outcome, InboundOutcome::Continue));
    let emitted = events.named("watch-quotes");
    assert_eq!(emitted.len(), 1);
    assert_eq!(
        emitted[0]["quotes"][0]["lastPrice"],
        serde_json::Value::Null
    );
    assert_eq!(emitted[0]["quotes"][0]["timeMs"], serde_json::Value::Null);
    assert_eq!(emitted[0]["quotes"][0]["isOpen"], false);
}

#[tokio::test]
async fn a_watch_quotes_frame_without_the_capability_is_refused() {
    let bridge = BridgeState::default();
    *bridge.current_session.lock().unwrap() = Some(SESSION.into());
    *bridge.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    let frame = WatchQuotes {
        quotes: vec![watch_quote(
            "EURUSD",
            Some(watch_tick(1_000, "1.10000", "1.10020", "1.10010")),
            None,
            true,
        )],
        unavailable: Vec::new(),
    };

    let (outcome, events) = deliver_watch_quotes(&bridge, frame_payload(&frame)).await;

    assert!(matches!(
        outcome,
        InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid watch quotes")
    ));
    assert!(events.named("watch-quotes").is_empty());
}

#[tokio::test]
async fn a_malformed_or_invalid_watch_quotes_frame_is_refused() {
    let bridge = bridge_with_watch_quotes();
    *bridge.watched_symbols.lock().unwrap() = vec!["EURUSD".into()];
    let empty = WatchQuotes {
        quotes: Vec::new(),
        unavailable: Vec::new(),
    };

    for payload in [
        serde_json::json!({ "symbols": ["EURUSD"] }),
        frame_payload(&empty),
    ] {
        let (outcome, events) = deliver_watch_quotes(&bridge, payload).await;
        assert!(matches!(
            outcome,
            InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid watch quotes")
        ));
        assert!(events.named("watch-quotes").is_empty());
    }
}

#[test]
fn the_account_view_publishes_the_account_name_in_camel_case() {
    let view = AccountView::from(AccountSnapshot {
        account_login: "123".into(),
        broker_server: "Demo".into(),
        currency: "USD".into(),
        currency_digits: 2,
        balance: "1".into(),
        equity: "1".into(),
        margin: "0".into(),
        free_margin: "1".into(),
        margin_level: "0".into(),
        leverage: 1,
        margin_mode: 0,
        trade_allowed: true,
        expert_allowed: false,
        account_trade_mode: 0,
        account_trade_mode_name: "demo".into(),
        account_company: Some("Raw Trading Ltd".into()),
        account_name: Some("Jane Trader".into()),
        margin_call_level: None,
        stop_out_level: None,
        margin_levels_mode: None,
        margin_levels_unit: "unknown".into(),
    });

    let json = serde_json::to_value(view).unwrap();

    assert_eq!(json["accountName"], "Jane Trader");
    assert!(json.get("account_name").is_none());
    assert_eq!(json["accountCompany"], "Raw Trading Ltd");
}
