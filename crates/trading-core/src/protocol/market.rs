use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use super::limits::history_bars;
use super::timeframes::is_supported_timeframe;
use super::{decimal, positive_decimal};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HistoryRequest {
    pub symbol: String,
    pub timeframe: String,
    pub bars: u16,
    /// Additive pagination anchor: when present, the newest `bars` candles
    /// **strictly older** than this epoch-millisecond boundary, so a client can
    /// walk backwards through history without re-reading what it holds. Absent
    /// is the pre-extension behavior (the newest `bars`), and an absent field
    /// does not appear on the wire.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_ms: Option<i64>,
}

impl HistoryRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.is_empty()
            || !is_supported_timeframe(&self.timeframe)
            || !(1..=history_bars()).contains(&self.bars)
            || self.before_ms.is_some_and(|before_ms| before_ms <= 0)
        {
            return Err("invalid history request");
        }
        Ok(())
    }

    /// True for an older-history page rather than a fresh window request. The EA
    /// and the bridge use this to serve the page without disturbing the live
    /// bar feed the window established.
    pub fn is_page(&self) -> bool {
        self.before_ms.is_some()
    }
}

/// A history page with the wait the host grants its reader. `wait_ms` is how
/// long the reader may wait for a series MT5 is still building; 0 answers the
/// correlated error at once, and the try has started the build.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PromptHistoryPage {
    #[serde(flatten)]
    pub page: HistoryRequest,
    pub wait_ms: u32,
}

/// The chart window the EA's live feed (quotes, bar_update, tick_stream)
/// follows. The host sends it once the history connection delivered that
/// window, so the feed starts where the chart's history ends.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChartFeedRequest {
    pub symbol: String,
    pub timeframe: String,
}

impl ChartFeedRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.is_empty() || !is_supported_timeframe(&self.timeframe) {
            return Err("invalid chart feed request");
        }
        Ok(())
    }
}

/// Most live feeds one EA session follows, one per open chart at most.
pub const MAX_CHART_FEEDS: usize = 8;

const INVALID_CHART_FEEDS: &str = "invalid chart feeds request";

/// The full list of feeds the EA follows. The latest list replaces the one
/// before, and a feed in both lists keeps its state. `active_symbol` is the
/// symbol orders are placed on, `null` while the active chart shows none.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChartFeedsRequest {
    /// Every feed the EA follows; charts showing the same symbol and timeframe share one.
    pub feeds: Vec<ChartFeedRequest>,
    #[serde(default)]
    pub active_symbol: Option<String>,
}

impl ChartFeedsRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.feeds.is_empty() || self.feeds.len() > MAX_CHART_FEEDS {
            return Err(INVALID_CHART_FEEDS);
        }
        let mut seen = std::collections::HashSet::new();
        for feed in &self.feeds {
            feed.validate().map_err(|_| INVALID_CHART_FEEDS)?;
            if !seen.insert((feed.symbol.as_str(), feed.timeframe.as_str())) {
                return Err(INVALID_CHART_FEEDS);
            }
        }
        if let Some(active_symbol) = self.active_symbol.as_deref() {
            if !self.feeds.iter().any(|feed| feed.symbol == active_symbol) {
                return Err(INVALID_CHART_FEEDS);
            }
        }
        Ok(())
    }
}

/// Most bytes one watched symbol name may take on the wire; how many names a
/// request or a frame carries is left to the frame size.
const MAX_WATCH_SYMBOL_BYTES: usize = 128;

const INVALID_WATCH_QUOTES_REQUEST: &str = "invalid watch quotes request";
const INVALID_WATCH_QUOTES: &str = "invalid watch quotes";

/// A watched symbol is non-blank and within the wire bound.
fn is_watch_symbol(symbol: &str) -> bool {
    !symbol.trim().is_empty() && symbol.len() <= MAX_WATCH_SYMBOL_BYTES
}

/// Every watched symbol of one request or frame: nameable, and named once.
fn validate_watch_symbols<'a>(
    symbols: impl IntoIterator<Item = &'a str>,
    error: &'static str,
) -> Result<(), &'static str> {
    let mut seen = std::collections::HashSet::new();
    for symbol in symbols {
        if !is_watch_symbol(symbol) || !seen.insert(symbol) {
            return Err(error);
        }
    }
    Ok(())
}

/// The symbols a watchlist shows. The latest list replaces the one before, and
/// an empty list stops the feed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WatchQuotesRequest {
    pub symbols: Vec<String>,
}

impl WatchQuotesRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        validate_watch_symbols(
            self.symbols.iter().map(String::as_str),
            INVALID_WATCH_QUOTES_REQUEST,
        )
    }
}

