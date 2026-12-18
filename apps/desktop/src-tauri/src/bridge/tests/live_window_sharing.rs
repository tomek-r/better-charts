//! Shared live-read behaviour across profile windows with different ranges.

use std::time::Instant;

use rust_decimal::Decimal;
use trading_core::volume_profile::TickRange;

use crate::bridge::live_windows::{
    LiveProfileSlot, LiveProfileView, LiveSeed, LiveTarget, LIVE_READ_INTERVAL,
};

use super::live_windows::{
    expected_profile, later_ticks, quote, read, request, seed, seed_ticks, serialized, snapshot,
    target, BID_AND_ASK_CHANGED, BID_CHANGED, LIVE_UNTIL_MS,
};

fn tick_range(start_ms: i64, end_ms: i64) -> TickRange {
    TickRange { start_ms, end_ms }
}

fn window(key: &str, from_ms: i64, to_ms: i64, live_until_ms: i64) -> LiveTarget {
    let mut target = target(key);
    target.request.wire.from_ms = from_ms;
    target.request.wire.to_ms = to_ms;
    target.live_until_ms = live_until_ms;
    target
}

fn view_for<'a>(views: &'a [LiveProfileView], key: &str) -> &'a LiveProfileView {
    views
        .iter()
        .find(|view| view.live_key.as_str() == key)
        .expect("view with key")
}

#[test]
fn windows_of_different_ranges_share_one_read() {
    let mut slot = LiveProfileSlot::default();
    let early = window("early", 1_000, 2_000, LIVE_UNTIL_MS);
    let late = window("late", 1_200, 2_300, LIVE_UNTIL_MS);
    let late_request = late.request.clone();
    slot.replace("early", Some(early));
    slot.replace("late", Some(late));
    slot.seed(&request(), &seed());

    let late_seed_ticks = vec![
        quote(1_500, "101.0", "101.5", BID_CHANGED),
        quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
    ];
    let late_seed = LiveSeed::from_snapshot(&snapshot(
        tick_range(1_200, 2_300),
        true,
        late_seed_ticks.clone(),
    ))
    .expect("late seed counts");
    slot.seed(&late_request, &late_seed);

    let read_range = read(&mut slot, 2_500, Instant::now());
    assert_eq!(read_range, tick_range(2_000, 2_500));

    let page_ticks = later_ticks();
    let views = slot.accept(&snapshot(read_range, true, page_ticks.clone()), None);
    assert_eq!(views.len(), 2);

    let mut early_ticks = seed_ticks();
    early_ticks.extend(page_ticks.clone());
    assert_eq!(
        serialized(view_for(&views, "early")),
        expected_profile(&request(), &early_ticks, 2_500, true)
    );

    let mut late_ticks = late_seed_ticks;
    late_ticks.extend(page_ticks.iter().skip(1).cloned());
    assert_eq!(
        serialized(view_for(&views, "late")),
        expected_profile(&late_request, &late_ticks, 2_500, true)
    );
}

#[test]
fn seeded_mid_read_window_joins_next_read() {
    let mut slot = LiveProfileSlot::default();
    let late = window("late", 1_000, 2_300, LIVE_UNTIL_MS);
    let late_request = late.request.clone();
    slot.replace("late", Some(late));
    slot.seed(&late_request, &seed());

    let now = Instant::now();
    let first_range = read(&mut slot, 2_500, now);
    assert_eq!(first_range, tick_range(2_300, 2_500));

    slot.replace("early", Some(window("early", 1_000, 2_000, LIVE_UNTIL_MS)));
    slot.seed(&request(), &seed());
    let views = slot.accept(&snapshot(first_range, true, later_ticks()), None);
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].live_key.as_str(), "late");

    let next_range = read(&mut slot, 2_500, now + LIVE_READ_INTERVAL);
    assert_eq!(next_range, tick_range(2_000, 2_500));
}

#[test]
fn shorter_live_until_caps_profile_end_and_ticks() {
    let mut slot = LiveProfileSlot::default();
    slot.replace("short", Some(window("short", 1_000, 2_000, 2_200)));
    slot.replace("long", Some(window("long", 1_000, 2_000, 5_000)));
    slot.seed(&request(), &seed());

    let page_range = read(&mut slot, 2_500, Instant::now());
    assert_eq!(page_range, tick_range(2_000, 2_500));

    let page_ticks = later_ticks();
    let views = slot.accept(&snapshot(page_range, true, page_ticks.clone()), None);
    assert_eq!(views.len(), 2);

    let initial_ticks = seed_ticks();
    let mut short_ticks = initial_ticks.clone();
    short_ticks.extend(page_ticks.iter().take(1).cloned());
    assert_eq!(
        serialized(view_for(&views, "short")),
        expected_profile(&request(), &short_ticks, 2_200, true)
    );

    let mut long_ticks = initial_ticks;
    long_ticks.extend(page_ticks);
    assert_eq!(
        serialized(view_for(&views, "long")),
        expected_profile(&request(), &long_ticks, 2_500, true)
    );
    assert_eq!(slot.live_edge_ms(), Some(2_500));
    assert!(slot.wants(&request()));
}

#[test]
fn seeding_only_updates_matching_settings_window() {
    let mut slot = LiveProfileSlot::default();
    slot.replace("a", Some(target("a")));
    let mut b = target("b");
    b.request.settings.value_area = Decimal::new(50, 2);
    slot.replace("b", Some(b));
    slot.seed(&request(), &seed());

    let page_range = read(&mut slot, 2_500, Instant::now());
    assert_eq!(page_range, tick_range(2_000, 2_500));

    let page_ticks = later_ticks();
    let views = slot.accept(&snapshot(page_range, true, page_ticks.clone()), None);
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].live_key.as_str(), "a");

    let mut ticks = seed_ticks();
    ticks.extend(page_ticks);
    assert_eq!(
        serialized(&views[0]),
        expected_profile(&request(), &ticks, 2_500, true)
    );
}
