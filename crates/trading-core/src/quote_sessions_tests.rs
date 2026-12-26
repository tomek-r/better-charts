use super::*;
use crate::protocol::QuoteSession;

/// Monday 2026-12-14 00:00 server time: the week's offset is exactly one day.
const MONDAY_MS: i64 = 1_797_206_400_000;
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;

fn session(day: u8, from_s: u32, to_s: u32) -> QuoteSession {
    QuoteSession { day, from_s, to_s }
}

/// Monday to Friday, each day quoting from 01:00 to its own midnight: every
/// midnight joins, and Friday's close is the week's only break.
fn weekday_schedule() -> QuoteSchedule {
    let sessions: Vec<QuoteSession> = (1..=5).map(|day| session(day, 3600, 86_400)).collect();
    from_sessions(&sessions)
}

#[test]
fn a_session_opening_between_two_ticks_is_a_break() {
    let schedule = weekday_schedule();
    // Monday 23:59:59, Tuesday 00:30, Tuesday 00:59:59.500 and Tuesday 01:00:00.
    let monday_late_ms = MONDAY_MS + 23 * HOUR_MS + 3_599 * 1_000;
    let tuesday_early_ms = MONDAY_MS + DAY_MS + 1_800 * 1_000;
    let tuesday_open_ms = MONDAY_MS + DAY_MS + HOUR_MS;
    let tuesday_before_open_ms = tuesday_open_ms - 500;

    // Monday's close and Tuesday's open: the bar must not span them.
    assert!(schedule.opens_between(monday_late_ms, tuesday_open_ms));
    // Inside one session no quote session opens later.
    let monday_ten_ms = MONDAY_MS + 10 * HOUR_MS;
    let monday_eleven_ms = MONDAY_MS + 11 * HOUR_MS;
    assert!(!schedule.opens_between(monday_ten_ms, monday_eleven_ms));
    // Both ticks sit before Tuesday's open, half a second short of it.
    assert!(!schedule.opens_between(tuesday_before_open_ms, tuesday_early_ms));
    // An open that is the later tick's own instant still opened between them.
    assert!(schedule.opens_between(tuesday_early_ms, tuesday_open_ms));
}

#[test]
fn a_skipped_session_still_opens_a_new_one() {
    let schedule = weekday_schedule();
    let tuesday_noon_ms = MONDAY_MS + DAY_MS + 12 * HOUR_MS;
    let thursday_noon_ms = tuesday_noon_ms + 2 * DAY_MS;
    // A holiday the broker never quoted still opens a session after the break.
    assert!(schedule.opens_between(tuesday_noon_ms, thursday_noon_ms));
}

#[test]
fn a_market_that_never_closes_has_no_break() {
    let sessions: Vec<QuoteSession> = (0..=6).map(|day| session(day, 0, 86_400)).collect();
    let schedule = from_sessions(&sessions);
    let monday_morning_ms = MONDAY_MS + 10 * HOUR_MS;
    assert!(!schedule.opens_between(monday_morning_ms, monday_morning_ms + DAY_MS));
    let next_monday_morning_ms = monday_morning_ms + WEEK_MS + HOUR_MS;
    assert!(!schedule.opens_between(monday_morning_ms, next_monday_morning_ms));
}

#[test]
fn a_forex_week_breaks_over_the_week_end_and_joins_at_midnight() {
    let mut sessions = vec![session(0, 79_200, 86_400), session(5, 0, 79_200)];
    for day in 1..=4 {
        sessions.push(session(day, 0, 86_400));
    }
    let schedule = from_sessions(&sessions);
    // Friday 21:00 and Sunday 22:00:00.001, either side of the week's end.
    let friday_evening_ms = MONDAY_MS + 4 * DAY_MS + 21 * HOUR_MS;
    let sunday_open_ms = MONDAY_MS + 6 * DAY_MS + 22 * HOUR_MS + 1;
    assert!(schedule.opens_between(friday_evening_ms, sunday_open_ms));
    // Tuesday and Wednesday join through the midnight, so nothing opens.
    let tuesday_morning_ms = MONDAY_MS + DAY_MS + 10 * HOUR_MS;
    assert!(!schedule.opens_between(tuesday_morning_ms, tuesday_morning_ms + DAY_MS));
}

#[test]
fn a_row_past_midnight_runs_past_midnight_with_or_without_mt5s_shift() {
    let unshifted = from_sessions(&[session(1, 79_200, 3_600), session(2, 3_600, 86_400)]);
    let shifted = from_sessions(&[session(1, 79_200, 90_000), session(2, 3_600, 86_400)]);
    let monday_evening_ms = MONDAY_MS + 23 * HOUR_MS;
    let tuesday_early_ms = MONDAY_MS + DAY_MS + 2 * HOUR_MS;
    assert!(!unshifted.opens_between(monday_evening_ms, tuesday_early_ms));
    assert!(!shifted.opens_between(monday_evening_ms, tuesday_early_ms));
}

#[test]
fn a_session_running_through_sunday_midnight_lands_on_the_first_day_of_the_week() {
    let schedule = from_sessions(&[session(6, 79_200, 86_400), session(0, 0, 86_400)]);
    let monday_noon_ms = MONDAY_MS + 12 * HOUR_MS;
    assert!(!schedule.opens_between(monday_noon_ms, monday_noon_ms + HOUR_MS));
    let saturday_evening_ms = MONDAY_MS + 5 * DAY_MS + 21 * HOUR_MS;
    assert!(schedule.opens_between(saturday_evening_ms, saturday_evening_ms + HOUR_MS));
    // Sunday's own midnight is the end of Saturday's session, not its start.
    let sunday_late_ms = MONDAY_MS + 6 * DAY_MS + 23 * HOUR_MS;
    assert!(!schedule.opens_between(sunday_late_ms, sunday_late_ms + HOUR_MS));
}

#[test]
fn a_week_opening_at_sunday_midnight_without_its_end_still_opens_there() {
    let schedule = from_sessions(&[session(0, 0, 3_600), session(1, 3_600, 7_200)]);
    let saturday_late_ms = MONDAY_MS - DAY_MS - HOUR_MS;
    let sunday_early_ms = MONDAY_MS - DAY_MS + HOUR_MS;
    assert!(
        schedule.opens_between(saturday_late_ms, sunday_early_ms),
        "Sunday 00:00 opens the week even though the schedule stops on Monday"
    );
}

#[test]
fn a_schedule_with_no_session_or_no_span_opens_nothing() {
    let empty = from_sessions(&[]);
    let monday_morning_ms = MONDAY_MS + 10 * HOUR_MS;
    let thursday_morning_ms = monday_morning_ms + 3 * DAY_MS;
    assert!(!empty.opens_between(monday_morning_ms, thursday_morning_ms));

    let schedule = weekday_schedule();
    assert!(!schedule.opens_between(monday_morning_ms, monday_morning_ms - HOUR_MS));
    // Eight days hold every second of the schedule.
    assert!(schedule.opens_between(monday_morning_ms, monday_morning_ms + 8 * DAY_MS));
}

#[test]
fn a_whole_week_counted_from_the_epoch_contains_an_open() {
    assert!(
        weekday_schedule().opens_between(0, WEEK_MS),
        "the week from the epoch holds the schedule's weekday opens"
    );
}