/// One frame of the watchlist's quote feed. `quotes` holds only the symbols
/// whose price or market state changed; `unavailable` names the symbols the
/// terminal does not have.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WatchQuotes {
    pub quotes: Vec<WatchQuote>,
    #[serde(default)]
    pub unavailable: Vec<String>,
}

impl WatchQuotes {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.quotes.is_empty() && self.unavailable.is_empty() {
            return Err(INVALID_WATCH_QUOTES);
        }
        validate_watch_symbols(
            self.quotes
                .iter()
                .map(|quote| quote.symbol.as_str())
                .chain(self.unavailable.iter().map(String::as_str)),
            INVALID_WATCH_QUOTES,
        )?;
        for quote in &self.quotes {
            quote.validate()?;
        }
        Ok(())
    }
}

/// One watched symbol's price and market state. `tick` is `null` while MT5 has
/// no price for the symbol.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WatchQuote {
    pub symbol: String,
    pub tick: Option<WatchTick>,
    /// Raw `SYMBOL_CHART_MODE`; `None` from an EA that reports none, which reads
    /// as the bid.
    #[serde(default)]
    pub chart_mode: Option<u32>,
    pub is_open: bool,
}

/// A wire price holds a price only once MT5 has delivered one: MT5 reports a
/// bid or a last it has not delivered as zero, so a zero — and malformed text —
/// means the symbol has no price rather than a price of nothing.
fn is_delivered_price(price: &str) -> bool {
    decimal(price, INVALID_WATCH_QUOTES).is_ok_and(|value| !value.is_zero())
}

impl WatchQuote {
    /// The price the symbol's chart is built from: the last price when its
    /// chart mode names it, the bid otherwise. `None` while MT5 has no price,
    /// which includes a price MT5 reports as zero because it has not delivered
    /// one yet; a zero last leaves the bid of a bid-mode chart in place.
    pub fn last_price(&self) -> Option<&str> {
        let tick = self.tick.as_ref()?;
        let price = match price_basis_of(self.chart_mode) {
            PriceBasis::Last => tick.last.as_str(),
            PriceBasis::Bid => tick.bid.as_str(),
        };
        is_delivered_price(price).then_some(price)
    }

    fn validate(&self) -> Result<(), &'static str> {
        if self
            .chart_mode
            .is_some_and(|chart_mode| !is_known_chart_mode(chart_mode))
        {
            return Err(INVALID_WATCH_QUOTES);
        }
        if let Some(tick) = self.tick.as_ref() {
            tick.validate()?;
        }
        Ok(())
    }
}

/// The price MT5 last quoted for a watched symbol.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WatchTick {
    pub time_ms: i64,
    pub bid: String,
    pub ask: String,
    pub last: String,
}

