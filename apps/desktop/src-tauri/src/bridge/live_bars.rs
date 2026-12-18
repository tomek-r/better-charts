//! Live bar profile windows refreshed from the newest bars after a quote.
//!
//! One read at a time serves every window of its timeframe. Each page that
//! advances a window publishes its profile up to the newest instant the page
//! reached, and the page reaching the window's live end closes it. A window
//! whose bars cannot be joined ends until the next full load starts it again.

use super::live_windows::{rest_until, LiveProfileView, LiveTarget, LIVE_READ_INTERVAL};
use super::{bar_profile_result, log_warn, MAX_PROFILE_BARS, TICK_ANSWER_TIMEOUT};
use rust_decimal::Decimal;
use std::time::{Duration, Instant};
use trading_core::protocol::{history_bars, timeframe_seconds, HistoryRequest, HistorySnapshot};
use trading_core::volume_profile::BarSeries;

struct LiveBarWindow {
    target: LiveTarget,
    series: BarSeries,
    edge_ms: i64,
}

impl LiveBarWindow {
    fn is_due(&self, quote_time_ms: i64) -> bool {
        self.edge_ms < quote_time_ms.min(self.target.live_until_ms)
    }

    fn belongs_to(&self, symbol: &str, timeframe: &str) -> bool {
        self.target.request.wire.symbol == symbol && self.series.timeframe() == timeframe
    }

    fn advance(
        &mut self,
        page: &HistorySnapshot,
        before_ms: i64,
        tick_size: Option<Decimal>,
        views: &mut Vec<LiveProfileView>,
    ) -> bool {
        let symbol = self.target.request.wire.symbol.clone();
        let timeframe = self.series.timeframe().to_owned();
        if self
            .series
            .merge_newer(page.candles.clone(), !page.complete)
            .is_err()
        {
            return end_window(&symbol, &timeframe, "new bars do not join the held series");
        }
        let end_ms = before_ms.min(self.target.live_until_ms);
        let mut request = self.target.request.clone();
        request.wire.to_ms = end_ms;
        let bars = self.series.covering(request.wire.from_ms, end_ms);
        if exceeds_profile_bar_limit(bars.len()) {
            return end_window(&symbol, &timeframe, "more than the profile bar limit");
        }
        let Some(tick_size) = tick_size else {
            return end_window(&symbol, &timeframe, "missing symbol tick size");
        };
        match bar_profile_result(&request, &timeframe, bars, tick_size) {
            Ok(profile) => {
                views.push(LiveProfileView {
                    live_key: self.target.key.clone(),
                    profile,
                });
                if end_ms >= self.target.live_until_ms {
                    false
                } else {
                    self.edge_ms = end_ms;
                    true
                }
            }
            Err(reason) => end_window(&symbol, &timeframe, reason),
        }
    }
}

struct LiveBarRead {
    page: HistoryRequest,
    asked_at: Instant,
}

/// The live bar windows of the bridge and the read they share.
#[derive(Default)]
pub(crate) struct LiveBarSlot {
    windows: Vec<LiveBarWindow>,
    in_flight: Option<LiveBarRead>,
    next_read_at: Option<Instant>,
}

impl LiveBarSlot {
    /// Starts `target`'s window on `series`, replacing its key, when live past its range.
    pub(crate) fn start(&mut self, target: LiveTarget, series: BarSeries) {
        self.release(&target.key);
        if target.live_until_ms <= target.request.wire.to_ms {
            return;
        }
        let edge_ms = target.request.wire.to_ms;
        self.windows.push(LiveBarWindow {
            target,
            series,
            edge_ms,
        });
    }

    /// Drops the window of `key`, leaving every other key's window.
    pub(crate) fn release(&mut self, key: &str) {
        self.windows.retain(|window| window.target.key != key);
    }

    /// Drops every window but those of `symbol`, since the chart left them.
    pub(crate) fn keep_symbol(&mut self, symbol: &str) {
        self.windows
            .retain(|window| window.target.request.wire.symbol == symbol);
    }

