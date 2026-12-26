//! Tests of what the bar cache remembers and forgets.
use super::*;
use trading_core::protocol::MarketCandle;

fn series(timeframe: &str) -> BarSeries {
    let bar = MarketCandle {
        time_ms: 0,
        open: "1".into(),
        high: "1".into(),
        low: "1".into(),
        close: "1".into(),
        tick_volume: 1,
        spread: 0,
        real_volume: 0,
    };
    BarSeries::new(timeframe, vec![bar], false).unwrap()
}

#[test]
fn a_used_series_outlives_the_ones_not_used_since() {
    let mut cache = ProfileBarCache::default();
    for timeframe in ["M1", "M5", "M15"] {
        cache.store("NAS", series(timeframe));
    }
    cache.mark_used("NAS", "M1");
    cache.store("NAS", series("H1"));
    assert!(cache.get("NAS", "M1").is_some());
    assert!(cache.get("NAS", "M5").is_none());
}

#[test]
fn a_history_start_is_known_per_symbol_and_timeframe() {
    let mut cache = ProfileBarCache::default();
    cache.remember_history_start("NAS", "M1", 100);
    cache.remember_history_start("NAS", "M5", 50);
    cache.remember_history_start("DAX", "M1", 70);
    cache.remember_history_start("NAS", "M1", 200);
    assert_eq!(cache.history_starting_after("NAS", "M1", 199), Some(200));
    assert_eq!(cache.history_starting_after("NAS", "M1", 200), None);
    assert_eq!(cache.history_starting_after("NAS", "M5", 0), Some(50));

    cache.forget_history_start("NAS", "M1");
    assert_eq!(cache.history_starting_after("NAS", "M1", 0), None);
    assert_eq!(cache.history_starting_after("NAS", "M5", 0), Some(50));
    cache.retain_symbol(Some("DAX"));
    assert_eq!(cache.history_starting_after("NAS", "M5", 0), None);
    assert_eq!(cache.history_starting_after("DAX", "M1", 0), Some(70));
}

#[test]
fn only_the_newest_history_starts_are_remembered() {
    let mut cache = ProfileBarCache::default();
    for index in 0..=MAX_REMEMBERED_HISTORY_STARTS {
        cache.remember_history_start(&format!("S{index}"), "M1", 1);
    }
    assert_eq!(cache.history_starting_after("S0", "M1", 0), None);
    assert_eq!(cache.history_starting_after("S1", "M1", 0), Some(1));
}