impl WatchTick {
    fn validate(&self) -> Result<(), &'static str> {
        if self.time_ms <= 0 {
            return Err(INVALID_WATCH_QUOTES);
        }
        for price in [&self.bid, &self.ask, &self.last] {
            decimal(price, INVALID_WATCH_QUOTES)?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MarketCandle {
    pub time_ms: i64,
    pub open: String,
    pub high: String,
    pub low: String,
    pub close: String,
    pub tick_volume: u64,
    pub spread: u32,
    pub real_volume: u64,
}

impl MarketCandle {
    pub fn validate(&self) -> Result<(), &'static str> {
        for value in [&self.open, &self.high, &self.low, &self.close] {
            decimal(value, "invalid decimal price")?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HistorySnapshot {
    pub request_id: String,
    pub symbol: String,
    pub timeframe: String,
    pub complete: bool,
    pub candles: Vec<MarketCandle>,
    /// Echo of [`HistoryRequest::before_ms`] for a paginated response. A peer
    /// that predates the extension omits it; routing is by `request_id`, so the
    /// echo is a consistency check rather than the way a page is identified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_ms: Option<i64>,
}

impl HistorySnapshot {
    pub fn validate(&self, request: &HistoryRequest) -> Result<(), &'static str> {
        request.validate()?;
        if self.request_id.is_empty()
            || self.symbol != request.symbol
            || self.timeframe != request.timeframe
        {
            return Err("history request mismatch");
        }
        // A page response may omit the echo (peer predating the extension), but a
        // window response must not claim to be a page, and a page that echoes a
        // different anchor is not the page that was asked for.
        let echo_conflict = match (request.before_ms, self.before_ms) {
            (None, Some(_)) => true,
            (Some(requested), Some(echoed)) => requested != echoed,
            _ => false,
        };
        if self.before_ms.is_some_and(|before_ms| before_ms <= 0) || echo_conflict {
            return Err("history request mismatch");
        }
        if self.candles.len() > 1000 {
            return Err("too many candles");
        }
        if self
            .candles
            .windows(2)
            .any(|pair| pair[0].time_ms >= pair[1].time_ms)
        {
            return Err("candles are not ordered");
        }
        for candle in &self.candles {
            candle.validate()?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BarUpdate {
    pub symbol: String,
    pub timeframe: String,
    pub candle: MarketCandle,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SymbolSearchRequest {
    pub query: String,
    pub limit: u8,
}

impl SymbolSearchRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        let length = self.query.trim().chars().count();
        if !(1..=64).contains(&length) || !(1..=50).contains(&self.limit) {
            return Err("invalid symbol search request");
        }
        Ok(())
    }
}

/// One quote session row MT5 lists for a symbol (`SymbolInfoSessionQuote`): on
/// `day` (0 = Sunday … 6 = Saturday) quotes run from `from_s` to `to_s`
/// seconds after that server day's midnight; a `to_s` at or before `from_s`
/// runs past midnight.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct QuoteSession {
    pub day: u8,
    pub from_s: u32,
    pub to_s: u32,
}

/// The seconds of a day a quote session row counts its hours from.
const SECONDS_PER_DAY: u32 = 86_400;

/// MT5's `ENUM_DAY_OF_WEEK` ends at Saturday: 0 is Sunday.
const LAST_WEEKDAY: u8 = 6;

/// A quote session row may run past midnight into the next day, but no further.
const QUOTE_SESSION_END_LIMIT_S: u32 = 2 * SECONDS_PER_DAY;

impl QuoteSession {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.day > LAST_WEEKDAY
            || self.from_s >= SECONDS_PER_DAY
            || self.to_s > QUOTE_SESSION_END_LIMIT_S
        {
            return Err("invalid quote session");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BrokerSymbol {
    pub symbol: String,
    pub description: String,
    pub digits: u32,
    pub tick_size: String,
    pub point_size: String,
    pub contract_size: String,
    #[serde(default)]
    pub tick_value_profit: Option<String>,
    #[serde(default)]
    pub tick_value_loss: Option<String>,
    #[serde(default)]
    pub tick_value_currency: Option<String>,
    /// The currency the symbol's profit is computed in (`SYMBOL_CURRENCY_PROFIT`);
    /// `None` from EAs older than 1.015.
    #[serde(default)]
    pub currency_profit: Option<String>,
    /// The venue a symbol trades on (`SYMBOL_EXCHANGE`); `None` from EAs older than
    /// 1.016 and for a symbol MT5 reports no venue for, which the EA sends as `null`.
    #[serde(default)]
    pub exchange: Option<String>,
    /// The symbol's ISIN (`SYMBOL_ISIN`); `None` from EAs older than 1.016 and for a
    /// symbol MT5 reports no ISIN for.
    #[serde(default)]
    pub isin: Option<String>,
    /// The symbol's base currency (`SYMBOL_CURRENCY_BASE`); `None` from EAs older
    /// than 1.016.
    #[serde(default)]
    pub currency_base: Option<String>,
    /// Raw `SYMBOL_TRADE_CALC_MODE`, telling a forex symbol from a CFD or a future;
    /// `None` from EAs older than 1.016.
    #[serde(default)]
    pub calc_mode: Option<u32>,
    /// Raw `SYMBOL_SECTOR`; `None` from EAs older than 1.016.
    #[serde(default)]
    pub sector: Option<u32>,
    /// Raw `SYMBOL_CHART_MODE`: 0 builds the symbol's bars from the bid, 1 from
    /// the last price; `None` from EAs older than 1.020.
    #[serde(default)]
    pub chart_mode: Option<u32>,
    /// MT5's `SymbolInfoSessionQuote` rows: the symbol's weekly quote hours, the
    /// rows of every weekday in MT5's order; `None` from EAs older than 1.025,
    /// and an empty list means MT5 lists no quote hours.
    #[serde(default)]
    pub quote_sessions: Option<Vec<QuoteSession>>,
    pub volume_min: String,
    pub volume_max: String,
    pub volume_step: String,
    pub trade_mode: u32,
    pub stops_level: u32,
    pub freeze_level: u32,
    pub filling_mode: u32,
    pub order_mode: u32,
    pub expiration_mode: u32,
    pub trade_execution: u32,
}

/// True for an optional text field a peer sent but left blank: blank is not a
/// value, and absence already means unknown.
fn is_blank_text(value: Option<&str>) -> bool {
    value.is_some_and(|value| value.trim().is_empty())
}

impl BrokerSymbol {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.trim().is_empty() {
            return Err("empty symbol");
        }
        if is_blank_text(self.tick_value_currency.as_deref()) {
            return Err("empty tick value currency");
        }
        if is_blank_text(self.currency_profit.as_deref()) {
            return Err("empty profit currency");
        }
        if is_blank_text(self.exchange.as_deref()) {
            return Err("empty exchange");
        }
        if is_blank_text(self.isin.as_deref()) {
            return Err("empty isin");
        }
        if is_blank_text(self.currency_base.as_deref()) {
            return Err("empty base currency");
        }
        if self
            .chart_mode
            .is_some_and(|chart_mode| !is_known_chart_mode(chart_mode))
        {
            return Err("invalid chart mode");
        }
        for session in self.quote_sessions.iter().flatten() {
            session.validate()?;
        }
        match (&self.tick_value_profit, &self.tick_value_loss) {
            (None, None) => {}
            (Some(profit), Some(loss)) if self.tick_value_currency.is_some() => {
                for value in [profit, loss] {
                    let amount = decimal(value, "invalid tick value")?;
                    if amount < Decimal::ZERO {
                        return Err("invalid tick value");
                    }
                }
            }
            _ => return Err("incomplete tick value metadata"),
        }
        let tick_size = decimal(&self.tick_size, "invalid symbol decimal")?;
        let point_size = decimal(&self.point_size, "invalid symbol decimal")?;
        let contract_size = decimal(&self.contract_size, "invalid symbol decimal")?;
        let volume_min = decimal(&self.volume_min, "invalid symbol decimal")?;
        let volume_max = decimal(&self.volume_max, "invalid symbol decimal")?;
        let volume_step = decimal(&self.volume_step, "invalid symbol decimal")?;
        if tick_size <= Decimal::ZERO
            || point_size <= Decimal::ZERO
            || contract_size <= Decimal::ZERO
            || volume_step <= Decimal::ZERO
            || volume_min < Decimal::ZERO
            || volume_max < Decimal::ZERO
            || volume_min > volume_max
        {
            return Err("invalid symbol trading parameters");
        }
        Ok(())
    }

    /// The price MT5 builds this symbol's bars from, so the host can build tick,
    /// seconds and range bars and footprint trades from the same side.
    pub fn price_basis(&self) -> PriceBasis {
        price_basis_of(self.chart_mode)
    }
}

/// Raw values of MT5's `ENUM_SYMBOL_CHART_MODE`.
const CHART_MODE_BID: u32 = 0;
const CHART_MODE_LAST: u32 = 1;

fn is_known_chart_mode(chart_mode: u32) -> bool {
    chart_mode == CHART_MODE_BID || chart_mode == CHART_MODE_LAST
}

/// The price MT5 builds a symbol's bars from, read from its raw chart mode: the
/// last price only for MT5's last-price mode, and the bid — MT5's default — for
/// every other value, including the mode an EA older than 1.020 omits.
fn price_basis_of(chart_mode: Option<u32>) -> PriceBasis {
    match chart_mode {
        Some(CHART_MODE_LAST) => PriceBasis::Last,
        _ => PriceBasis::Bid,
    }
}

/// The price MT5 builds a symbol's bars from. It differs per broker and per
/// symbol — a US index CFD is built from the last price on one venue and from
/// the bid on another — so it is read per symbol, never assumed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PriceBasis {
    /// The bid: MT5's default chart mode, and the basis of every symbol an EA
    /// older than 1.020 reports none for.
    #[default]
    Bid,
    Last,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SymbolSearchResult {
    pub request_id: String,
    pub query: String,
    pub symbols: Vec<BrokerSymbol>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct QuoteUpdate {
    pub symbol: String,
    pub time_ms: i64,
    pub bid: String,
    pub ask: String,
    pub last: String,
    pub volume: u64,
    pub volume_real: String,
    pub flags: u32,
}

impl QuoteUpdate {
    pub fn validate(&self, expected_symbol: &str) -> Result<(), &'static str> {
        if self.symbol != expected_symbol || self.time_ms < 0 {
            return Err("invalid quote identity");
        }
        let bid = decimal(&self.bid, "invalid quote decimal")?;
        let ask = decimal(&self.ask, "invalid quote decimal")?;
        let last = decimal(&self.last, "invalid quote decimal")?;
        let volume_real = decimal(&self.volume_real, "invalid quote decimal")?;
        if bid <= Decimal::ZERO
            || ask <= Decimal::ZERO
            || last < Decimal::ZERO
            || volume_real < Decimal::ZERO
        {
            return Err("invalid quote values");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SymbolInfoRequest {
    pub symbol: String,
}

impl SymbolInfoRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.trim().is_empty() {
            return Err("empty symbol info request");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SymbolInfoResult {
    pub request_id: String,
    pub symbol_info: BrokerSymbol,
}

impl SymbolInfoResult {
    pub fn validate(
        &self,
        expected_request_id: &str,
        request: &SymbolInfoRequest,
    ) -> Result<(), &'static str> {
        request.validate()?;
        if self.request_id.is_empty()
            || self.request_id != expected_request_id
            || self.symbol_info.symbol != request.symbol
        {
            return Err("symbol info result mismatch");
        }
        self.symbol_info.validate()
    }
}

impl SymbolSearchResult {
    pub fn validate(&self, request: &SymbolSearchRequest) -> Result<(), &'static str> {
        request.validate()?;
        if self.request_id.is_empty()
            || self.query != request.query
            || self.symbols.len() > request.limit as usize
        {
            return Err("symbol search response mismatch");
        }
        let mut names = std::collections::HashSet::new();
        for symbol in &self.symbols {
            symbol.validate()?;
            if !names.insert(&symbol.symbol) {
                return Err("duplicate symbol");
            }
        }
        Ok(())
    }
}

impl BarUpdate {
    pub fn validate(&self, symbol: &str, timeframe: &str) -> Result<(), &'static str> {
        if self.symbol != symbol
            || self.timeframe != timeframe
            || !is_supported_timeframe(&self.timeframe)
        {
            return Err("bar update mismatch");
        }
        self.candle.validate()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TickHistoryRequest {
    pub symbol: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub max_ticks: u32,
}

impl TickHistoryRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.is_empty()
            || self.from_ms < 0
            || self.from_ms >= self.to_ms
            || !(1..=super::max_ticks_per_page()).contains(&self.max_ticks)
        {
            return Err("invalid tick history request");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MarketTick {
    pub time_ms: i64,
    pub bid: String,
    pub ask: String,
    pub last: String,
    pub volume: u64,
    pub volume_real: String,
    pub flags: u32,
}

impl MarketTick {
    pub fn validate(&self) -> Result<(), &'static str> {
        for value in [&self.bid, &self.ask, &self.last, &self.volume_real] {
            decimal(value, "invalid tick decimal")?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TickHistorySnapshot {
    pub request_id: String,
    pub symbol: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub tick_size: String,
    pub complete: bool,
    /// MT5 read the page without reporting an error; false for an older reader and for
    /// ticks MT5 returned while still synchronizing, so a complete page may miss ticks.
    #[serde(default)]
    pub synchronized: bool,
    /// Oldest chronological prefix of the requested range, never a sample.
    /// A truncated page may end inside a group of equal timestamps.
    pub ticks: Vec<MarketTick>,
}

impl TickHistorySnapshot {
    /// A wire page: every rule, including the per-page tick bound.
    pub fn validate(&self, request: &TickHistoryRequest) -> Result<(), &'static str> {
        self.check(request, true)
    }

    /// The same rules without the per-page tick bound, for an aggregate of
    /// pages that legitimately holds more ticks than one page may.
    pub fn validate_unbounded(&self, request: &TickHistoryRequest) -> Result<(), &'static str> {
        self.check(request, false)
    }

    fn check(&self, request: &TickHistoryRequest, bound_count: bool) -> Result<(), &'static str> {
        request.validate()?;
        let page_overflow =
            u32::try_from(self.ticks.len()).map_or(true, |count| count > request.max_ticks);
        if self.request_id.is_empty()
            || self.symbol != request.symbol
            || self.from_ms != request.from_ms
            || self.to_ms != request.to_ms
            || (bound_count && page_overflow)
        {
            return Err("tick history request mismatch");
        }
        positive_decimal(&self.tick_size, TICK_SIZE_INVALID)?;
        if self
            .ticks
            .windows(2)
            .any(|pair| pair[0].time_ms > pair[1].time_ms)
        {
            return Err("ticks are not ordered");
        }
        for tick in &self.ticks {
            if tick.time_ms < request.from_ms || tick.time_ms >= request.to_ms {
                return Err("tick is outside requested range");
            }
            tick.validate()?;
        }
        Ok(())
    }
}

/// Ticks the EA pushes for the chart symbol as it reads them, so a live tick
/// read need not ask MT5's single tick-request slot. The EA certifies that
/// `ticks` are all the ticks of `symbol` in the half-open `[from_ms, to_ms)`,
/// ordered oldest first; consecutive frames chain, a frame's `from_ms` being
/// the previous frame's `to_ms`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TickStream {
    pub symbol: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub tick_size: String,
    pub ticks: Vec<MarketTick>,
}

impl TickStream {
    /// The rules of one streamed frame; a frame with no tick is valid, because
    /// it certifies that its span holds none.
    pub fn validate(&self, max_ticks: u32) -> Result<(), &'static str> {
        if self.symbol.is_empty() || self.from_ms < 0 || self.from_ms >= self.to_ms {
            return Err("invalid tick stream range");
        }
        if u32::try_from(self.ticks.len()).map_or(true, |count| count > max_ticks) {
            return Err("tick stream page overflow");
        }
        positive_decimal(&self.tick_size, TICK_SIZE_INVALID)?;
        if self
            .ticks
            .windows(2)
            .any(|pair| pair[0].time_ms > pair[1].time_ms)
        {
            return Err("ticks are not ordered");
        }
        for tick in &self.ticks {
            if tick.time_ms < self.from_ms || tick.time_ms >= self.to_ms {
                return Err("tick is outside streamed range");
            }
            tick.validate()?;
        }
        Ok(())
    }
}

/// Optional exact price-count request; older peers keep the raw tick path.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TickPriceHistoryRequest {
    #[serde(flatten)]
    pub history: TickHistoryRequest,
    pub price_counts: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TickPriceCount {
    pub price: String,
    pub total: u32,
    pub bid: u32,
    pub ask: u32,
    /// Includes unflagged/rejected bid quotes for the legacy grid fallback.
    pub bid_seen: bool,
}

const TICK_SIZE_INVALID: &str = "invalid tick size";
const PRICE_PAGE_INVALID: &str = "invalid tick price page bounds";
const FOOTPRINT_REQUEST_INVALID: &str = "invalid tick footprint request";
const FOOTPRINT_PAGE_INVALID: &str = "invalid tick footprint page bounds";
const FOOTPRINT_LEVEL_INVALID: &str = "invalid footprint level";
const FOOTPRINT_TOTAL_INVALID: &str = "invalid footprint totals";
const FOOTPRINT_CARRY_INVALID: &str = "invalid footprint carry";

/// Page header a summarised tick answer echoes from its request.
struct TickPageHeader<'a> {
    request_id: &'a str,
    symbol: &'a str,
    from_ms: i64,
    to_ms: i64,
    complete: bool,
    through_ms: i64,
    loaded_ticks: u32,
}

/// Identity and exclusive-boundary rules shared by the summarised tick pages;
/// the request must already be validated. A complete page ends at `to_ms`; an
/// incomplete one excludes its final millisecond so the next request re-reads
/// it, and a page with no certified progress reports the range start with no
/// loaded tick, which tells the caller to split the range.
fn validate_tick_page_header(
    request: &TickHistoryRequest,
    page: &TickPageHeader<'_>,
    error: &'static str,
) -> Result<(), &'static str> {
    if page.request_id.is_empty()
        || page.symbol != request.symbol.as_str()
        || page.from_ms != request.from_ms
        || page.to_ms != request.to_ms
        || page.loaded_ticks > request.max_ticks
        || page.through_ms < page.from_ms
        || page.through_ms > page.to_ms
        || (page.complete && page.through_ms != page.to_ms)
        || (!page.complete && page.through_ms == page.to_ms)
        || (!page.complete && page.through_ms == page.from_ms && page.loaded_ticks != 0)
    {
        return Err(error);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TickPriceHistorySnapshot {
    pub request_id: String,
    pub symbol: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub tick_size: String,
    pub complete: bool,
    /// Accepted exclusive boundary; an incomplete page re-reads this millisecond.
    pub through_ms: i64,
    pub loaded_ticks: u32,
    pub rejected_ticks: u32,
    pub min_quote: Option<String>,
    pub max_quote: Option<String>,
    pub prices: Vec<TickPriceCount>,
}

impl TickPriceHistorySnapshot {
    pub fn validate(&self, request: &TickHistoryRequest) -> Result<(), &'static str> {
        request.validate()?;
        validate_tick_page_header(
            request,
            &TickPageHeader {
                request_id: &self.request_id,
                symbol: &self.symbol,
                from_ms: self.from_ms,
                to_ms: self.to_ms,
                complete: self.complete,
                through_ms: self.through_ms,
                loaded_ticks: self.loaded_ticks,
            },
            PRICE_PAGE_INVALID,
        )?;
        if self.rejected_ticks > self.loaded_ticks
            || self.prices.len() > self.loaded_ticks as usize * 2
        {
            return Err(PRICE_PAGE_INVALID);
        }
        positive_decimal(&self.tick_size, TICK_SIZE_INVALID)?;
        let quotes = match (&self.min_quote, &self.max_quote) {
            (None, None) if self.loaded_ticks == 0 => None,
            (Some(low), Some(high)) if self.loaded_ticks > 0 => {
                let low = decimal(low, "invalid quote range")?;
                let high = decimal(high, "invalid quote range")?;
                if low > high {
                    return Err("invalid quote range");
                }
                Some((low, high))
            }
            _ => return Err("invalid quote range"),
        };
        let mut seen = std::collections::HashSet::new();
        let mut total = 0u64;
        let mut ask = 0u64;
        for item in &self.prices {
            let price = decimal(&item.price, "invalid profile price")?;
            if !seen.insert(price)
                || !quotes.is_some_and(|(low, high)| low <= price && price <= high)
                || item.bid > item.total
                || (!item.bid_seen && item.total > 0)
                || (price <= Decimal::ZERO && (item.total > 0 || item.ask > 0))
                || (!item.bid_seen && item.ask == 0)
            {
                return Err("invalid profile price counts");
            }
            total += u64::from(item.total);
            ask += u64::from(item.ask);
        }
        if total > u64::from(self.loaded_ticks - self.rejected_ticks) || ask > total {
            return Err("invalid profile count totals");
        }
        Ok(())
    }
}

/// Side of a footprint level: the aggressor the tick rule gave the trade.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FootprintSide {
    Buy,
    Sell,
}

/// Tick-rule state of a footprint page: price and side of the last counted
/// trade, so a page continuing a range classifies like one whole read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FootprintCarry {
    pub price: String,
    pub side: FootprintSide,
}

/// Optional footprint-count request; older peers keep the raw tick path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TickFootprintHistoryRequest {
    #[serde(flatten)]
    pub history: TickHistoryRequest,
    pub footprint_counts: bool,
    /// True weights each counted trade by its real volume, false counts one per
    /// traded tick.
    pub real_volume: bool,
    /// The price the symbol's bars are built from, which decides the records
    /// that count and the price they trade at; absent reads as the bid.
    #[serde(default)]
    pub price_basis: PriceBasis,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub carry: Option<FootprintCarry>,
    /// Strictly ascending opens of the bars inside the range after its first
    /// one. Trades before the first open belong to the bar the range starts in,
    /// and every named open starts a fresh tick rule.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bar_opens: Vec<i64>,
    /// Open of the bar the range starts in when that bar opened before
    /// `from_ms`; required with `bar_opens`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_open_ms: Option<i64>,
}

impl TickFootprintHistoryRequest {
    pub fn validate(&self) -> Result<(), &'static str> {
        self.history
            .validate()
            .map_err(|_| FOOTPRINT_REQUEST_INVALID)?;
        if !self.footprint_counts {
            return Err(FOOTPRINT_REQUEST_INVALID);
        }
        if let Some(carry) = self.carry.as_ref() {
            positive_decimal(&carry.price, FOOTPRINT_CARRY_INVALID)?;
        }
        self.validate_bar_opens()
    }

    /// A multi-bar request names the bars after the range's first one: the open
    /// it starts in, then strictly ascending opens inside the range.
    fn validate_bar_opens(&self) -> Result<(), &'static str> {
        if self
            .first_open_ms
            .is_some_and(|open_ms| open_ms > self.history.from_ms)
        {
            return Err(FOOTPRINT_REQUEST_INVALID);
        }
        if self.bar_opens.is_empty() {
            return Ok(());
        }
        if self.first_open_ms.is_none()
            || self
                .bar_opens
                .iter()
                .any(|open_ms| *open_ms <= self.history.from_ms || *open_ms >= self.history.to_ms)
            || self.bar_opens.windows(2).any(|pair| pair[0] >= pair[1])
        {
            return Err(FOOTPRINT_REQUEST_INVALID);
        }
        Ok(())
    }
}

