//! The previous daily close of each watched symbol: the newest quote the EA
//! sent, the daily close that quote is measured against, when a symbol may be
//! asked again, and the one daily read the history reader awaits.

use std::collections::HashMap;
use std::time::{Duration, Instant};
use trading_core::daily_change::{daily_change, DailyChange};
use trading_core::protocol::{HistoryRequest, HistorySnapshot, WatchQuote};

/// Request-id family of the daily-close reads.
pub(crate) const WATCH_DAILY_ID_PREFIX: &str = "rust-watch-daily-";
/// One whole day in milliseconds: a quote at or past the newest daily bar's open
/// plus a day needs a newer daily close.
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// How long a failed, empty, invalid or still-due daily read waits before the
/// symbol is asked again.
pub(crate) const RETRY_DELAY: Duration = Duration::from_secs(10);

/// The newest daily bar's open and the close before it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DailyClose {
    pub(crate) newest_open_ms: i64,
    pub(crate) previous_close: Option<String>,
}

/// The daily close the watched symbols are measured against.
#[derive(Debug, Default)]
pub(crate) struct WatchDailyCloses {
    quotes: HashMap<String, WatchQuote>,
    closes: HashMap<String, DailyClose>,
    retry_after: HashMap<String, Instant>,
    awaited: Option<(String, HistoryRequest)>,
}

/// What one answer to the awaited daily read did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum WatchDailyAnswer {
    /// The id named no read this state awaits.
    Stale,
    /// A validated page stored this symbol's close.
    Stored { symbol: String },
    /// An empty page left the symbol due again.
    Retry { symbol: String },
    /// A page that did not validate against its request was ignored.
    Invalid { symbol: String },
}

impl WatchDailyCloses {
    /// Forgets every quote, close, retry and awaited read: another session may
    /// be another broker.
    pub(crate) fn clear(&mut self) {
        *self = Self::default();
    }

    /// Drops the quotes and retry times of symbols outside `watched`; the closes
    /// stay for the session so switching lists shows them at once.
    pub(crate) fn watch_list_changed(&mut self, watched: &[String]) {
        self.quotes.retain(|symbol, _| watched.contains(symbol));
        self.retry_after
            .retain(|symbol, _| watched.contains(symbol));
    }

    /// Stores the newest quote of every symbol in `quotes`.
    pub(crate) fn store_quotes(&mut self, quotes: &[WatchQuote]) {
        for quote in quotes {
            self.quotes.insert(quote.symbol.clone(), quote.clone());
        }
    }

    /// The newest quote stored for `symbol`.
    pub(crate) fn quote(&self, symbol: &str) -> Option<&WatchQuote> {
        self.quotes.get(symbol)
    }

    /// The day's change of `quote`, or `None` while its close is missing, stale
    /// or has no previous close.
    pub(crate) fn change_for(&self, quote: &WatchQuote) -> Option<DailyChange> {
        let last_price = quote.last_price()?;
        let tick = quote.tick.as_ref()?;
        let close = self.closes.get(&quote.symbol)?;
        if tick.time_ms >= close.newest_open_ms.saturating_add(DAY_MS) {
            return None;
        }
        let previous_close = close.previous_close.as_deref()?;
        daily_change(last_price, previous_close)
    }

    /// Whether any watched symbol is due to be read, ignoring the one awaited
    /// read.
    pub(crate) fn any_due(&self, watched: &[String], now: Instant) -> bool {
        watched.iter().any(|symbol| self.is_due(symbol, now))
    }

    /// Claims the first due watched symbol under `request_id` and `request_for`,
    /// or `None` while a read is awaited or no symbol is due.
    pub(crate) fn claim_next(
        &mut self,
        watched: &[String],
        now: Instant,
        new_id: impl FnOnce() -> String,
        request_for: impl FnOnce(&str) -> HistoryRequest,
    ) -> Option<(String, HistoryRequest)> {
        if self.awaited.is_some() {
            return None;
        }
        let symbol = watched
            .iter()
            .find(|symbol| self.is_due(symbol, now))?
            .clone();
        let request_id = new_id();
        let request = request_for(&symbol);
        self.awaited = Some((request_id.clone(), request.clone()));
        Some((request_id, request))
    }

