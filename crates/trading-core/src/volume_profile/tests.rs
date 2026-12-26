use super::fixed_range::infer_tick_size;
use super::*;

#[test]
fn merged_remote_price_counts_match_raw_ticks_and_grid_fallback() {
    let ticks = [
        tick(1, 100, 101, 2),
        tick(2, 100, 101, 4),
        tick(3, 100, 101, 6),
        tick(4, 110, 111, 0),
        tick(5, 0, 111, 6),
    ];
    let mut counts = FixedRangeProfileAccumulator::new(10);
    counts
        .merge_price_counts(Decimal::from(100), [3, 2, 0], true)
        .unwrap();
    counts
        .merge_price_counts(Decimal::from(101), [0, 0, 2], false)
        .unwrap();
    counts
        .merge_price_counts(Decimal::from(110), [0, 0, 0], true)
        .unwrap();
    counts
        .merge_price_counts(Decimal::ZERO, [0, 0, 0], true)
        .unwrap();
    counts
        .merge_quote_range(1, Some((Decimal::ZERO, Decimal::from(111))))
        .unwrap();
    assert_eq!(counts.inferred_tick_size(), Decimal::from(10));
    let config = FixedRangeProfileConfig {
        layout: RowLayout::Rows { count: 128 },
        tick_size: counts.inferred_tick_size(),
        ..Default::default()
    };
    assert_eq!(
        counts.calculate(&config),
        calculate_fixed_range_profile(&config, &ticks)
    );
}

#[test]
fn inferred_tick_size_without_bids_is_the_quote_spread() {
    let no_bids: [Decimal; 0] = [];
    let quote = |bid: i64, ask: i64| Some((Decimal::from(bid), Decimal::from(ask)));

    assert_eq!(infer_tick_size(no_bids, quote(5, 8)), Decimal::from(3));

    assert_eq!(
        infer_tick_size(no_bids, quote(5, 5)),
        Decimal::from(1),
        "a single quoted price leaves only the smallest tick"
    );

    assert_eq!(
        infer_tick_size(no_bids, quote(8, 5)),
        Decimal::from(1),
        "a crossed quote leaves only the smallest tick"
    );
}

fn tick(time_millis: i64, bid: i64, ask: i64, flags: u32) -> Tick {
    Tick {
        time_millis,
        bid: Decimal::from(bid),
        ask: Decimal::from(ask),
        flags,
    }
}

#[test]
fn planner_handles_full_and_partial_cache_without_overlapping_ranges() {
    let request = TickRange {
        start_ms: 0,
        end_ms: 10,
    };
    assert!(plan_tick_ranges(request, &[request]).is_empty());
    assert_eq!(
        plan_tick_ranges(
            request,
            &[TickRange {
                start_ms: 2,
                end_ms: 5
            }]
        ),
        vec![
            TickRange {
                start_ms: 0,
                end_ms: 2
            },
            TickRange {
                start_ms: 5,
                end_ms: 10
            }
        ]
    );
    assert_eq!(plan_tick_ranges(request, &[]), vec![request]);
    assert_eq!(
        plan_tick_ranges(
            TickRange {
                start_ms: 4,
                end_ms: 5
            },
            &[]
        ),
        vec![TickRange {
            start_ms: 4,
            end_ms: 5
        }]
    );
}