/// Volume traded at one price, kept as the wire's text so no precision is lost.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FootprintLevel {
    /// Traded price exactly as counted; a feed that quotes no bid trades at its
    /// last price, whose digits can be finer than the symbol's, so levels are
    /// keyed by the text's value.
    pub price: String,
    pub buy: String,
    pub sell: String,
}

/// One bar's totals inside a multi-bar footprint page: the open the page
/// counted the bar into and the trades it counted there.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FootprintBarCounts {
    pub open_ms: i64,
    pub trade_ticks: u32,
    pub levels: Vec<FootprintLevel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TickFootprintHistorySnapshot {
    pub request_id: String,
    pub symbol: String,
    pub from_ms: i64,
    pub to_ms: i64,
    pub tick_size: String,
    pub complete: bool,
    /// Accepted exclusive boundary; an incomplete page re-reads this millisecond.
    pub through_ms: i64,
    pub loaded_ticks: u32,
    pub trade_ticks: u32,
    /// Tick-rule state after this page: price and side of the last counted
    /// trade, to be passed back by the following request.
    pub carry: Option<FootprintCarry>,
    pub levels: Vec<FootprintLevel>,
    /// Per-bar totals when the request named `bar_opens`; empty otherwise.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bars: Vec<FootprintBarCounts>,
}

