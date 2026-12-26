//! What the tick cache keeps of the counted price pages, and how a page that held too many ticks is split.
use super::tick_cache::{
    distinct_price_page, market_tick, tick_range, tick_request, tick_snapshot,
};
use super::*;
use trading_core::protocol::TickPriceHistorySnapshot;

/// A counted page over `from_ms..to_ms` that holds no tick and was read up to `through_ms`.
fn empty_page(from_ms: i64, to_ms: i64, through_ms: i64) -> TickPriceHistorySnapshot {
    TickPriceHistorySnapshot {
        from_ms,
        to_ms,
        through_ms,
        complete: through_ms == to_ms,
        loaded_ticks: 0,
        min_quote: None,
        max_quote: None,
        prices: vec![],
        ..distinct_price_page(0, true, 0, 1)
    }
}

/// A cached page of `symbol` over `from_ms..to_ms` with `prices` distinct prices.
fn cached_page(symbol: &str, from_ms: i64, to_ms: i64, prices: usize) -> TickPriceHistorySnapshot {
    TickPriceHistorySnapshot {
        symbol: symbol.into(),
        from_ms,
        to_ms,
        through_ms: to_ms,
        ..distinct_price_page(0, true, 0, prices)
    }
}

/// A controller loading `from_ms..to_ms`, with its generation.
fn loading(from_ms: i64, to_ms: i64) -> (TickCacheController, u64) {
    let mut controller = TickCacheController::default();
    controller.begin(tick_request(from_ms, to_ms));
    let generation = controller.generation;
    (controller, generation)
}

fn gaps(controller: &TickCacheController) -> Vec<trading_core::volume_profile::TickRange> {
    controller.active.as_ref().unwrap().gaps.clone()
}

#[test]
fn a_counted_page_that_got_nowhere_is_split_in_halves_and_not_cached() {
    for (from_ms, to_ms, middle) in [(100, 1_100, 600), (100, 102, 101)] {
        let (mut controller, generation) = loading(from_ms, to_ms);
        assert!(matches!(
            controller.ingest_price_counts(generation, empty_page(from_ms, to_ms, from_ms)),
            TickPageResult::Next(_)
        ));
        assert_eq!(
            gaps(&controller),
            [tick_range(from_ms, middle), tick_range(middle, to_ms)]
        );
        assert!(controller.price_entries.is_empty());
    }
}

#[test]
fn one_millisecond_that_holds_too_many_ticks_ends_a_counted_profile() {
    let (mut controller, generation) = loading(100, 101);
    assert!(matches!(
        controller.ingest_price_counts(generation, empty_page(100, 101, 100)),
        TickPageResult::Limit(_, TickProfileLimit::UncertifiableMillisecond)
    ));
}

#[test]
fn a_raw_page_that_got_nowhere_is_split_in_halves() {
    let (mut controller, generation) = loading(100, 1_100);
    let page = tick_snapshot(100, 1_100, false, vec![market_tick(100)]);
    assert!(matches!(
        controller.ingest(generation, page),
        TickPageResult::Next(_)
    ));
    assert_eq!(
        gaps(&controller),
        [tick_range(100, 600), tick_range(600, 1_100)]
    );

    let (mut controller, generation) = loading(100, 101);
    let page = tick_snapshot(100, 101, false, vec![market_tick(100)]);
    let TickPageResult::Final(profile, _) = controller.ingest(generation, page) else {
        panic!("a single millisecond cannot be split");
    };
    assert!(!profile.complete);
}

#[test]
fn a_counted_page_that_reaches_into_the_future_is_not_cached() {
    let future = now_ms() + 3_600_000;
    let (mut controller, generation) = loading(100, future);
    controller.ingest_price_counts(generation, empty_page(100, future, future));
    assert!(controller.price_entries.is_empty());
}

#[test]
fn a_new_counted_page_replaces_only_the_overlapping_pages_of_its_symbol() {
    let (mut controller, generation) = loading(100, 200);
    for (symbol, from_ms, to_ms) in [
        ("NAS", 0, 100),
        ("NAS", 150, 250),
        ("NAS", 200, 300),
        ("DAX", 150, 250),
    ] {
        controller
            .price_entries
            .push_back(cached_page(symbol, from_ms, to_ms, 1));
    }
    controller.ingest_price_counts(generation, empty_page(100, 200, 200));
    let kept: Vec<_> = controller
        .price_entries
        .iter()
        .map(|page| (page.symbol.as_str(), page.from_ms))
        .collect();
    assert_eq!(kept, [("NAS", 0), ("NAS", 200), ("DAX", 150), ("NAS", 100)]);
}

/// The number of pages left after one page without prices joins `cached`.
fn pages_after_one_more(cached: impl IntoIterator<Item = usize>) -> usize {
    let (mut controller, generation) = loading(100, 200);
    for (index, prices) in cached.into_iter().enumerate() {
        let from_ms = 1_000 * (index as i64 + 1);
        controller
            .price_entries
            .push_back(cached_page("NAS", from_ms, from_ms + 1, prices));
    }
    controller.ingest_price_counts(generation, empty_page(100, 200, 200));
    controller.price_entries.len()
}

#[test]
fn the_counted_cache_is_bounded_in_pages_and_in_prices() {
    assert_eq!(pages_after_one_more(vec![1; 127]), 128);
    assert_eq!(pages_after_one_more(vec![1; 128]), 128);
    assert_eq!(pages_after_one_more([MAX_CACHED_SUMMARY_PRICES]), 2);
    assert_eq!(pages_after_one_more([MAX_CACHED_SUMMARY_PRICES + 1]), 1);
    assert_eq!(
        pages_after_one_more([2, MAX_CACHED_SUMMARY_PRICES + 1]),
        1,
        "pages go until the rest fits"
    );
}

#[test]
fn a_page_of_another_symbol_or_range_is_stale() {
    let (mut controller, generation) = loading(100, 200);
    let mut other_symbol = tick_snapshot(100, 200, true, vec![]);
    other_symbol.symbol = "DAX".into();
    for page in [other_symbol, tick_snapshot(100, 150, true, vec![])] {
        assert!(matches!(
            controller.ingest(generation, page),
            TickPageResult::Stale
        ));
    }
}

#[test]
fn cached_ticks_serve_only_their_own_symbol() {
    let mut controller = TickCacheController::default();
    let mut other_symbol = tick_snapshot(0, 10, true, vec![market_tick(1)]);
    other_symbol.symbol = "DAX".into();
    controller.insert_cache(tick_range(0, 10), other_symbol);
    assert_eq!(controller.begin(tick_request(0, 10)), [tick_range(0, 10)]);
}

#[test]
fn neighbouring_ranges_are_both_cached() {
    for ranges in [[(0, 10), (10, 20)], [(10, 20), (0, 10)]] {
        let mut controller = TickCacheController::default();
        for (from_ms, to_ms) in ranges {
            controller.insert_cache(
                tick_range(from_ms, to_ms),
                tick_snapshot(from_ms, to_ms, true, vec![]),
            );
        }
        assert_eq!(controller.entries.len(), 2);
    }
}

#[test]
fn the_profile_reports_its_age_and_its_pages() {
    let (mut controller, generation) = loading(0, 4);
    controller.ingest(generation, tick_snapshot(0, 4, false, vec![]));
    controller.ingest(generation, tick_snapshot(0, 2, true, vec![]));
    std::thread::sleep(std::time::Duration::from_millis(5));
    let (elapsed_ms, pages) = controller.profile_stats();
    assert!(elapsed_ms >= 5, "{elapsed_ms}");
    assert_eq!(pages, 2);
}