#[test]
fn planner_matches_coverage_for_unsorted_overlapping_and_clipped_cache() {
    let request = TickRange {
        start_ms: 10,
        end_ms: 110,
    };
    let mut seed = 17u64;
    for count in 0..=256 {
        let cached = (0..count)
            .map(|_| {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
                let start = ((seed >> 32) % 140) as i64;
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
                TickRange {
                    start_ms: start,
                    end_ms: start + ((seed >> 32) % 20) as i64 - 3,
                }
            })
            .collect::<Vec<_>>();
        let gaps = plan_tick_ranges(request, &cached);
        assert!(gaps.iter().all(|gap| gap.is_valid()
            && gap.start_ms >= request.start_ms
            && gap.end_ms <= request.end_ms));
        assert!(gaps
            .windows(2)
            .all(|pair| pair[0].end_ms < pair[1].start_ms));
        for time in request.start_ms..request.end_ms {
            let covered = cached
                .iter()
                .any(|range| range.is_valid() && range.start_ms <= time && time < range.end_ms);
            let missing = gaps
                .iter()
                .any(|range| range.start_ms <= time && time < range.end_ms);
            assert_ne!(covered, missing);
        }
        let mut reversed = cached;
        reversed.reverse();
        assert_eq!(gaps, plan_tick_ranges(request, &reversed));
    }
}

fn fixed_config(rows: usize) -> FixedRangeProfileConfig {
    FixedRangeProfileConfig {
        layout: RowLayout::Rows { count: rows },
        tick_size: Decimal::ONE,
        value_area_percent: Decimal::new(70, 2),
    }
}

fn ticks_per_row_config(ticks: u32, tick_size: Decimal) -> FixedRangeProfileConfig {
    FixedRangeProfileConfig {
        layout: RowLayout::TicksPerRow { ticks },
        tick_size,
        value_area_percent: Decimal::new(70, 2),
    }
}

/// One bid-flagged tick of weight per entry: bin `base + k` receives
/// `weights[k]`. Ask quotes stay positive but carry no ask flag.
fn weighted(base: i64, weights: &[u64]) -> Vec<Tick> {
    let mut ticks = Vec::new();
    let mut time = 0i64;
    for (offset, &weight) in weights.iter().enumerate() {
        for _ in 0..weight {
            time += 1;
            ticks.push(tick(
                time,
                base + offset as i64,
                base + offset as i64 + 1,
                TICK_FLAG_BID,
            ));
        }
    }
    ticks
}

#[test]
fn total_profile_counts_one_weight_per_flagged_tick_at_bid_price() {
    let ticks = vec![
        // Both sides change: exactly 1 total weight, at the BID price.
        tick(1, 10, 11, TICK_FLAG_BID | TICK_FLAG_ASK),
        tick(2, 20, 21, TICK_FLAG_BID),
        tick(3, 30, 31, TICK_FLAG_ASK),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.total_weight, 3);
    assert_eq!(profile.rejected_ticks, 0);
    assert_eq!(profile.actual_rows, 22);
    assert_eq!(profile.bins.len(), 22);
    let totals = profile.bins.iter().map(|bin| bin.total).collect::<Vec<_>>();
    assert_eq!(totals.iter().sum::<u64>(), 3);
    assert_eq!(totals[0], 1, "both-sides tick counts once at bid 10");
    assert_eq!(totals[10], 1, "bid-only tick counts once at bid 20");
    assert_eq!(totals[20], 1, "ask-only tick counts at its bid 30");
    assert_eq!(totals[1], 0, "ask price 11 carries no total weight");
    assert_eq!(totals[21], 0, "ask price 31 carries no total weight");
}

#[test]
fn ticks_without_change_flags_contribute_nothing() {
    let ticks = vec![
        tick(1, 100, 101, 0),
        tick(2, 100, 101, 0),
        tick(3, 105, 106, TICK_FLAG_BID),
        tick(4, 100, 101, 0),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.total_weight, 1, "only the flagged tick counts");
    assert_eq!(
        profile.rejected_ticks, 0,
        "valid unflagged quotes are not rejected"
    );
    assert_eq!(profile.actual_rows, 1);
    assert_eq!(profile.bins[0].low, "105");
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(profile.bins[0].bid, 1);
    assert_eq!(profile.bins[0].ask, 0);
}

