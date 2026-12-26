use super::*;

fn price(text: &str) -> Decimal {
    text.parse().unwrap()
}

/// A bar whose high and low are all a true range reads.
fn price_bar(high: &str, low: &str) -> PriceBar {
    let high = price(high);
    let low = price(low);
    PriceBar {
        time_ms: 0,
        open: low,
        high,
        low,
        close: low,
        volume: Decimal::ZERO,
    }
}

#[test]
fn an_amount_that_already_has_one_figure_is_left_alone() {
    for text in ["1", "0.5", "7000", "0.007"] {
        assert_eq!(
            round_to_one_significant_figure(price(text)),
            price(text),
            "{text} is already one significant figure"
        );
    }
}

#[test]
fn a_digit_below_five_rounds_the_amount_down_to_its_figure() {
    let rounded = [
        ("8194.97", "8000"),
        ("3097.45", "3000"),
        ("949", "900"),
        ("14.9", "10"),
    ];
    for (amount, expected) in rounded {
        assert_eq!(
            round_to_one_significant_figure(price(amount)),
            price(expected),
            "{amount} rounds down to {expected}"
        );
    }
}

#[test]
fn a_digit_of_five_or_more_rounds_the_amount_up_to_its_figure() {
    let rounded = [
        ("6999.27", "7000"),
        ("95", "100"),
        ("15", "20"),
        ("0.0067447", "0.007"),
    ];
    for (amount, expected) in rounded {
        assert_eq!(
            round_to_one_significant_figure(price(amount)),
            price(expected),
            "{amount} rounds up to {expected}"
        );
    }
}

#[test]
fn an_exact_half_rounds_away_from_zero() {
    assert_eq!(
        round_to_one_significant_figure(price("950")),
        price("1000"),
        "950 sits exactly between 900 and 1000 and takes the larger one"
    );
    assert_eq!(
        round_to_one_significant_figure(price("0.00095")),
        price("0.001"),
        "0.00095 is 9.5 ten-thousandths, which rounds to one thousandth"
    );
}

#[test]
fn a_zero_amount_stays_zero() {
    assert_eq!(
        round_to_one_significant_figure(Decimal::ZERO),
        Decimal::ZERO,
        "a box that was never computed is still no box"
    );
}

#[test]
fn the_smallest_amount_keeps_its_figure() {
    let smallest = Decimal::new(1, 28);
    assert_eq!(
        round_to_one_significant_figure(smallest),
        smallest,
        "a positive amount never rounds down to the zero box a chart refuses"
    );
}

#[test]
fn the_first_bar_measures_its_true_range_without_a_previous_close() {
    assert_eq!(
        true_range(&price_bar("12", "10"), None),
        price("2"),
        "without a previous close the range is the high less the low"
    );
}

#[test]
fn a_gap_stretches_the_true_range_to_the_previous_close() {
    assert_eq!(
        true_range(&price_bar("15", "12"), Some(price("10"))),
        price("5"),
        "a high of 15 above a previous close of 10 is five"
    );
    assert_eq!(
        true_range(&price_bar("9", "8"), Some(price("12"))),
        price("4"),
        "a low of 8 below a previous close of 12 is four"
    );
}

#[test]
fn wilder_average_smooths_ranges_after_their_first_mean() {
    let ranges = [price("3"), price("6"), price("9"), price("12")];
    assert_eq!(
        wilder_average(&ranges, 3),
        price("8"),
        "the mean of the first three ranges is 6, then (6 * 2 + 12) / 3 is 8"
    );
}
