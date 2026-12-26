use std::time::{Duration, Instant};

use crate::bridge::live_windows::{
    live_counts_from_snapshot, profile_tick, LiveProfileSlot, LiveRead, LiveSeed, LiveTarget,
    LIVE_CALCULATION_REST_FACTOR, LIVE_READ_INTERVAL,
};
use crate::bridge::{
    profile_result, ProfileSettings, TickHistoryRequest, TickHistorySnapshot, TickProfileRequest,
};
use trading_core::protocol::MarketTick;
use trading_core::volume_profile::{self, TickRange, TICK_FLAG_ASK, TICK_FLAG_BID};

pub(super) const SYMBOL: &str = "NAS100";
pub(super) const RANGE_FROM_MS: i64 = 1_000;
pub(super) const RANGE_TO_MS: i64 = 2_000;
pub(super) const LIVE_UNTIL_MS: i64 = 5_000;
pub(super) const BID_AND_ASK_CHANGED: u32 = TICK_FLAG_BID | TICK_FLAG_ASK;
pub(super) const BID_CHANGED: u32 = TICK_FLAG_BID;

pub(super) fn quote(time_ms: i64, bid: &str, ask: &str, flags: u32) -> MarketTick {
    MarketTick {
        time_ms,
        bid: bid.to_owned(),
        ask: ask.to_owned(),
        last: bid.to_owned(),
        volume: 1,
        volume_real: "1".to_owned(),
        flags,
    }
}

pub(super) fn request() -> TickProfileRequest {
    TickProfileRequest {
        wire: TickHistoryRequest {
            symbol: SYMBOL.to_owned(),
            from_ms: RANGE_FROM_MS,
            to_ms: RANGE_TO_MS,
            max_ticks: 500,
        },
        settings: ProfileSettings::default(),
    }
}

fn seed_range() -> TickRange {
    TickRange {
        start_ms: RANGE_FROM_MS,
        end_ms: RANGE_TO_MS,
    }
}

pub(super) fn snapshot(
    range: TickRange,
    complete: bool,
    ticks: Vec<MarketTick>,
) -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: SYMBOL.to_owned(),
        symbol: SYMBOL.to_owned(),
        from_ms: range.start_ms,
        to_ms: range.end_ms,
        tick_size: "0.5".to_owned(),
        complete,
        synchronized: true,
        ticks,
    }
}

pub(super) fn seed_ticks() -> Vec<MarketTick> {
    vec![
        quote(1_100, "100.0", "100.5", BID_AND_ASK_CHANGED),
        quote(1_500, "101.0", "101.5", BID_CHANGED),
    ]
}

pub(super) fn later_ticks() -> Vec<MarketTick> {
    vec![
        quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
        quote(2_400, "102.5", "103.0", BID_CHANGED),
    ]
}

fn final_ticks() -> Vec<MarketTick> {
    vec![
        quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
        quote(2_100, "102.0", "102.5", BID_CHANGED),
    ]
}

fn incomplete_page_ticks() -> Vec<MarketTick> {
    final_ticks()
        .into_iter()
        .chain(vec![quote(2_400, "102.5", "103.0", BID_AND_ASK_CHANGED)])
        .collect()
}

pub(super) fn seed() -> LiveSeed {
    let counts = live_counts_from_snapshot(&snapshot(seed_range(), true, seed_ticks()))
        .expect("seed counts");
    LiveSeed::from_counts(counts, true)
}

pub(super) fn target(key: &str) -> LiveTarget {
    LiveTarget {
        key: key.to_owned(),
        request: request(),
        live_until_ms: LIVE_UNTIL_MS,
    }
}

pub(super) fn seeded_slot(keys: &[&str]) -> LiveProfileSlot {
    let mut slot = LiveProfileSlot::default();
    for &key in keys {
        slot.replace(key, Some(target(key)));
    }
    slot.seed(&request(), &seed());
    slot
}

pub(super) fn expected_profile(
    request: &TickProfileRequest,
    ticks: &[MarketTick],
    end_ms: i64,
    complete: bool,
) -> serde_json::Value {
    let profile_ticks = ticks.iter().filter_map(profile_tick).collect::<Vec<_>>();
    let all_counts = live_counts_from_snapshot(&snapshot(
        TickRange {
            start_ms: request.wire.from_ms,
            end_ms: request.wire.to_ms,
        },
        true,
        ticks.to_vec(),
    ))
    .expect("counts of the expected profile");
    let config = request.config(all_counts.inferred_tick_size());
    serialized(&profile_result(
        request.wire.symbol.clone(),
        request.wire.from_ms,
        end_ms,
        complete,
        volume_profile::calculate_fixed_range_profile(&config, &profile_ticks),
    ))
}