#[test]
fn bid_and_ask_profiles_follow_their_own_flags() {
    let ticks = vec![
        tick(1, 100, 101, TICK_FLAG_ASK),
        tick(2, 102, 103, TICK_FLAG_BID | TICK_FLAG_ASK),
        tick(3, 102, 103, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    let sum = |pick: fn(&FixedRangeBin) -> u64| profile.bins.iter().map(pick).sum::<u64>();
    assert_eq!(sum(|bin| bin.total), 3);
    assert_eq!(sum(|bin| bin.bid), 2, "only the two TICK_FLAG_BID ticks");
    assert_eq!(sum(|bin| bin.ask), 2, "only the two TICK_FLAG_ASK ticks");
    assert!(
        sum(|bin| bin.bid) + sum(|bin| bin.ask) > sum(|bin| bin.total),
        "bid+ask may exceed total: both-sides tick adds 2 vs total 1"
    );
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(
        profile.bins[0].bid + profile.bins[0].ask,
        0,
        "ask-only tick puts total weight at its bid price where bid+ask fall short"
    );
    assert_eq!(profile.bins[1].total, 0);
    assert_eq!(
        profile.bins[1].ask, 1,
        "ask weight at the ask price can exceed the total weight of its bin"
    );
    assert_eq!(profile.poc.as_deref(), Some("102.5"));
    assert_eq!(profile.bid_poc.as_deref(), Some("102.5"));
    assert_eq!(profile.bid_val.as_deref(), Some("102"));
    assert_eq!(profile.bid_vah.as_deref(), Some("103"));
    assert_eq!(profile.ask_poc.as_deref(), Some("101.5"));
    assert_eq!(profile.ask_val.as_deref(), Some("100"));
    assert_eq!(profile.ask_vah.as_deref(), Some("104"));

    let bid_only = vec![tick(1, 100, 101, TICK_FLAG_BID)];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &bid_only);
    assert_eq!(profile.bid_poc.as_deref(), Some("100.5"));
    assert_eq!(profile.bid_val.as_deref(), Some("100"));
    assert_eq!(profile.bid_vah.as_deref(), Some("101"));
    assert_eq!(profile.ask_poc, None, "empty mode has no levels");
    assert_eq!(profile.ask_vah, None);
    assert_eq!(profile.ask_val, None);
}

#[test]
fn invalid_quotes_are_rejected_and_counted() {
    let ticks = vec![
        tick(1, 0, 2, TICK_FLAG_BID),
        tick(2, -1, 2, TICK_FLAG_ASK),
        // Rejected even without change flags: validity is checked first.
        tick(3, 0, 0, 0),
        tick(4, 10, 11, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.rejected_ticks, 3);
    assert_eq!(profile.total_weight, 1);
    assert_eq!(profile.actual_rows, 1);
    assert_eq!(profile.bins[0].total, 1);
    // rust_decimal cannot hold NaN/Infinity (Decimal::from_f64(f64::NAN)
    // is None), so non-finite quotes cannot reach this function; the
    // <= 0 guard rejects every representable invalid quote.
}

#[test]
fn bins_align_to_tick_grid_and_respect_row_target() {
    let config = FixedRangeProfileConfig {
        layout: RowLayout::Rows { count: 8 },
        tick_size: Decimal::new(25, 2), // 0.25
        value_area_percent: Decimal::new(70, 2),
    };
    let ticks = vec![
        Tick {
            time_millis: 1,
            bid: Decimal::from(100),
            ask: Decimal::from(101),
            flags: TICK_FLAG_BID,
        },
        Tick {
            time_millis: 2,
            bid: Decimal::new(11575, 2), // 115.75
            ask: Decimal::new(11600, 2), // 116.00
            flags: TICK_FLAG_BID,
        },
    ];
    let profile = calculate_fixed_range_profile(&config, &ticks);
    assert_eq!(profile.total_weight, 2);
    assert_eq!(
        profile.actual_rows, 8,
        "64 tick cells over target 8 -> 8 bins"
    );
    assert_eq!(profile.bins.len(), profile.actual_rows);
    assert!(profile.actual_rows <= 8);
    for bin in &profile.bins {
        let low: Decimal = bin.low.parse().unwrap();
        let high: Decimal = bin.high.parse().unwrap();
        let width = high - low;
        assert_eq!(
            (width / config.tick_size).fract(),
            Decimal::ZERO,
            "width {width} must be a whole multiple of tick size"
        );
        assert_eq!(
            (low / config.tick_size).fract(),
            Decimal::ZERO,
            "edge {low} must sit on the tick grid"
        );
    }
    assert_eq!(profile.bins[0].low, "100");
    assert_eq!(profile.bins[0].high, "102");
    assert_eq!(profile.bins[7].high, "116");
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(profile.bins[7].total, 1);
}

#[test]
fn narrow_range_produces_fewer_rows_than_target() {
    let mut config = fixed_config(128);
    config.tick_size = Decimal::new(5, 1); // 0.5
    let ticks = vec![
        Tick {
            time_millis: 1,
            bid: Decimal::from(100),
            ask: Decimal::from(101),
            flags: TICK_FLAG_BID,
        },
        Tick {
            time_millis: 2,
            bid: Decimal::new(1015, 1), // 101.5
            ask: Decimal::from(102),
            flags: TICK_FLAG_BID,
        },
    ];
    let profile = calculate_fixed_range_profile(&config, &ticks);
    assert_eq!(profile.actual_rows, 4, "3 tick cells + grid alignment");
    assert!(
        profile.actual_rows < DEFAULT_PROFILE_ROWS,
        "narrow range shrinks below target"
    );
    assert_eq!(profile.bins[0].low, "100");
    assert_eq!(profile.bins[0].high, "100.5");
    assert_eq!(profile.bins[3].high, "102");
    for bin in &profile.bins {
        let low: Decimal = bin.low.parse().unwrap();
        let high: Decimal = bin.high.parse().unwrap();
        assert_eq!(high - low, config.tick_size, "width falls back to one tick");
    }
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(profile.bins[3].total, 1);
}

#[test]
fn poc_tie_breaks_to_lower_bin_and_sits_at_bin_center() {
    let ticks = vec![
        tick(1, 10, 11, TICK_FLAG_BID),
        tick(2, 11, 12, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(profile.bins[1].total, 1);
    assert_eq!(
        profile.poc.as_deref(),
        Some("10.5"),
        "tie goes to the lower bin, reported at its center"
    );

    // Center of a wide bin: rows=1 forces a single 4-tick bin [10, 14).
    let wide = vec![
        tick(1, 10, 11, TICK_FLAG_BID),
        tick(2, 13, 14, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(1), &wide);
    assert_eq!(profile.actual_rows, 1);
    assert_eq!(profile.bins[0].center, "12");
    assert_eq!(profile.poc.as_deref(), Some("12"));
}

#[test]
fn value_area_expands_to_larger_weight_neighbor() {
    // Weights [1,5,2,8,1]: POC bin 3 (8); neighbors 2 vs 1 then 5 vs 1.
    let ticks = weighted(100, &[1, 5, 2, 8, 1]);
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.total_weight, 17);
    assert_eq!(profile.poc.as_deref(), Some("103.5"));
    assert_eq!(
        profile.val.as_deref(),
        Some("101"),
        "expansion must take the larger left bins, not the right edge"
    );
    assert_eq!(profile.vah.as_deref(), Some("104"));
}

#[test]
fn value_area_tie_expands_to_lower_side() {
    // Weights [5,3,6,3,1]: POC bin 2; immediate neighbors tie (3 vs 3),
    // so the left side must be taken first. total 18, target 12.6:
    // 6 -> +3 (tie, lower) -> +5 = 14 >= 12.6 stops at bins [0..2].
    let ticks = weighted(100, &[5, 3, 6, 3, 1]);
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.poc.as_deref(), Some("102.5"));
    assert_eq!(profile.val.as_deref(), Some("100"));
    assert_eq!(
        profile.vah.as_deref(),
        Some("103"),
        "taking the right side first would reach bin 3 and report 104"
    );
}

#[test]
fn value_area_expands_available_side_at_range_edge() {
    // Lower edge: POC bin 0 has no left neighbor; expansion must take
    // the (smaller) right side. total 5, target 3.5: 3 -> +1 = 4.
    let profile = calculate_fixed_range_profile(&fixed_config(128), &weighted(100, &[3, 1, 1]));
    assert_eq!(profile.poc.as_deref(), Some("100.5"));
    assert_eq!(profile.val.as_deref(), Some("100"));
    assert_eq!(profile.vah.as_deref(), Some("102"));

    // Upper edge: POC bin 2 has no right neighbor; expand left.
    let profile = calculate_fixed_range_profile(&fixed_config(128), &weighted(100, &[1, 1, 3]));
    assert_eq!(profile.poc.as_deref(), Some("102.5"));
    assert_eq!(profile.val.as_deref(), Some("101"));
    assert_eq!(profile.vah.as_deref(), Some("103"));
}

#[test]
fn value_area_stops_at_seventy_percent_threshold() {
    // Weights [2,4,3,1]: total 10, target exactly 7.0. POC bin 1 (4),
    // larger right neighbor 3 brings the area to exactly 7, and the
    // loop must stop even though bins 0 and 3 still have weight.
    let ticks = weighted(100, &[2, 4, 3, 1]);
    let profile = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(profile.poc.as_deref(), Some("101.5"));
    assert_eq!(profile.val.as_deref(), Some("101"));
    assert_eq!(
        profile.vah.as_deref(),
        Some("103"),
        "a strict > comparison would keep expanding to bin 0"
    );
}

#[test]
fn empty_range_yields_no_levels() {
    let profile = calculate_fixed_range_profile(&fixed_config(128), &[]);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.actual_rows, 0);
    assert_eq!(profile.total_weight, 0);
    assert_eq!(profile.rejected_ticks, 0);
    assert_eq!(profile.poc, None);
    assert_eq!(profile.vah, None);
    assert_eq!(profile.val, None);
    assert_eq!(profile.bid_poc, None);
    assert_eq!(profile.bid_vah, None);
    assert_eq!(profile.bid_val, None);
    assert_eq!(profile.ask_poc, None);
    assert_eq!(profile.ask_vah, None);
    assert_eq!(profile.ask_val, None);

    let rejected_only = vec![tick(1, 0, 1, TICK_FLAG_BID)];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &rejected_only);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.rejected_ticks, 1);
    assert_eq!(profile.poc, None);

    let unflagged_only = vec![tick(1, 5, 6, 0)];
    let profile = calculate_fixed_range_profile(&fixed_config(128), &unflagged_only);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.total_weight, 0);
    assert_eq!(profile.rejected_ticks, 0);
    assert_eq!(profile.vah, None);
    assert_eq!(profile.val, None);
}