    /// Whether this state awaits `request_id`.
    pub(crate) fn awaits(&self, request_id: &str) -> bool {
        self.awaited
            .as_ref()
            .is_some_and(|(awaited_id, _)| awaited_id == request_id)
    }

    /// Hands the awaited read `request_id` back to due: the symbol is asked
    /// again at once.
    pub(crate) fn hand_back(&mut self, request_id: &str) {
        if self.awaits(request_id) {
            self.awaited = None;
        }
    }

    /// Applies one answer page for the awaited read named by the snapshot.
    pub(crate) fn complete_read(
        &mut self,
        snapshot: &HistorySnapshot,
        now: Instant,
    ) -> WatchDailyAnswer {
        let Some((awaited_id, request)) = self.awaited.as_ref() else {
            return WatchDailyAnswer::Stale;
        };
        if awaited_id != &snapshot.request_id {
            return WatchDailyAnswer::Stale;
        }
        let request = request.clone();
        let symbol = request.symbol.clone();
        self.awaited = None;
        if snapshot.validate(&request).is_err() {
            self.schedule_retry(&symbol, now);
            return WatchDailyAnswer::Invalid { symbol };
        }
        let Some(newest) = snapshot.candles.last() else {
            self.schedule_retry(&symbol, now);
            return WatchDailyAnswer::Retry { symbol };
        };
        let newest_open_ms = newest.time_ms;
        let previous_close = snapshot
            .candles
            .len()
            .checked_sub(2)
            .and_then(|index| snapshot.candles.get(index))
            .map(|candle| candle.close.clone());
        self.closes.insert(
            symbol.clone(),
            DailyClose {
                newest_open_ms,
                previous_close,
            },
        );
        if self.is_due_by_price(&symbol) {
            self.schedule_retry(&symbol, now);
        } else {
            self.retry_after.remove(&symbol);
        }
        WatchDailyAnswer::Stored { symbol }
    }

    /// Applies a correlated failure of the awaited read named by `request_id`;
    /// `false` when the id is stale.
    pub(crate) fn fail_read(&mut self, request_id: &str, now: Instant) -> bool {
        let Some((awaited_id, request)) = self.awaited.as_ref() else {
            return false;
        };
        if awaited_id != request_id {
            return false;
        }
        let symbol = request.symbol.clone();
        self.awaited = None;
        self.schedule_retry(&symbol, now);
        true
    }

    /// A symbol is due when its quote has a last price and it holds no close,
    /// or its tick stands at or past the newest daily open plus one day.
    fn is_due(&self, symbol: &str, now: Instant) -> bool {
        self.is_due_by_price(symbol) && self.retry_allows(symbol, now)
    }

    fn is_due_by_price(&self, symbol: &str) -> bool {
        let Some(quote) = self.quotes.get(symbol) else {
            return false;
        };
        if quote.last_price().is_none() {
            return false;
        }
        let Some(close) = self.closes.get(symbol) else {
            return true;
        };
        let Some(tick) = quote.tick.as_ref() else {
            return false;
        };
        tick.time_ms >= close.newest_open_ms.saturating_add(DAY_MS)
    }

    fn retry_allows(&self, symbol: &str, now: Instant) -> bool {
        match self.retry_after.get(symbol) {
            Some(retry_at) => now >= *retry_at,
            None => true,
        }
    }

