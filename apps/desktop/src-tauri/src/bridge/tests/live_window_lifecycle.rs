//! Which windows a replacement, a symbol change or a failed read ends.

use std::time::Instant;

use super::live_windows::{
    quote, read, request, seed, seeded_slot, snapshot, target, BID_AND_ASK_CHANGED, SYMBOL,
};

const OTHER_SYMBOL: &str = "GER40";

#[test]
fn a_target_of_another_symbol_drops_the_windows_of_the_previous_one() {
    let mut slot = seeded_slot(&["a", "b"]);
    let mut other = target("c");
    other.request.wire.symbol = OTHER_SYMBOL.to_owned();
    slot.replace("c", Some(other));

    assert!(!slot.wants(&request()));
    assert_eq!(slot.live_edge_ms(), None);
}

#[test]
fn a_symbol_filter_keeps_only_its_own_windows() {
    let mut slot = seeded_slot(&["a"]);
    slot.keep_symbol(SYMBOL);
    assert_eq!(slot.live_edge_ms(), Some(2_000));

    slot.keep_symbol(OTHER_SYMBOL);
    assert_eq!(slot.live_edge_ms(), None);
}

#[test]
fn an_ended_read_waits_for_a_full_load_to_seed_the_window_again() {
    let mut slot = seeded_slot(&["a"]);
    read(&mut slot, 2_500, Instant::now());
    slot.end_read();
    assert_eq!(slot.live_edge_ms(), None);
    assert!(slot.wants(&request()));

    slot.seed(&request(), &seed());
    assert_eq!(slot.live_edge_ms(), Some(2_000));
}

#[test]
fn a_page_that_cannot_advance_ends_only_the_windows_waiting_on_it() {
    let mut slot = seeded_slot(&["a"]);
    let mut late = target("late");
    late.request.wire.to_ms = 2_600;
    let late_request = late.request.clone();
    slot.replace("late", Some(late));
    slot.seed(&late_request, &seed());

    let range = read(&mut slot, 2_500, Instant::now());
    let page = vec![
        quote(2_100, "102.0", "102.5", BID_AND_ASK_CHANGED),
        quote(2_100, "102.5", "103.0", BID_AND_ASK_CHANGED),
    ];
    assert!(slot.accept(&snapshot(range, false, page), None).is_empty());
    assert_eq!(slot.live_edge_ms(), Some(2_600));
}
