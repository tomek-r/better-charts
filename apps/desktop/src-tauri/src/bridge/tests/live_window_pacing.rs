//! How long the shared read rests, and what a window of any size publishes.

use std::time::{Duration, Instant};

use rust_decimal::Decimal;
use trading_core::volume_profile::TickRange;

use super::live_windows::{
    later_ticks, quote, read, request, seed, seeded_slot, snapshot, target, BID_AND_ASK_CHANGED,
    SYMBOL,
};
use crate::bridge::live_windows::{LiveProfileSlot, LiveProfileView, LiveSeed, LIVE_READ_INTERVAL};

// One price past the former limit of 50_000 distinct prices per window.
const WIDE_WINDOW_QUOTES: usize = 50_001;

#[test]
fn a_quick_calculation_rests_for_the_shared_read_interval() {
    let now = Instant::now();
    let mut slot = seeded_slot(&["a", "b"]);
    accept_page(&mut slot, 2_500, now);
    slot.rest(now, Duration::from_millis(1));

    assert!(slot
        .next_read(3_000, now + Duration::from_millis(249))
        .is_none());
    assert!(slot.next_read(3_000, now + LIVE_READ_INTERVAL).is_some());
}

#[test]
fn a_slow_calculation_widens_the_rest_beyond_the_shared_interval() {
    let now = Instant::now();
    let mut slot = seeded_slot(&["a", "b"]);
    accept_page(&mut slot, 2_500, now);
    slot.rest(now, Duration::from_secs(1));

    assert!(slot
        .next_read(3_000, now + Duration::from_millis(3_999))
        .is_none());
    assert!(slot
        .next_read(3_000, now + Duration::from_secs(4))
        .is_some());
}

#[test]
fn a_window_past_the_former_price_limit_still_publishes_a_view() {
    let now = Instant::now();
    let quotes: Vec<_> = (0..WIDE_WINDOW_QUOTES)
        .map(|index| {
            let bid = (10_000 + index).to_string();
            let ask = (10_001 + index).to_string();
            quote(1_100, &bid, &ask, BID_AND_ASK_CHANGED)
        })
        .collect();
    let seed_range = TickRange {
        start_ms: 1_000,
        end_ms: 2_000,
    };
    let wide_seed = LiveSeed::from_snapshot(&snapshot(seed_range, true, quotes.clone()))
        .expect("wide seed counts");

    let mut slot = LiveProfileSlot::default();
    slot.replace("a", Some(target("a")));
    slot.seed(&request(), &wide_seed);

    let page = snapshot(read(&mut slot, 2_500, now), true, later_ticks());
    assert_eq!(slot.accept(&page, Some(Decimal::ONE)).len(), 1);
}

#[test]
fn a_published_view_serialises_the_window_it_covers() {
    let now = Instant::now();
    let mut slot = seeded_slot(&["a"]);
    let view = accept_page(&mut slot, 2_500, now)
        .pop()
        .expect("one live view");

    let value = serde_json::to_value(&view).expect("a serialisable view");
    assert_eq!(value["liveKey"], "a");
    assert_eq!(value["symbol"], SYMBOL);
    assert_eq!(value["fromMs"], 1_000);
    assert_eq!(value["endMs"], 2_500);
}

#[test]
fn a_thin_request_still_wants_and_seeds_the_window() {
    let mut slot = LiveProfileSlot::default();
    slot.replace("a", Some(target("a")));
    let mut narrow_request = request();
    narrow_request.wire.max_ticks = 99;

    assert!(slot.wants(&narrow_request));
    slot.seed(&narrow_request, &seed());
    assert_eq!(slot.live_edge_ms(), Some(2_000));
}

fn accept_page(slot: &mut LiveProfileSlot, quote_ms: i64, now: Instant) -> Vec<LiveProfileView> {
    let page = snapshot(read(slot, quote_ms, now), true, later_ticks());
    slot.accept(&page, None)
}
