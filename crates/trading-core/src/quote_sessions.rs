//! The symbol's weekly quote hours, read as the breaks a trading week has, so
//! an N-tick bar can close where trading stops instead of spanning the break.
//!
//! A break lies between two ticks when a quote session opens after the earlier
//! tick and no later than the later one. Whether the break was a nightly close,
//! a week end or a holiday the broker never traded does not matter: the session
//! opens again, so the ticks belong to different quote sessions and the bar
//! must not span them.

use crate::protocol::QuoteSession;

/// The seconds of a day a quote session row counts its hours from.
const DAY_S: i64 = 86_400;

/// The seconds of a server week, counted from Sunday 00:00.
const WEEK_S: i64 = 7 * DAY_S;

/// The milliseconds a server week holds.
const WEEK_MS: i64 = WEEK_S * MILLISECONDS_PER_SECOND;

/// The milliseconds in a second: ticks arrive timed in epoch milliseconds and a
/// schedule is laid out in seconds of the week.
const MILLISECONDS_PER_SECOND: i64 = 1_000;

/// The day of the week 1970-01-01 was, counted from Sunday: a Thursday.
const EPOCH_WEEKDAY: i64 = 4;

/// A span of quote hours, half open: trading runs from `start_s` up to, but not
/// including, `end_s`, both seconds of the server week counted from Sunday 00:00.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct QuoteSpan {
    start_s: i64,
    end_s: i64,
}

/// The symbol's weekly quote hours, merged into the sessions trading runs
/// without a break and the seconds of the week those sessions open at.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QuoteSchedule {
    /// The seconds of the week (Sunday 00:00 = 0) where a merged session opens,
    /// ascending. A week that never closes has no start at all.
    starts_s: Vec<i64>,
}

/// The schedule `sessions` describe.
pub fn from_sessions(sessions: &[QuoteSession]) -> QuoteSchedule {
    let mut spans: Vec<QuoteSpan> = Vec::new();
    for session in sessions {
        let span = quote_span(session);
        if covers_whole_week(span) {
            // A market quoting every hour of the week never closes, so it has
            // no session start to break a bar at.
            return QuoteSchedule::default();
        }
        spans.extend(split_at_week_end(span));
    }
    QuoteSchedule {
        starts_s: session_starts(&merged_spans(spans)),
    }
}

/// The hours `session` quotes, laid on the week: MT5 shifts a row running past
/// midnight out to the next day, and a terminal that omits the shift leaves
/// `to_s` at or before `from_s` instead, which is the same night of trading.
fn quote_span(session: &QuoteSession) -> QuoteSpan {
    let day_start_s = i64::from(session.day) * DAY_S;
    let from_s = i64::from(session.from_s);
    let to_s = i64::from(session.to_s);
    let runs_past_midnight = to_s <= from_s;
    QuoteSpan {
        start_s: day_start_s + from_s,
        end_s: day_start_s + to_s + if runs_past_midnight { DAY_S } else { 0 },
    }
}

/// True when `span` quotes every hour of the week.
fn covers_whole_week(span: QuoteSpan) -> bool {
    span.end_s - span.start_s >= WEEK_S
}

/// `span` split at the week's end, so no span runs across Sunday 00:00: the
/// hours it spills past the week's end belong to the week's first day.
fn split_at_week_end(span: QuoteSpan) -> Vec<QuoteSpan> {
    if span.end_s <= WEEK_S {
        return vec![span];
    }
    vec![
        QuoteSpan {
            start_s: span.start_s,
            end_s: WEEK_S,
        },
        QuoteSpan {
            start_s: 0,
            end_s: span.end_s - WEEK_S,
        },
    ]
}

/// The sessions `spans` quote, ordered by their first hour, with every span
/// that overlaps or touches the one before it folded into that session.
fn merged_spans(mut spans: Vec<QuoteSpan>) -> Vec<QuoteSpan> {
    spans.sort_by_key(|span| span.start_s);
    let mut sessions: Vec<QuoteSpan> = Vec::new();
    for span in spans {
        match sessions.last_mut() {
            Some(session) if span.start_s <= session.end_s => {
                session.end_s = session.end_s.max(span.end_s);
            }
            _ => sessions.push(span),
        }
    }
    sessions
}

/// The seconds of the week `sessions` open at: a week whose sessions run through
/// Sunday 00:00 in one session does not open there, and a market quoting every
/// hour of the week opens no session at all.
fn session_starts(sessions: &[QuoteSpan]) -> Vec<i64> {
    let trades_through_week_start = sessions
        .first()
        .zip(sessions.last())
        .is_some_and(|(first, last)| first.start_s == 0 && last.end_s == WEEK_S);
    sessions
        .iter()
        .skip(usize::from(trades_through_week_start))
        .map(|session| session.start_s)
        .collect()
}

impl QuoteSchedule {
    /// True when a quote session opens strictly after `earlier_ms` and no later
    /// than `later_ms`, so the two ticks sit on opposite sides of a break.
    pub fn opens_between(&self, earlier_ms: i64, later_ms: i64) -> bool {
        if later_ms <= earlier_ms || self.starts_s.is_empty() {
            return false;
        }
        if later_ms - earlier_ms >= WEEK_MS {
            // A whole week holds every second of the schedule, so the earlier
            // tick's own week already opens the next session.
            return true;
        }
        let position_ms = week_position_ms(earlier_ms);
        self.starts_s.iter().any(|&start_s| {
            let until_open_ms =
                (start_s * MILLISECONDS_PER_SECOND - position_ms).rem_euclid(WEEK_MS);
            // A tick standing on the schedule's own open second waits for that
            // session's next week, not for the instant it stands on.
            let wait_ms = if until_open_ms == 0 {
                WEEK_MS
            } else {
                until_open_ms
            };
            earlier_ms + wait_ms <= later_ms
        })
    }
}

/// The milliseconds from Sunday 00:00 of the week `time_ms` falls in.
fn week_position_ms(time_ms: i64) -> i64 {
    let weekday_ms = EPOCH_WEEKDAY * DAY_S * MILLISECONDS_PER_SECOND;
    (time_ms + weekday_ms).rem_euclid(WEEK_MS)
}

#[cfg(test)]
#[path = "quote_sessions_tests.rs"]
mod tests;
