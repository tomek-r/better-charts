use rust_decimal::{Decimal, RoundingStrategy};

const PERCENT_SCALE: u32 = 2;

/// A day's move in decimal text: the price change at the larger scale of the
/// two closes, and the percentage change at exactly two decimals.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DailyChange {
    pub change: String,
    pub percent: String,
}

/// The day's change from `last` and `previous_close`, or `None` when either
/// text is no decimal or `previous_close` is not above zero.
pub fn daily_change(last: &str, previous_close: &str) -> Option<DailyChange> {
    let last = last.parse::<Decimal>().ok()?;
    let previous = previous_close.parse::<Decimal>().ok()?;
    if previous <= Decimal::ZERO {
        return None;
    }
    let scale = last.scale().max(previous.scale());
    let change = last.checked_sub(previous)?;
    let percent = change
        .checked_div(previous)?
        .checked_mul(Decimal::from(100))?
        .round_dp_with_strategy(PERCENT_SCALE, RoundingStrategy::MidpointAwayFromZero);
    Some(DailyChange {
        change: fixed_text(change, scale),
        percent: fixed_text(percent, PERCENT_SCALE),
    })
}

/// Formats a decimal at exactly `scale` decimals, never with a negative zero.
fn fixed_text(mut value: Decimal, scale: u32) -> String {
    if value.is_zero() {
        value = Decimal::ZERO;
    }
    value.rescale(scale);
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn expected(change: &str, percent: &str) -> Option<DailyChange> {
        Some(DailyChange {
            change: change.to_owned(),
            percent: percent.to_owned(),
        })
    }

    #[test]
    fn daily_change_computes_a_rise() {
        assert_eq!(daily_change("105.5", "100"), expected("5.5", "5.50"));
    }

    #[test]
    fn daily_change_computes_a_fall() {
        assert_eq!(daily_change("95.25", "100"), expected("-4.75", "-4.75"));
    }

    #[test]
    fn daily_change_reports_no_change_at_the_larger_scale() {
        assert_eq!(daily_change("100.50", "100.5"), expected("0.00", "0.00"));
    }

    #[test]
    fn daily_change_keeps_the_larger_scale_of_both_texts() {
        assert_eq!(daily_change("1.5000", "1.25"), expected("0.2500", "20.00"));
    }

    #[test]
    fn daily_change_keeps_a_small_change_when_the_percent_rounds_to_zero() {
        assert_eq!(daily_change("99.999", "100"), expected("-0.001", "0.00"));
    }

    #[test]
    fn daily_change_rejects_a_non_positive_previous_close() {
        assert_eq!(daily_change("100", "0"), None);
        assert_eq!(daily_change("100", "0.00"), None);
        assert_eq!(daily_change("100", "-1"), None);
        assert_eq!(daily_change("100", "-0.01"), None);
    }

    #[test]
    fn daily_change_rejects_unreadable_texts() {
        assert_eq!(daily_change("abc", "100"), None);
        assert_eq!(daily_change("100", "abc"), None);
        assert_eq!(daily_change("", "100"), None);
        assert_eq!(daily_change("100", ""), None);
        assert_eq!(daily_change("1,5", "1"), None);
        assert_eq!(daily_change("1.2.3", "1"), None);
    }

    #[test]
    fn daily_change_handles_huge_values_without_overflow() {
        assert_eq!(
            daily_change("200000000000000000000000000", "100000000000000000000000000"),
            expected("100000000000000000000000000", "100.00")
        );
        assert_eq!(daily_change("79228162514264337593543950335", "1"), None);
        assert_eq!(
            daily_change(
                "79228162514264337593543950335",
                "0.0000000000000000000000000001"
            ),
            None
        );
    }
}