pub(super) fn serialized(view: &impl serde::Serialize) -> serde_json::Value {
    let mut profile = serde_json::to_value(view).expect("serialized view");
    if let Some(fields) = profile.as_object_mut() {
        fields.remove("liveKey");
    }
    profile
}

pub(super) fn read(slot: &mut LiveProfileSlot, quote_time_ms: i64, now: Instant) -> TickRange {
    slot.next_read(quote_time_ms, now)
        .expect("read asked")
        .range
}

#[test]
fn read_follows_the_edge_once_per_interval_after_the_page_arrived() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let started = Instant::now();
    let range = TickRange {
        start_ms: RANGE_TO_MS,
        end_ms: 2_300,
    };
    assert_eq!(
        slot.next_read(2_300, started),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range,
        })
    );
    assert_eq!(slot.next_read(2_400, started), None, "read in flight");

    let page = vec![quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED)];
    assert_eq!(slot.accept(&snapshot(range, true, page), None).len(), 1);

    let too_soon = started + LIVE_READ_INTERVAL / 2;
    assert_eq!(
        slot.next_read(2_600, too_soon),
        None,
        "interval not elapsed"
    );
    assert_eq!(
        slot.next_read(2_600, started + LIVE_READ_INTERVAL),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range: TickRange {
                start_ms: 2_300,
                end_ms: 2_600,
            },
        })
    );
}

#[test]
fn read_stops_at_the_live_end_and_at_the_edge() {
    let now = Instant::now();
    let mut capped = seeded_slot(&[SYMBOL]);
    assert_eq!(
        capped.next_read(LIVE_UNTIL_MS + 60_000, now),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range: TickRange {
                start_ms: RANGE_TO_MS,
                end_ms: LIVE_UNTIL_MS,
            },
        })
    );
    assert_eq!(
        seeded_slot(&[SYMBOL]).next_read(RANGE_TO_MS, now),
        None,
        "at the edge"
    );
    assert_eq!(
        seeded_slot(&[SYMBOL]).next_read(RANGE_TO_MS - 1, now),
        None,
        "below edge"
    );
}

#[test]
fn complete_page_moves_the_edge_and_matches_a_full_calculation() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let range = read(&mut slot, 2_500, Instant::now());
    let views = slot.accept(&snapshot(range, true, later_ticks()), None);
    assert_eq!(views.len(), 1);
    assert_eq!(slot.live_edge_ms(), Some(2_500));

    let all_ticks = seed_ticks()
        .into_iter()
        .chain(later_ticks())
        .collect::<Vec<_>>();
    assert_eq!(
        serialized(&views[0]),
        expected_profile(&request(), &all_ticks, 2_500, true)
    );
}

#[test]
fn incomplete_page_keeps_ticks_before_its_last_millisecond() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let started = Instant::now();
    let range = read(&mut slot, 2_500, started);
    let page = snapshot(range, false, incomplete_page_ticks());
    let views = slot.accept(&page, None);
    assert_eq!(views.len(), 1);
    assert_eq!(slot.live_edge_ms(), Some(2_400));

    let kept_ticks = seed_ticks()
        .into_iter()
        .chain(final_ticks())
        .collect::<Vec<_>>();
    assert_eq!(
        serialized(&views[0]),
        expected_profile(&request(), &kept_ticks, 2_400, true)
    );
    assert_eq!(
        slot.next_read(3_000, started + LIVE_READ_INTERVAL),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range: TickRange {
                start_ms: 2_400,
                end_ms: 3_000,
            },
        })
    );
}

#[test]
fn incomplete_page_inside_one_millisecond_ends_the_live_profile() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let range = read(&mut slot, 2_500, Instant::now());
    let page = vec![
        quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
        quote(2_100, "102.5", "103.0", BID_AND_ASK_CHANGED),
    ];
    assert!(slot.accept(&snapshot(range, false, page), None).is_empty());
    assert_eq!(slot.live_edge_ms(), None);
}

