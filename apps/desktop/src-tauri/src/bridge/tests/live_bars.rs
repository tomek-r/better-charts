//! How an open bar profile follows the market from its newest bars.

use crate::bridge::live_bars::LiveBarSlot;
use crate::bridge::live_windows::{LiveTarget, LIVE_READ_INTERVAL};
use crate::bridge::{ProfileSettings, TickHistoryRequest, TickProfileRequest};
use rust_decimal::Decimal;
use std::time::{Duration, Instant};
use trading_core::protocol::{HistoryRequest, HistorySnapshot, MarketCandle};
use trading_core::volume_profile::BarSeries;

const MINUTE: i64 = 60_000;
const SYMBOL: &str = "NAS100";
const FROM: i64 = 600_000 * 100;
const END: i64 = FROM + 3 * MINUTE;
const UNTIL: i64 = FROM + 60 * MINUTE;
const QUOTE_AFTER_END: i64 = END + 30_000;
const NEXT_QUOTE: i64 = END + 31_000;
const HELD_VOLUME: u64 = 10;
const UPDATED_VOLUME: u64 = 12;
const LATEST_VOLUME: u64 = 4;
const TICK_SIZE: Option<Decimal> = Some(Decimal::ONE);

fn candle(time_ms: i64, tick_volume: u64) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: "100".to_owned(),
        high: "102".to_owned(),
        low: "99".to_owned(),
        close: "101".to_owned(),
        tick_volume,
        spread: 0,
        real_volume: 0,
    }
}

fn target(key: &str) -> LiveTarget {
    LiveTarget {
        key: key.to_owned(),
        request: TickProfileRequest {
            wire: TickHistoryRequest {
                symbol: SYMBOL.to_owned(),
                from_ms: FROM,
                to_ms: END,
                max_ticks: 500,
            },
            settings: ProfileSettings::default(),
        },
        live_until_ms: UNTIL,
    }
}

fn series() -> BarSeries {
    let bars = vec![
        candle(FROM, HELD_VOLUME),
        candle(FROM + MINUTE, HELD_VOLUME),
        candle(FROM + 2 * MINUTE, HELD_VOLUME),
    ];
    BarSeries::new("M1", bars, false).unwrap()
}

fn slot_with(keys: &[&str]) -> LiveBarSlot {
    let mut slot = LiveBarSlot::default();
    for key in keys {
        slot.start(target(key), series());
    }
    slot
}

fn page(request: &HistoryRequest, candles: Vec<MarketCandle>) -> HistorySnapshot {
    HistorySnapshot {
        request_id: "request".to_owned(),
        symbol: request.symbol.clone(),
        timeframe: request.timeframe.clone(),
        complete: true,
        candles,
        before_ms: request.before_ms,
    }
}

fn newer_bars_page(request: &HistoryRequest) -> HistorySnapshot {
    page(
        request,
        vec![
            candle(FROM + 2 * MINUTE, UPDATED_VOLUME),
            candle(FROM + 3 * MINUTE, LATEST_VOLUME),
        ],
    )
}

#[test]
fn next_read_asks_for_newer_bars_and_waits_while_in_flight() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();

    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();

    assert_eq!(request.symbol, SYMBOL);
    assert_eq!(request.timeframe, "M1");
    assert_eq!(request.before_ms, Some(QUOTE_AFTER_END));
    assert_eq!(request.bars, 3);
    assert!(slot.next_read(QUOTE_AFTER_END, now).is_none());
}

#[test]
fn accepting_newer_bars_publishes_the_window_at_the_quoted_end() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();

    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();
    let views = slot.accept(&newer_bars_page(&request), TICK_SIZE);

    assert_eq!(views.len(), 1);
    let view = serde_json::to_value(&views[0]).unwrap();
    assert_eq!(view["liveKey"], "a");
    assert_eq!(view["endMs"].as_i64(), Some(QUOTE_AFTER_END));
    assert_eq!(view["totalWeight"].as_u64(), Some(36));
    assert_eq!(view["source"], "bars");
    assert_eq!(view["barTimeframe"], "M1");
}

#[test]
fn one_read_serves_every_window_of_its_timeframe() {
    let mut slot = slot_with(&["a", "b"]);
    let now = Instant::now();

    let request = slot.next_read(UNTIL, now).unwrap();
    let views = slot.accept(&newer_bars_page(&request), TICK_SIZE);

    assert_eq!(views.len(), 2);
    let mut keys = Vec::new();
    for view in &views {
        let value = serde_json::to_value(view).unwrap();
        keys.push(value["liveKey"].as_str().unwrap().to_owned());
    }
    keys.sort();
    assert_eq!(keys, vec!["a".to_owned(), "b".to_owned()]);
}

#[test]
fn next_read_after_accept_waits_for_the_read_interval() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();
    slot.accept(&newer_bars_page(&request), TICK_SIZE);

    assert!(slot
        .next_read(NEXT_QUOTE, now + Duration::from_millis(249))
        .is_none());
    assert!(slot
        .next_read(NEXT_QUOTE, now + LIVE_READ_INTERVAL)
        .is_some());
}

#[test]
fn rest_after_accept_delays_the_next_read() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();
    slot.accept(&newer_bars_page(&request), TICK_SIZE);
    slot.rest(now, Duration::from_secs(1));

    assert!(slot
        .next_read(NEXT_QUOTE, now + Duration::from_millis(3_999))
        .is_none());
    assert!(slot
        .next_read(NEXT_QUOTE, now + Duration::from_secs(4))
        .is_some());
}