    fn schedule_retry(&mut self, symbol: &str, now: Instant) {
        self.retry_after
            .insert(symbol.to_owned(), now + RETRY_DELAY);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use trading_core::protocol::WatchTick;

    const SYMBOL: &str = "EURUSD";
    const OTHER_SYMBOL: &str = "GBPUSD";
    const NEWEST_OPEN_MS: i64 = 1_700_000_000_000;
    const BEFORE_MS: i64 = 9_000_000_000_000;
    const REQUEST_ID: &str = "rust-watch-daily-1";

    fn request(symbol: &str) -> HistoryRequest {
        HistoryRequest {
            symbol: symbol.to_owned(),
            timeframe: "D1".to_owned(),
            bars: 2,
            before_ms: Some(BEFORE_MS),
        }
    }

    fn quote(symbol: &str, last: &str, time_ms: i64) -> WatchQuote {
        WatchQuote {
            symbol: symbol.to_owned(),
            tick: Some(WatchTick {
                time_ms,
                bid: last.to_owned(),
                ask: last.to_owned(),
                last: last.to_owned(),
            }),
            chart_mode: None,
            is_open: true,
        }
    }

    fn quote_without_last(symbol: &str) -> WatchQuote {
        WatchQuote {
            symbol: symbol.to_owned(),
            tick: None,
            chart_mode: None,
            is_open: true,
        }
    }

    fn snapshot(request_id: &str, symbol: &str, candles: &[(i64, &str)]) -> HistorySnapshot {
        let candles: Vec<serde_json::Value> = candles
            .iter()
            .map(|(time_ms, close)| {
                serde_json::json!({
                    "time_ms": time_ms,
                    "open": close,
                    "high": close,
                    "low": close,
                    "close": close,
                    "tick_volume": 0,
                    "spread": 0,
                    "real_volume": 0,
                })
            })
            .collect();
        let value = serde_json::json!({
            "request_id": request_id,
            "symbol": symbol,
            "timeframe": "D1",
            "complete": true,
            "candles": candles,
        });
        serde_json::from_value(value).expect("the snapshot decodes")
    }

    fn claim(daily: &mut WatchDailyCloses, watched: &[String], now: Instant) -> Option<String> {
        daily
            .claim_next(watched, now, || REQUEST_ID.to_owned(), request)
            .map(|(request_id, _)| request_id)
    }

    fn claim_symbol(daily: &mut WatchDailyCloses, symbol: &str, now: Instant) -> String {
        let watched = [symbol.to_owned()];
        claim(daily, &watched, now).expect("the symbol is due")
    }

    fn fresh_quote(daily: &mut WatchDailyCloses, symbol: &str) {
        daily.store_quotes(&[quote(symbol, "105.5", NEWEST_OPEN_MS + 1_000)]);
    }

    fn answer_two_candles(
        daily: &mut WatchDailyCloses,
        symbol: &str,
        previous_close: &str,
        now: Instant,
    ) {
        let request_id = claim_symbol(daily, symbol, now);
        let page = snapshot(
            &request_id,
            symbol,
            &[
                (NEWEST_OPEN_MS - DAY_MS, previous_close),
                (NEWEST_OPEN_MS, "110"),
            ],
        );
        daily.complete_read(&page, now);
    }

    fn watched(symbols: &[&str]) -> Vec<String> {
        symbols.iter().map(|symbol| (*symbol).to_owned()).collect()
    }

    #[test]
    fn a_symbol_with_a_last_price_and_no_close_is_due() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();

        assert!(daily.is_due(SYMBOL, now));
        assert!(daily.any_due(&watched(&[SYMBOL]), now));
    }

    #[test]
    fn a_symbol_without_a_quote_or_last_price_is_not_due() {
        let mut daily = WatchDailyCloses::default();
        let now = Instant::now();

        assert!(!daily.is_due(SYMBOL, now));
        assert!(!daily.any_due(&watched(&[SYMBOL]), now));

        daily.store_quotes(&[quote_without_last(SYMBOL)]);
        assert!(!daily.is_due(SYMBOL, now));
        assert!(!daily.any_due(&watched(&[SYMBOL]), now));
    }

    #[test]
    fn a_close_lasts_exactly_twenty_four_hours() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        answer_two_candles(&mut daily, SYMBOL, "100", now);