/// A level's numbers, parsed once; the strings stay on the wire untouched.
struct LevelValues {
    price: Decimal,
    buy: Decimal,
    sell: Decimal,
}

/// A level exists only where a trade landed: non-negative sides that sum above
/// zero. An unweighted page counts whole trades, so both sides are whole too.
fn level_values(level: &FootprintLevel, real_volume: bool) -> Result<LevelValues, &'static str> {
    let price = positive_decimal(&level.price, FOOTPRINT_LEVEL_INVALID)?;
    let buy = decimal(&level.buy, FOOTPRINT_LEVEL_INVALID)?;
    let sell = decimal(&level.sell, FOOTPRINT_LEVEL_INVALID)?;
    if buy < Decimal::ZERO
        || sell < Decimal::ZERO
        || buy + sell <= Decimal::ZERO
        || (!real_volume && (buy.fract() != Decimal::ZERO || sell.fract() != Decimal::ZERO))
    {
        return Err(FOOTPRINT_LEVEL_INVALID);
    }
    Ok(LevelValues { price, buy, sell })
}

/// A page's levels, or one bar's: a trade names one level at most, prices are
/// unique, and an unweighted count's level sums are its trade count.
fn validate_footprint_levels(
    levels: &[FootprintLevel],
    trade_ticks: u32,
    real_volume: bool,
) -> Result<(), &'static str> {
    if u32::try_from(levels.len()).map_or(true, |count| count > trade_ticks) {
        return Err(FOOTPRINT_PAGE_INVALID);
    }
    let mut seen = std::collections::HashSet::new();
    let mut counted = Decimal::ZERO;
    for level in levels {
        let values = level_values(level, real_volume)?;
        if !seen.insert(values.price) {
            return Err(FOOTPRINT_LEVEL_INVALID);
        }
        counted += values.buy + values.sell;
    }
    // One trade weighs one, so an unweighted count's level sums are its count.
    if !real_volume && counted != Decimal::from(trade_ticks) {
        return Err(FOOTPRINT_TOTAL_INVALID);
    }
    Ok(())
}