#[test]
fn a_page_that_cannot_join_the_series_ends_the_window() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();

    let views = slot.accept(
        &page(&request, vec![candle(FROM + 5 * MINUTE, HELD_VOLUME)]),
        TICK_SIZE,
    );

    assert!(views.is_empty());
    assert!(slot
        .next_read(NEXT_QUOTE, now + LIVE_READ_INTERVAL)
        .is_none());
}

#[test]
fn a_page_of_another_timeframe_is_ignored_and_the_read_stays_in_flight() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(UNTIL, now).unwrap();
    let wrong_request = HistoryRequest {
        timeframe: "M5".to_owned(),
        ..request.clone()
    };

    assert!(slot
        .accept(&page(&wrong_request, Vec::new()), TICK_SIZE)
        .is_empty());

    let after_interval = now + LIVE_READ_INTERVAL + Duration::from_millis(1);
    assert!(slot.next_read(UNTIL, after_interval).is_none());

    let views = slot.accept(&newer_bars_page(&request), TICK_SIZE);

    assert_eq!(views.len(), 1);
}

#[test]
fn a_quote_past_live_until_ends_the_window_at_until() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(UNTIL + MINUTE, now).unwrap();

    assert_eq!(request.before_ms, Some(UNTIL));
    let views = slot.accept(&newer_bars_page(&request), TICK_SIZE);

    assert_eq!(views.len(), 1);
    let view = serde_json::to_value(&views[0]).unwrap();
    assert_eq!(view["endMs"].as_i64(), Some(UNTIL));
    assert!(slot
        .next_read(UNTIL + MINUTE, now + LIVE_READ_INTERVAL)
        .is_none());
}

#[test]
fn windows_end_when_the_read_ends_or_their_key_or_symbol_is_dropped() {
    let now = Instant::now();

    let mut ended = slot_with(&["a"]);
    assert!(ended.next_read(QUOTE_AFTER_END, now).is_some());
    ended.end_read();
    assert!(ended
        .next_read(NEXT_QUOTE, now + LIVE_READ_INTERVAL)
        .is_none());

    let mut released = slot_with(&["a", "b"]);
    released.release("a");
    let request = released.next_read(UNTIL, now).unwrap();
    let views = released.accept(&newer_bars_page(&request), TICK_SIZE);
    assert_eq!(views.len(), 1);
    assert_eq!(serde_json::to_value(&views[0]).unwrap()["liveKey"], "b");

    let mut filtered = slot_with(&["a"]);
    filtered.keep_symbol("GER40");
    assert!(filtered.next_read(QUOTE_AFTER_END, now).is_none());
}

#[test]
fn accepting_without_a_tick_size_ends_the_window() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();
    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();

    let views = slot.accept(&newer_bars_page(&request), None);

    assert!(views.is_empty());
    assert!(slot
        .next_read(NEXT_QUOTE, now + LIVE_READ_INTERVAL)
        .is_none());
}

#[test]
fn an_unanswered_read_is_forgotten_after_the_answer_timeout() {
    let mut slot = slot_with(&["a"]);
    let now = Instant::now();

    assert!(slot.next_read(QUOTE_AFTER_END, now).is_some());
    assert!(slot
        .next_read(QUOTE_AFTER_END, now + crate::bridge::TICK_ANSWER_TIMEOUT)
        .is_some());
}

#[test]
fn a_window_is_read_only_once_a_quote_passed_its_end() {
    let mut slot = slot_with(&["a"]);
    assert!(slot.next_read(END, Instant::now()).is_none());
    assert!(slot.next_read(END + 1, Instant::now()).is_some());
}

#[test]
fn a_read_serves_only_the_windows_of_its_symbol_and_timeframe() {
    let long_ago = FROM - 600 * MINUTE;
    let mut slot = slot_with(&["a"]);
    slot.start(
        target("other timeframe"),
        BarSeries::new("M5", vec![candle(long_ago, HELD_VOLUME)], false).unwrap(),
    );
    let mut other_symbol = target("other symbol");
    other_symbol.request.wire.symbol = "GER40".to_owned();
    slot.start(
        other_symbol,
        BarSeries::new("M1", vec![candle(long_ago, HELD_VOLUME)], false).unwrap(),
    );
    let now = Instant::now();

    let request = slot.next_read(QUOTE_AFTER_END, now).unwrap();
    assert_eq!(
        (request.symbol.as_str(), request.timeframe.as_str()),
        (SYMBOL, "M1")
    );
    assert_eq!(
        request.bars, 3,
        "the older series of the others do not count"
    );
    let views = slot.accept(&newer_bars_page(&request), TICK_SIZE);
    assert_eq!(views.len(), 1);

    let next = slot
        .next_read(QUOTE_AFTER_END, now + LIVE_READ_INTERVAL)
        .expect("the other windows still wait for their own read");
    assert_eq!(next.timeframe, "M5");
}

#[test]
fn a_failed_read_ends_only_the_windows_it_was_for() {
    let mut slot = slot_with(&["a"]);
    slot.start(
        target("other timeframe"),
        BarSeries::new("M5", vec![candle(FROM, HELD_VOLUME)], false).unwrap(),
    );
    let now = Instant::now();
    assert_eq!(
        slot.next_read(QUOTE_AFTER_END, now).unwrap().timeframe,
        "M1"
    );

    slot.end_read();

    let later = now + LIVE_READ_INTERVAL;
    assert_eq!(
        slot.next_read(QUOTE_AFTER_END, later).unwrap().timeframe,
        "M5"
    );
}