        // The literals pin the day-long window, so a changed DAY_MS is caught here.
        daily.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + 86_399_999)]);
        assert!(!daily.is_due(SYMBOL, now));

        daily.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + 86_400_000)]);
        assert!(daily.is_due(SYMBOL, now));
    }

    #[test]
    fn a_fresh_close_keeps_the_symbol_not_due_until_a_day_passes() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        answer_two_candles(&mut daily, SYMBOL, "100", now);

        assert!(!daily.is_due(SYMBOL, now));

        daily.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + DAY_MS - 1)]);
        assert!(!daily.is_due(SYMBOL, now));

        daily.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + DAY_MS)]);
        assert!(daily.is_due(SYMBOL, now));
    }

    #[test]
    fn the_next_due_symbol_follows_the_watched_order_and_one_read_is_awaited() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        fresh_quote(&mut daily, OTHER_SYMBOL);
        let now = Instant::now();
        let order = watched(&[OTHER_SYMBOL, SYMBOL]);

        assert_eq!(claim(&mut daily, &order, now), Some(REQUEST_ID.to_owned()));
        assert!(daily.awaits(REQUEST_ID));
        assert_eq!(claim(&mut daily, &order, now), None);
    }

    #[test]
    fn an_answer_stores_the_newest_open_and_the_close_of_the_last_but_one_candle() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        answer_two_candles(&mut daily, SYMBOL, "100", now);

        assert_eq!(
            daily.closes.get(SYMBOL),
            Some(&DailyClose {
                newest_open_ms: NEWEST_OPEN_MS,
                previous_close: Some("100".to_owned()),
            })
        );
    }

    #[test]
    fn a_one_candle_page_stores_no_previous_close() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        let answer = daily.complete_read(
            &snapshot(&request_id, SYMBOL, &[(NEWEST_OPEN_MS, "110")]),
            now,
        );

        assert_eq!(
            answer,
            WatchDailyAnswer::Stored {
                symbol: SYMBOL.to_owned()
            }
        );
        assert_eq!(
            daily.closes.get(SYMBOL),
            Some(&DailyClose {
                newest_open_ms: NEWEST_OPEN_MS,
                previous_close: None,
            })
        );
    }

    #[test]
    fn a_failed_read_waits_ten_seconds_before_the_symbol_is_due_again() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        assert!(daily.fail_read(&request_id, now));

        assert!(!daily.is_due(SYMBOL, now + RETRY_DELAY - Duration::from_millis(1)));
        assert!(daily.is_due(SYMBOL, now + RETRY_DELAY));
    }

    #[test]
    fn an_empty_page_waits_ten_seconds_before_the_symbol_is_due_again() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        let answer = daily.complete_read(&snapshot(&request_id, SYMBOL, &[]), now);

        assert_eq!(
            answer,
            WatchDailyAnswer::Retry {
                symbol: SYMBOL.to_owned()
            }
        );
        assert!(!daily.is_due(SYMBOL, now + RETRY_DELAY - Duration::from_millis(1)));
        assert!(daily.is_due(SYMBOL, now + RETRY_DELAY));
    }

    #[test]
    fn a_page_that_does_not_validate_is_invalid_and_retries_ten_seconds_later() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        let answer = daily.complete_read(
            &snapshot(&request_id, OTHER_SYMBOL, &[(NEWEST_OPEN_MS, "110")]),
            now,
        );

        assert_eq!(
            answer,
            WatchDailyAnswer::Invalid {
                symbol: SYMBOL.to_owned()
            }
        );
        assert!(!daily.is_due(SYMBOL, now + RETRY_DELAY - Duration::from_millis(1)));
        assert!(daily.is_due(SYMBOL, now + RETRY_DELAY));
    }

    #[test]
    fn a_page_leaving_the_symbol_due_retries_ten_seconds_later() {
        let mut daily = WatchDailyCloses::default();
        daily.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + DAY_MS)]);
        let now = Instant::now();
        answer_two_candles(&mut daily, SYMBOL, "100", now);

        assert!(!daily.is_due(SYMBOL, now + RETRY_DELAY - Duration::from_millis(1)));
        assert!(daily.is_due(SYMBOL, now + RETRY_DELAY));
    }

    #[test]
    fn a_stale_answer_or_failure_is_ignored() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        let stale = snapshot("rust-watch-daily-stale", SYMBOL, &[(NEWEST_OPEN_MS, "110")]);
        assert_eq!(daily.complete_read(&stale, now), WatchDailyAnswer::Stale);
        assert!(!daily.fail_read("rust-watch-daily-stale", now));
        assert!(daily.awaits(&request_id));
        assert!(daily.closes.is_empty());
    }

    #[test]
    fn the_change_needs_a_fresh_close_with_a_previous_close() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let fresh_quote_value = quote(SYMBOL, "105.5", NEWEST_OPEN_MS + 1_000);

        assert!(daily.change_for(&fresh_quote_value).is_none());

        answer_two_candles(&mut daily, SYMBOL, "100", now);
        assert_eq!(
            daily
                .change_for(&fresh_quote_value)
                .map(|change| (change.change, change.percent)),
            Some(("5.5".to_owned(), "5.50".to_owned()))
        );

        let stale_quote = quote(SYMBOL, "105.5", NEWEST_OPEN_MS + DAY_MS);
        assert!(daily.change_for(&stale_quote).is_none());

        let zero_close = {
            let mut other = WatchDailyCloses::default();
            other.store_quotes(&[quote(SYMBOL, "105.5", NEWEST_OPEN_MS + 1_000)]);
            answer_two_candles(&mut other, SYMBOL, "0", now);
            other
        };
        assert!(zero_close.change_for(&fresh_quote_value).is_none());
    }

    #[test]
    fn a_one_candle_close_has_no_change() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);
        daily.complete_read(
            &snapshot(&request_id, SYMBOL, &[(NEWEST_OPEN_MS, "110")]),
            now,
        );

        let quote = quote(SYMBOL, "105.5", NEWEST_OPEN_MS + 1_000);
        assert!(daily.change_for(&quote).is_none());
    }

    #[test]
    fn a_new_watch_list_drops_quotes_and_retries_but_keeps_closes() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        fresh_quote(&mut daily, OTHER_SYMBOL);
        let now = Instant::now();
        answer_two_candles(&mut daily, SYMBOL, "100", now);
        answer_two_candles(&mut daily, OTHER_SYMBOL, "100", now);
        let stale_time = NEWEST_OPEN_MS + DAY_MS;
        daily.store_quotes(&[quote(SYMBOL, "105.5", stale_time)]);
        let symbol_id = claim(&mut daily, &watched(&[SYMBOL]), now).expect("the symbol is due");
        daily.fail_read(&symbol_id, now);
        daily.store_quotes(&[quote(OTHER_SYMBOL, "105.5", stale_time)]);
        let other_id =
            claim(&mut daily, &watched(&[OTHER_SYMBOL]), now).expect("the other symbol is due");
        daily.fail_read(&other_id, now);

        daily.watch_list_changed(&watched(&[SYMBOL]));

        assert!(daily.quotes.contains_key(SYMBOL));
        assert!(!daily.quotes.contains_key(OTHER_SYMBOL));
        assert!(daily.closes.contains_key(SYMBOL));
        assert!(daily.closes.contains_key(OTHER_SYMBOL));
        assert!(daily.retry_after.contains_key(SYMBOL));
        assert!(!daily.retry_after.contains_key(OTHER_SYMBOL));
    }

    #[test]
    fn clear_forgets_quotes_closes_retries_and_the_awaited_read() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        daily.clear();

        assert!(daily.quotes.is_empty());
        assert!(daily.closes.is_empty());
        assert!(daily.retry_after.is_empty());
        assert!(!daily.awaits(&request_id));
    }

    #[test]
    fn handing_back_the_awaited_read_makes_its_symbol_due_at_once() {
        let mut daily = WatchDailyCloses::default();
        fresh_quote(&mut daily, SYMBOL);
        let now = Instant::now();
        let request_id = claim_symbol(&mut daily, SYMBOL, now);

        daily.hand_back("rust-watch-daily-other");
        assert!(daily.awaits(&request_id));

        daily.hand_back(&request_id);
        assert!(!daily.awaits(&request_id));
        assert!(daily.is_due(SYMBOL, now));
    }
}