#[test]
fn identical_input_produces_identical_profile() {
    let ticks = {
        let mut ticks = weighted(100, &[3, 1, 4, 1, 5]);
        ticks.push(tick(99, 0, 2, TICK_FLAG_BID));
        ticks.push(tick(100, 100, 101, 0));
        ticks
    };
    let first = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    let second = calculate_fixed_range_profile(&fixed_config(128), &ticks);
    assert_eq!(first, second);
}

#[test]
fn invalid_configuration_yields_empty_profile() {
    let ticks = vec![tick(1, 100, 101, TICK_FLAG_BID)];
    let mut config = fixed_config(128);
    config.tick_size = Decimal::ZERO;
    let profile = calculate_fixed_range_profile(&config, &ticks);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.actual_rows, 0);
    assert_eq!(profile.rejected_ticks, 0);
    assert_eq!(profile.poc, None);

    let config = fixed_config(0);
    let profile = calculate_fixed_range_profile(&config, &ticks);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.total_weight, 0);
    assert_eq!(profile.poc, None);

    let config = ticks_per_row_config(0, Decimal::ONE);
    let profile = calculate_fixed_range_profile(&config, &ticks);
    assert!(profile.bins.is_empty());
    assert_eq!(profile.total_weight, 0);
}

#[test]
fn ticks_per_row_edges_are_multiples_of_the_tick_size() {
    let tick_size = Decimal::new(25, 2); // 0.25
    let ticks = vec![
        tick(1, 100, 101, TICK_FLAG_BID),
        Tick {
            time_millis: 2,
            bid: Decimal::new(10575, 2), // 105.75
            ask: Decimal::new(10600, 2),
            flags: TICK_FLAG_BID,
        },
    ];
    // 24 tick cells at 4 ticks (1.00) per row: 6 rows from 100 to 106.
    let profile = calculate_fixed_range_profile(&ticks_per_row_config(4, tick_size), &ticks);
    assert_eq!(profile.actual_rows, 6);
    assert_eq!(profile.bins[0].low, "100");
    assert_eq!(profile.bins[5].high, "106");
    for bin in &profile.bins {
        let low: Decimal = bin.low.parse().unwrap();
        let high: Decimal = bin.high.parse().unwrap();
        assert_eq!(high - low, Decimal::ONE);
        assert_eq!((low / tick_size).fract(), Decimal::ZERO);
    }
    assert_eq!(profile.bins[0].total, 1);
    assert_eq!(profile.bins[5].total, 1);
}