impl TickFootprintHistorySnapshot {
    pub fn validate(&self, request: &TickFootprintHistoryRequest) -> Result<(), &'static str> {
        request.validate()?;
        validate_tick_page_header(
            &request.history,
            &TickPageHeader {
                request_id: &self.request_id,
                symbol: &self.symbol,
                from_ms: self.from_ms,
                to_ms: self.to_ms,
                complete: self.complete,
                through_ms: self.through_ms,
                loaded_ticks: self.loaded_ticks,
            },
            FOOTPRINT_PAGE_INVALID,
        )?;
        if self.trade_ticks > self.loaded_ticks {
            return Err(FOOTPRINT_PAGE_INVALID);
        }
        positive_decimal(&self.tick_size, TICK_SIZE_INVALID)?;
        if let Some(carry) = self.carry.as_ref() {
            positive_decimal(&carry.price, FOOTPRINT_CARRY_INVALID)?;
        }
        // A page that counted no trade is a pure continuation: no level, and the
        // carry it returns is the one it was given.
        if self.trade_ticks == 0 && (!self.levels.is_empty() || self.carry != request.carry) {
            return Err(FOOTPRINT_PAGE_INVALID);
        }
        if request.bar_opens.is_empty() {
            if !self.bars.is_empty() {
                return Err(FOOTPRINT_PAGE_INVALID);
            }
            return validate_footprint_levels(&self.levels, self.trade_ticks, request.real_volume);
        }
        self.validate_bars(request)
    }

    /// A multi-bar page keeps its levels inside the bars: the page's trade count
    /// is the bars' sum, the bars ascend through the request's opens, and each
    /// bar obeys the level rules on its own.
    fn validate_bars(&self, request: &TickFootprintHistoryRequest) -> Result<(), &'static str> {
        if !self.levels.is_empty() {
            return Err(FOOTPRINT_PAGE_INVALID);
        }
        let first_open = request.first_open_ms.ok_or(FOOTPRINT_REQUEST_INVALID)?;
        if self
            .bars
            .windows(2)
            .any(|pair| pair[0].open_ms >= pair[1].open_ms)
        {
            return Err(FOOTPRINT_PAGE_INVALID);
        }
        let mut total = 0u64;
        for bar in &self.bars {
            if bar.open_ms != first_open && !request.bar_opens.contains(&bar.open_ms) {
                return Err(FOOTPRINT_PAGE_INVALID);
            }
            validate_footprint_levels(&bar.levels, bar.trade_ticks, request.real_volume)?;
            total += u64::from(bar.trade_ticks);
        }
        let Ok(total) = u32::try_from(total) else {
            return Err(FOOTPRINT_TOTAL_INVALID);
        };
        if total != self.trade_ticks {
            return Err(FOOTPRINT_TOTAL_INVALID);
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "market_tests.rs"]
mod market_tests;