#[test]
fn pages_of_another_read_are_stale() {
    let mut slot = seeded_slot(&[SYMBOL]);
    assert!(slot
        .accept(&snapshot(seed_range(), true, seed_ticks()), None)
        .is_empty());
    assert_eq!(slot.live_edge_ms(), Some(RANGE_TO_MS));

    let range = read(&mut slot, 2_500, Instant::now());
    let other_range = TickRange {
        start_ms: RANGE_TO_MS,
        end_ms: 2_600,
    };
    assert!(slot
        .accept(&snapshot(other_range, true, Vec::new()), None)
        .is_empty());

    let mut foreign_symbol = snapshot(range, true, Vec::new());
    foreign_symbol.symbol = "GER40".to_owned();
    assert!(slot.accept(&foreign_symbol, None).is_empty());
    assert_eq!(slot.live_edge_ms(), Some(RANGE_TO_MS));

    let page = vec![quote(2_100, "102.0", "102.5", BID_CHANGED)];
    let views = slot.accept(&snapshot(range, true, page), None);
    assert_eq!(views.len(), 1, "read kept");
}

#[test]
fn folding_to_the_live_end_closes_the_profile() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let range = read(&mut slot, LIVE_UNTIL_MS, Instant::now());
    let page = vec![quote(2_500, "102.0", "102.5", BID_AND_ASK_CHANGED)];
    let views = slot.accept(&snapshot(range, true, page), None);
    assert_eq!(views.len(), 1);
    assert_eq!(slot.live_edge_ms(), None);
}

#[test]
fn abandoned_read_asks_for_the_same_range_after_the_interval() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let started = Instant::now();
    let range = read(&mut slot, 2_500, started);
    slot.abandon_read();
    assert_eq!(
        slot.next_read(2_500, started + LIVE_READ_INTERVAL),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range,
        })
    );
}

#[test]
fn live_profile_starts_only_for_a_matching_open_target() {
    let mut slot = LiveProfileSlot::default();
    let request = request();
    slot.seed(&request, &seed());
    assert_eq!(slot.live_edge_ms(), None, "no target asked");

    slot.replace(SYMBOL, Some(target(SYMBOL)));
    assert!(slot.wants(&request));
    slot.seed(&request, &seed());
    assert_eq!(slot.live_edge_ms(), Some(RANGE_TO_MS));

    let mut closed_target = target(SYMBOL);
    closed_target.live_until_ms = RANGE_TO_MS;
    slot.replace(SYMBOL, Some(closed_target));
    slot.seed(&request, &seed());
    assert_eq!(slot.live_edge_ms(), None, "the range already ended");

    let mut foreign_request = request.clone();
    foreign_request.wire.symbol = "GER40".to_owned();
    let mut foreign_target = target(SYMBOL);
    foreign_target.request = foreign_request;
    slot.replace(SYMBOL, Some(foreign_target));
    slot.seed(&request, &seed());
    assert!(!slot.wants(&request));
    assert_eq!(slot.live_edge_ms(), None, "another symbol");

    slot.replace(SYMBOL, Some(target(SYMBOL)));
    slot.seed(&request, &seed());
    slot.replace(SYMBOL, None);
    assert!(!slot.wants(&request));
    assert_eq!(slot.live_edge_ms(), None, "target cleared");
}

#[test]
fn rest_waits_before_the_next_read() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let now = Instant::now();
    let range = read(&mut slot, 2_500, now);
    let calculation = Duration::from_millis(100);
    slot.rest(now, calculation);
    slot.abandon_read();
    let resting_until = now + calculation * LIVE_CALCULATION_REST_FACTOR;
    assert_eq!(
        slot.next_read(2_500, resting_until - Duration::from_millis(1)),
        None
    );
    assert_eq!(
        slot.next_read(2_500, resting_until),
        Some(LiveRead {
            symbol: SYMBOL.to_owned(),
            range,
        })
    );
}

#[test]
fn a_tick_at_the_edge_belongs_to_the_page_that_starts_there() {
    let mut slot = seeded_slot(&[SYMBOL]);
    let range = read(&mut slot, 2_300, Instant::now());
    let at_the_edge = quote(RANGE_TO_MS, "102.0", "102.5", BID_AND_ASK_CHANGED);

    let views = slot.accept(&snapshot(range, true, vec![at_the_edge.clone()]), None);

    let ticks = [seed_ticks(), vec![at_the_edge]].concat();
    assert_eq!(
        serialized(&views[0]),
        expected_profile(&request(), &ticks, 2_300, true)
    );
}