#[test]
fn ticks_per_row_row_count_follows_the_range() {
    let narrow = [
        tick(1, 10, 11, TICK_FLAG_BID),
        tick(2, 19, 20, TICK_FLAG_BID),
    ];
    let wide = [
        tick(1, 10, 11, TICK_FLAG_BID),
        tick(2, 49, 50, TICK_FLAG_BID),
    ];
    let config = ticks_per_row_config(5, Decimal::ONE);
    // 10 cells -> 2 rows; 40 cells -> 8 rows.
    assert_eq!(
        calculate_fixed_range_profile(&config, &narrow).actual_rows,
        2
    );
    assert_eq!(calculate_fixed_range_profile(&config, &wide).actual_rows, 8);
}

#[test]
fn ticks_per_row_is_coarsened_to_the_smallest_width_within_the_bin_limit() {
    let at_limit = [
        tick(1, 1, 2, TICK_FLAG_BID),
        tick(2, 1000, 1001, TICK_FLAG_BID),
    ];
    let config = ticks_per_row_config(1, Decimal::ONE);
    let profile = calculate_fixed_range_profile(&config, &at_limit);
    assert_eq!(profile.actual_rows, 1000, "exactly the limit is kept");

    // 2001 cells at 1 tick per row would need 2001 rows; 3 ticks is the
    // smallest width that fits (2 ticks still gives 1001 rows).
    let beyond = [
        tick(1, 1, 2, TICK_FLAG_BID),
        tick(2, 2001, 2002, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&config, &beyond);
    assert_eq!(profile.actual_rows, 667);
    assert_eq!(profile.bins[0].high, "4");
    assert_eq!(calculate_fixed_range_profile(&config, &beyond), profile);
}

#[test]
fn a_row_count_above_the_bin_limit_is_coarsened_too() {
    let beyond = [
        tick(1, 1, 2, TICK_FLAG_BID),
        tick(2, 2001, 2002, TICK_FLAG_BID),
    ];
    let profile = calculate_fixed_range_profile(&fixed_config(5000), &beyond);
    assert_eq!(profile.actual_rows, 667);
}

#[test]
fn value_area_widens_with_its_percent() {
    // Weights [1,5,2,8,1]: total 17, POC bin 3.
    let ticks = weighted(100, &[1, 5, 2, 8, 1]);
    let levels = |percent: u8| {
        let config = FixedRangeProfileConfig {
            value_area_percent: value_area_fraction(percent).unwrap(),
            ..fixed_config(128)
        };
        let profile = calculate_fixed_range_profile(&config, &ticks);
        (profile.val.unwrap(), profile.vah.unwrap())
    };
    // 50%: target 8.5; the POC alone is 8, adding bin 2 (2) reaches 10.
    assert_eq!(levels(50), ("102".to_owned(), "104".to_owned()));
    // 70%: target 11.9; bin 2 then bin 1 (5) reaches 15.
    assert_eq!(levels(70), ("101".to_owned(), "104".to_owned()));
    // 100%: every bin is included.
    assert_eq!(levels(100), ("100".to_owned(), "105".to_owned()));
}

#[test]
fn invalid_profile_settings_are_rejected() {
    assert_eq!(
        RowLayout::Rows { count: 0 }.validate_request(),
        Err(ProfileSettingError::RowCountOutOfRange)
    );
    assert_eq!(
        RowLayout::Rows { count: 129 }.validate_request(),
        Err(ProfileSettingError::RowCountOutOfRange)
    );
    assert_eq!(
        RowLayout::TicksPerRow { ticks: 0 }.validate_request(),
        Err(ProfileSettingError::TicksPerRowOutOfRange)
    );
    assert_eq!(
        RowLayout::TicksPerRow { ticks: 100_001 }.validate_request(),
        Err(ProfileSettingError::TicksPerRowOutOfRange)
    );
    assert_eq!(RowLayout::Rows { count: 128 }.validate_request(), Ok(()));
    assert_eq!(
        RowLayout::TicksPerRow { ticks: 100_000 }.validate_request(),
        Ok(())
    );
    assert_eq!(
        value_area_fraction(0),
        Err(ProfileSettingError::ValueAreaPercentOutOfRange)
    );
    assert_eq!(
        value_area_fraction(101),
        Err(ProfileSettingError::ValueAreaPercentOutOfRange)
    );
    assert_eq!(value_area_fraction(70), Ok(Decimal::new(70, 2)));
    assert_eq!(value_area_fraction(100), Ok(Decimal::ONE));
}

#[test]
fn row_layout_uses_the_tagged_camel_case_request_shape() {
    let rows: RowLayout = serde_json::from_str(r#"{"kind":"rows","count":64}"#).unwrap();
    assert_eq!(rows, RowLayout::Rows { count: 64 });
    let ticks: RowLayout = serde_json::from_str(r#"{"kind":"ticksPerRow","ticks":4}"#).unwrap();
    assert_eq!(ticks, RowLayout::TicksPerRow { ticks: 4 });
    assert!(serde_json::from_str::<RowLayout>(r#"{"kind":"bins","count":4}"#).is_err());
}
#[test]
fn streamed_profile_equals_batch_with_late_price_extremes_and_flag_changes() {
    let ticks = (0..300_100)
        .map(|i| {
            let price = if i < 250_000 {
                100 + i % 10
            } else {
                400 + i % 20
            };
            tick(i, price, price + 2, [2, 4, 6, 0][i as usize % 4])
        })
        .chain([tick(400_000, 0, 1, 6)])
        .collect::<Vec<_>>();
    let mut stream = FixedRangeProfileAccumulator::new(100);
    for tick in &ticks {
        stream.push(tick).unwrap();
    }
    assert!(stream.price_count() < 100);
    assert_eq!(
        stream.calculate(&fixed_config(128)),
        calculate_fixed_range_profile(&fixed_config(128), &ticks)
    );
    assert_eq!(
        stream.calculate(&fixed_config(128)),
        stream.calculate(&fixed_config(128))
    );
}

#[test]
fn streaming_price_capacity_failure_does_not_mutate_existing_counts() {
    let mut stream = FixedRangeProfileAccumulator::new(2);
    stream.push(&tick(0, 100, 101, 6)).unwrap();
    let before = stream.calculate(&fixed_config(128));
    assert!(stream.push(&tick(1, 101, 102, 6)).is_err());
    assert_eq!(before, stream.calculate(&fixed_config(128)));
}

#[test]
fn price_counts_are_added_only_by_a_price_carrying_counts() {
    let mut silent = FixedRangeProfileAccumulator::new(1);
    silent
        .merge_price_counts(Decimal::from(100), [0, 0, 0], true)
        .unwrap();
    assert_eq!(silent.price_count(), 0, "zero counts add no price");

    let mut counted = FixedRangeProfileAccumulator::new(1);
    counted
        .merge_price_counts(Decimal::from(100), [1, 1, 1], false)
        .unwrap();
    assert_eq!(counted.price_count(), 1, "counts add their price once");
}

#[test]
fn a_seen_price_can_be_merged_again_at_the_price_limit() {
    let mut counts = FixedRangeProfileAccumulator::new(1);
    counts
        .merge_price_counts(Decimal::from(100), [1, 1, 0], true)
        .unwrap();
    assert!(
        counts
            .merge_price_counts(Decimal::from(100), [1, 1, 0], true)
            .is_ok(),
        "the price already holds the only slot"
    );
    assert_eq!(counts.price_count(), 1);
}

#[test]
fn a_second_price_over_the_limit_is_rejected_however_it_is_seen() {
    let mut bid_only = FixedRangeProfileAccumulator::new(1);
    bid_only
        .merge_price_counts(Decimal::from(100), [0, 0, 0], true)
        .unwrap();
    assert_eq!(
        bid_only.merge_price_counts(Decimal::from(101), [0, 0, 0], true),
        Err("too many distinct profile prices"),
        "a second price seen only as a bid takes a slot the limit has spent"
    );

    let mut counted = FixedRangeProfileAccumulator::new(1);
    counted
        .merge_price_counts(Decimal::from(100), [1, 0, 0], false)
        .unwrap();
    assert_eq!(
        counted.merge_price_counts(Decimal::from(101), [1, 0, 0], false),
        Err("too many distinct profile prices"),
        "a second contributing price takes a slot the limit has spent"
    );
}

#[test]
fn pushing_the_same_quote_twice_stays_within_one_price() {
    let mut stream = FixedRangeProfileAccumulator::new(1);
    stream.push(&tick(1, 100, 100, 6)).unwrap();
    stream.push(&tick(1, 100, 100, 6)).unwrap();
    assert_eq!(stream.price_count(), 1);
}

#[test]
fn pushing_an_unflagged_quote_is_accepted_and_holds_no_extra_price() {
    let mut stream = FixedRangeProfileAccumulator::new(2);
    stream.push(&tick(1, 100, 101, 6)).unwrap();
    stream.push(&tick(2, 102, 103, 0)).unwrap();
    assert_eq!(stream.price_count(), 2);
}

#[test]
fn pushing_a_zero_ask_counts_a_rejected_tick_and_no_price() {
    let mut stream = FixedRangeProfileAccumulator::new(4);
    stream.push(&tick(1, 100, 0, TICK_FLAG_BID)).unwrap();
    assert_eq!(stream.price_count(), 0);
    assert_eq!(stream.calculate(&fixed_config(5)).rejected_ticks, 1);
}

#[test]
fn one_pushed_quote_sets_the_inferred_tick_size_to_its_spread() {
    let mut stream = FixedRangeProfileAccumulator::new(2);
    stream
        .push(&tick(1, 100, 102, TICK_FLAG_BID | TICK_FLAG_ASK))
        .unwrap();
    assert_eq!(stream.inferred_tick_size(), Decimal::from(2));
}