    /// The page the oldest due window waits for, once the quiet period passed and any read timed out.
    pub(crate) fn next_read(&mut self, quote_time_ms: i64, now: Instant) -> Option<HistoryRequest> {
        if let Some(read) = &self.in_flight {
            if now.saturating_duration_since(read.asked_at) < TICK_ANSWER_TIMEOUT {
                return None;
            }
            self.in_flight = None;
        }
        if self.next_read_at.is_some_and(|at| now < at) {
            return None;
        }
        let chosen = self
            .windows
            .iter()
            .filter(|window| window.is_due(quote_time_ms))
            .min_by_key(|window| window.edge_ms)?;
        let symbol = chosen.target.request.wire.symbol.clone();
        let timeframe = chosen.series.timeframe().to_owned();
        let due_windows = || {
            self.windows.iter().filter(|window| {
                window.is_due(quote_time_ms) && window.belongs_to(&symbol, &timeframe)
            })
        };
        let before_ms = quote_time_ms.min(
            due_windows()
                .map(|window| window.target.live_until_ms)
                .max()?,
        );
        let oldest_newest_ms = due_windows()
            .map(|window| window.series.newest_ms())
            .min()?;
        let bars = bars_to_request(&timeframe, oldest_newest_ms, before_ms)?;
        let page = HistoryRequest {
            symbol,
            timeframe,
            bars,
            before_ms: Some(before_ms),
        };
        self.in_flight = Some(LiveBarRead {
            page: page.clone(),
            asked_at: now,
        });
        self.next_read_at = Some(now + LIVE_READ_INTERVAL);
        Some(page)
    }

    /// Folds an answered page into the windows it belongs to and returns each view due.
    pub(crate) fn accept(
        &mut self,
        page: &HistorySnapshot,
        tick_size: Option<Decimal>,
    ) -> Vec<LiveProfileView> {
        let Some(read) = self.in_flight.as_ref() else {
            return Vec::new();
        };
        if read.page.symbol != page.symbol || read.page.timeframe != page.timeframe {
            return Vec::new();
        }
        let Some(before_ms) = read.page.before_ms else {
            return Vec::new();
        };
        self.in_flight = None;
        let mut views = Vec::new();
        self.windows.retain_mut(|window| {
            if !window.belongs_to(&page.symbol, &page.timeframe) || window.edge_ms >= before_ms {
                return true;
            }
            window.advance(page, before_ms, tick_size, &mut views)
        });
        views
    }

    /// Schedules the next read at the later of its quiet period and the calculation rest.
    pub(crate) fn rest(&mut self, finished_at: Instant, calculation: Duration) {
        self.next_read_at = Some(rest_until(self.next_read_at, finished_at, calculation));
    }

    /// Ends the windows of the read in flight that cannot join its failed page.
    pub(crate) fn end_read(&mut self) {
        let Some(read) = self.in_flight.take() else {
            return;
        };
        self.windows
            .retain(|window| !window.belongs_to(&read.page.symbol, &read.page.timeframe));
    }
}

fn bars_to_request(timeframe: &str, oldest_newest_ms: i64, before_ms: i64) -> Option<u16> {
    let timeframe_ms = i64::from(timeframe_seconds(timeframe)?).checked_mul(1000)?;
    if timeframe_ms <= 0 {
        return None;
    }
    let span_bars = before_ms.saturating_sub(oldest_newest_ms) / timeframe_ms;
    let needed = span_bars.saturating_add(2);
    let limit = i64::from(history_bars());
    if limit < 2 {
        return None;
    }
    u16::try_from(needed.clamp(2, limit)).ok()
}

fn exceeds_profile_bar_limit(bar_count: usize) -> bool {
    let Ok(bar_count) = u64::try_from(bar_count) else {
        return true;
    };
    bar_count > MAX_PROFILE_BARS
}

fn end_window(symbol: &str, timeframe: &str, reason: &str) -> bool {
    log_warn(&format!(
        "live bar profile {symbol} {timeframe} ends: {reason}"
    ));
    false
}
