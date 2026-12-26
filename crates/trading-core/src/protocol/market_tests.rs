use super::*;
use crate::protocol::test_cases::{assert_each_change_is_accepted, assert_each_change_is_rejected};
use crate::protocol::tests::{broker_symbol_payload, streamed_tick};

fn history_request() -> HistoryRequest {
    HistoryRequest {
        symbol: "NAS100".to_owned(),
        timeframe: "M1".to_owned(),
        bars: 2,
        before_ms: None,
    }
}

fn market_candle(time_ms: i64) -> MarketCandle {
    MarketCandle {
        time_ms,
        open: "1".to_owned(),
        high: "1".to_owned(),
        low: "1".to_owned(),
        close: "1".to_owned(),
        tick_volume: 0,
        spread: 0,
        real_volume: 0,
    }
}

fn history_candles(count: u32) -> Vec<MarketCandle> {
    (0..count)
        .map(|time_ms| market_candle(i64::from(time_ms)))
        .collect()
}

fn history_snapshot() -> HistorySnapshot {
    HistorySnapshot {
        request_id: "req".to_owned(),
        symbol: "NAS100".to_owned(),
        timeframe: "M1".to_owned(),
        complete: true,
        candles: Vec::new(),
        before_ms: None,
    }
}

fn broker_symbol() -> BrokerSymbol {
    serde_json::from_value(broker_symbol_payload()).unwrap()
}

fn broker_symbol_named(symbol: &str) -> BrokerSymbol {
    BrokerSymbol {
        symbol: symbol.to_owned(),
        ..broker_symbol()
    }
}

fn broker_symbols(names: &[&str]) -> Vec<BrokerSymbol> {
    names.iter().map(|name| broker_symbol_named(name)).collect()
}

fn quote_update() -> QuoteUpdate {
    QuoteUpdate {
        symbol: "NAS100".to_owned(),
        time_ms: 10,
        bid: "1.0".to_owned(),
        ask: "1.1".to_owned(),
        last: "1.05".to_owned(),
        volume: 1,
        volume_real: "2".to_owned(),
        flags: 0,
    }
}

fn symbol_search_request() -> SymbolSearchRequest {
    SymbolSearchRequest {
        query: "nas".to_owned(),
        limit: 2,
    }
}

fn symbol_search_result() -> SymbolSearchResult {
    SymbolSearchResult {
        request_id: "req".to_owned(),
        query: "nas".to_owned(),
        symbols: vec![broker_symbol()],
    }
}

fn bar_update() -> BarUpdate {
    BarUpdate {
        symbol: "NAS100".to_owned(),
        timeframe: "M1".to_owned(),
        candle: market_candle(1),
    }
}

fn tick_history_request() -> TickHistoryRequest {
    TickHistoryRequest {
        symbol: "NAS100".to_owned(),
        from_ms: 100,
        to_ms: 200,
        max_ticks: 2,
    }
}

fn tick_history_snapshot() -> TickHistorySnapshot {
    TickHistorySnapshot {
        request_id: "req".to_owned(),
        symbol: "NAS100".to_owned(),
        from_ms: 100,
        to_ms: 200,
        tick_size: "0.1".to_owned(),
        complete: true,
        synchronized: false,
        ticks: vec![streamed_tick(100), streamed_tick(150)],
    }
}

fn tick_stream() -> TickStream {
    TickStream {
        symbol: "NAS100".to_owned(),
        from_ms: 100,
        to_ms: 200,
        tick_size: "0.1".to_owned(),
        ticks: Vec::new(),
    }
}

fn price_history_request() -> TickHistoryRequest {
    TickHistoryRequest {
        symbol: "NAS".to_owned(),
        from_ms: 10,
        to_ms: 20,
        max_ticks: 100,
    }
}

fn price_count(price: &str, total: u32, bid: u32, ask: u32, bid_seen: bool) -> TickPriceCount {
    TickPriceCount {
        price: price.to_owned(),
        total,
        bid,
        ask,
        bid_seen,
    }
}

fn zero_price_count(price: &str) -> TickPriceCount {
    price_count(price, 0, 0, 0, true)
}

fn zero_price_ladder(count: usize) -> Vec<TickPriceCount> {
    ["100", "100.1", "100.2", "100.3", "100.4", "100.5", "100.6"]
        .iter()
        .copied()
        .take(count)
        .map(zero_price_count)
        .collect()
}

fn tick_price_history_snapshot() -> TickPriceHistorySnapshot {
    TickPriceHistorySnapshot {
        request_id: "page".to_owned(),
        symbol: "NAS".to_owned(),
        from_ms: 10,
        to_ms: 20,
        tick_size: "0.1".to_owned(),
        complete: false,
        through_ms: 15,
        loaded_ticks: 3,
        rejected_ticks: 0,
        min_quote: Some("100".to_owned()),
        max_quote: Some("101".to_owned()),
        prices: vec![
            price_count("100", 3, 2, 0, true),
            price_count("101", 0, 0, 2, false),
        ],
    }
}

fn footprint_level() -> FootprintLevel {
    FootprintLevel {
        price: "1".to_owned(),
        buy: "1".to_owned(),
        sell: "2".to_owned(),
    }
}

fn validate_level(level: &FootprintLevel, real_volume: bool) -> Result<(), &'static str> {
    match level_values(level, real_volume) {
        Ok(_) => Ok(()),
        Err(error) => Err(error),
    }
}

#[test]
fn history_request_rejects_invalid_request_fields() {
    assert_each_change_is_rejected(
        &history_request(),
        &[
            ("symbol empty", |request| request.symbol.clear()),
            ("timeframe unsupported", |request| {
                request.timeframe = "M7".to_owned()
            }),
            ("bars below minimum", |request| request.bars = 0),
            ("bars above maximum", |request| request.bars = 1001),
            ("before not positive", |request| request.before_ms = Some(0)),
        ],
        HistoryRequest::validate,
        "invalid history request",
    );
}

#[test]
fn history_request_accepts_boundary_limits() {
    assert_each_change_is_accepted(
        &history_request(),
        &[
            ("bars at maximum", |request| request.bars = 1000),
            ("before at first tick", |request| {
                request.before_ms = Some(1)
            }),
        ],
        HistoryRequest::validate,
    );
}

#[test]
fn history_snapshot_rejects_request_mismatch() {
    let request = history_request();
    assert_each_change_is_rejected(
        &history_snapshot(),
        &[
            ("request id empty", |snapshot| snapshot.request_id.clear()),
            ("symbol mismatch", |snapshot| {
                snapshot.symbol = "DAX".to_owned()
            }),
            ("timeframe mismatch", |snapshot| {
                snapshot.timeframe = "M5".to_owned()
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "history request mismatch",
    );
}

#[test]
fn history_snapshot_bounds_candles_to_one_page() {
    let request = history_request();
    assert_each_change_is_rejected(
        &history_snapshot(),
        &[("candles above page capacity", |snapshot| {
            snapshot.candles = history_candles(1001)
        })],
        |snapshot| snapshot.validate(&request),
        "too many candles",
    );
    assert_each_change_is_accepted(
        &history_snapshot(),
        &[("candles at page capacity", |snapshot| {
            snapshot.candles = history_candles(1000)
        })],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn quote_session_rejects_out_of_range_fields() {
    let session = QuoteSession {
        day: 1,
        from_s: 0,
        to_s: 3600,
    };
    assert_each_change_is_rejected(
        &session,
        &[
            ("day past Saturday", |session| session.day = 7),
            ("from at next day", |session| session.from_s = 86_400),
            ("to past next day", |session| session.to_s = 172_801),
        ],
        QuoteSession::validate,
        "invalid quote session",
    );
}

#[test]
fn quote_session_accepts_boundary_fields() {
    let session = QuoteSession {
        day: 1,
        from_s: 0,
        to_s: 3600,
    };
    assert_each_change_is_accepted(
        &session,
        &[
            ("day at Saturday", |session| session.day = 6),
            ("from at last second", |session| session.from_s = 86_399),
            ("to at next day end", |session| session.to_s = 172_800),
        ],
        QuoteSession::validate,
    );
}

#[test]
fn broker_symbol_rejects_invalid_trading_parameters() {
    assert_each_change_is_rejected(
        &broker_symbol(),
        &[
            ("tick size zero", |symbol| symbol.tick_size = "0".to_owned()),
            ("point size zero", |symbol| {
                symbol.point_size = "0".to_owned()
            }),
            ("contract size zero", |symbol| {
                symbol.contract_size = "0".to_owned()
            }),
            ("volume step zero", |symbol| {
                symbol.volume_step = "0".to_owned()
            }),
            ("minimum volume negative", |symbol| {
                symbol.volume_min = "-1".to_owned()
            }),
            ("minimum volume above maximum", |symbol| {
                symbol.volume_min = "101".to_owned()
            }),
        ],
        BrokerSymbol::validate,
        "invalid symbol trading parameters",
    );
}

#[test]
fn broker_symbol_accepts_boundary_trading_parameters() {
    assert_each_change_is_accepted(
        &broker_symbol(),
        &[
            ("zero volume bounds", |symbol| {
                symbol.volume_min = "0".to_owned();
                symbol.volume_max = "0".to_owned();
            }),
            ("equal volume bounds", |symbol| {
                symbol.volume_min = "1".to_owned();
                symbol.volume_max = "1".to_owned();
            }),
            ("zero tick values with currency", |symbol| {
                symbol.tick_value_profit = Some("0".to_owned());
                symbol.tick_value_loss = Some("0".to_owned());
                symbol.tick_value_currency = Some("USD".to_owned());
            }),
        ],
        BrokerSymbol::validate,
    );
}

#[test]
fn broker_symbol_rejects_negative_tick_values() {
    assert_each_change_is_rejected(
        &broker_symbol(),
        &[("negative tick values", |symbol| {
            symbol.tick_value_profit = Some("-1".to_owned());
            symbol.tick_value_loss = Some("-1".to_owned());
            symbol.tick_value_currency = Some("USD".to_owned());
        })],
        BrokerSymbol::validate,
        "invalid tick value",
    );
}

#[test]
fn quote_update_rejects_invalid_identity() {
    assert_each_change_is_rejected(
        &quote_update(),
        &[("time before epoch", |quote| quote.time_ms = -1)],
        |quote| quote.validate("NAS100"),
        "invalid quote identity",
    );
}

#[test]
fn quote_update_rejects_invalid_values() {
    assert_each_change_is_rejected(
        &quote_update(),
        &[
            ("bid zero", |quote| quote.bid = "0".to_owned()),
            ("ask zero", |quote| quote.ask = "0".to_owned()),
            ("last negative", |quote| quote.last = "-1".to_owned()),
            ("real volume negative", |quote| {
                quote.volume_real = "-1".to_owned()
            }),
        ],
        |quote| quote.validate("NAS100"),
        "invalid quote values",
    );
}

#[test]
fn quote_update_accepts_boundary_values() {
    assert_each_change_is_accepted(
        &quote_update(),
        &[
            ("last zero", |quote| quote.last = "0".to_owned()),
            ("real volume zero", |quote| {
                quote.volume_real = "0".to_owned()
            }),
            ("time at epoch", |quote| quote.time_ms = 0),
        ],
        |quote| quote.validate("NAS100"),
    );
}

#[test]
fn symbol_info_request_rejects_blank_symbol_and_accepts_symbol() {
    assert_eq!(
        SymbolInfoRequest {
            symbol: " ".to_owned()
        }
        .validate(),
        Err("empty symbol info request")
    );
    assert_eq!(
        SymbolInfoRequest {
            symbol: "NAS100".to_owned()
        }
        .validate(),
        Ok(())
    );
}

#[test]
fn symbol_search_result_rejects_response_mismatch() {
    let request = symbol_search_request();
    assert_each_change_is_rejected(
        &symbol_search_result(),
        &[
            ("request id empty", |result| result.request_id.clear()),
            ("query mismatch", |result| result.query = "dax".to_owned()),
            ("symbols above limit", |result| {
                result.symbols = broker_symbols(&["EURUSD", "GBPUSD", "XAUUSD"])
            }),
        ],
        |result| result.validate(&request),
        "symbol search response mismatch",
    );
}

#[test]
fn symbol_search_result_accepts_exactly_limit_symbols() {
    let request = symbol_search_request();
    assert_each_change_is_accepted(
        &symbol_search_result(),
        &[("symbols at limit", |result| {
            result.symbols = broker_symbols(&["EURUSD", "GBPUSD"])
        })],
        |result| result.validate(&request),
    );
}

#[test]
fn bar_update_rejects_mismatched_range() {
    assert_each_change_is_rejected(
        &bar_update(),
        &[
            ("symbol mismatch", |bar| bar.symbol = "DAX".to_owned()),
            ("timeframe mismatch", |bar| bar.timeframe = "M5".to_owned()),
        ],
        |bar| bar.validate("NAS100", "M1"),
        "bar update mismatch",
    );
    let mut unsupported = bar_update();
    unsupported.timeframe = "M7".to_owned();
    assert_eq!(
        unsupported.validate("NAS100", "M7"),
        Err("bar update mismatch")
    );
}

#[test]
fn bar_update_rejects_invalid_candle_close() {
    assert_each_change_is_rejected(
        &bar_update(),
        &[("close not a decimal", |bar| {
            bar.candle.close = "x".to_owned()
        })],
        |bar| bar.validate("NAS100", "M1"),
        "invalid decimal price",
    );
}

#[test]
fn tick_history_request_rejects_invalid_range() {
    assert_each_change_is_rejected(
        &tick_history_request(),
        &[
            ("symbol empty", |request| request.symbol.clear()),
            ("from before epoch", |request| request.from_ms = -1),
            ("from at range end", |request| request.from_ms = 200),
            ("no ticks per page", |request| request.max_ticks = 0),
        ],
        TickHistoryRequest::validate,
        "invalid tick history request",
    );
}

#[test]
fn tick_history_request_accepts_epoch_start() {
    assert_each_change_is_accepted(
        &tick_history_request(),
        &[("from at epoch", |request| request.from_ms = 0)],
        TickHistoryRequest::validate,
    );
}

#[test]
fn market_tick_rejects_non_decimal_values() {
    assert_each_change_is_rejected(
        &streamed_tick(150),
        &[
            ("bid not a decimal", |tick| tick.bid = "x".to_owned()),
            ("ask not a decimal", |tick| tick.ask = "x".to_owned()),
            ("last not a decimal", |tick| tick.last = "x".to_owned()),
            ("real volume not a decimal", |tick| {
                tick.volume_real = "x".to_owned()
            }),
        ],
        MarketTick::validate,
        "invalid tick decimal",
    );
}

#[test]
fn tick_history_snapshot_rejects_request_mismatch() {
    let request = tick_history_request();
    assert_each_change_is_rejected(
        &tick_history_snapshot(),
        &[
            ("request id empty", |snapshot| snapshot.request_id.clear()),
            ("symbol mismatch", |snapshot| {
                snapshot.symbol = "DAX".to_owned()
            }),
            ("from mismatch", |snapshot| snapshot.from_ms = 101),
            ("to mismatch", |snapshot| snapshot.to_ms = 199),
            ("ticks above page maximum", |snapshot| {
                snapshot.ticks = vec![streamed_tick(100), streamed_tick(150), streamed_tick(175)]
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "tick history request mismatch",
    );
}

#[test]
fn tick_history_snapshot_accepts_short_page() {
    let request = tick_history_request();
    assert_each_change_is_accepted(
        &tick_history_snapshot(),
        &[("single tick", |snapshot| {
            snapshot.ticks = vec![streamed_tick(100)]
        })],
        |snapshot| snapshot.validate(&request),
    );
}

#[test]
fn tick_history_snapshot_rejects_disordered_and_out_of_range_ticks() {
    let request = tick_history_request();
    assert_each_change_is_rejected(
        &tick_history_snapshot(),
        &[("ticks out of order", |snapshot| {
            snapshot.ticks = vec![streamed_tick(150), streamed_tick(100)]
        })],
        |snapshot| snapshot.validate(&request),
        "ticks are not ordered",
    );
    assert_each_change_is_rejected(
        &tick_history_snapshot(),
        &[
            ("tick before range", |snapshot| {
                snapshot.ticks[0] = streamed_tick(99)
            }),
            ("tick at exclusive end", |snapshot| {
                snapshot.ticks[1] = streamed_tick(200)
            }),
        ],
        |snapshot| snapshot.validate(&request),
        "tick is outside requested range",
    );
}

#[test]
fn tick_history_snapshot_unbounded_accepts_extra_ticks_but_rejects_mismatch() {
    let request = tick_history_request();
    let mut snapshot = tick_history_snapshot();
    snapshot.ticks = vec![streamed_tick(100), streamed_tick(150), streamed_tick(175)];
    assert_eq!(snapshot.validate_unbounded(&request), Ok(()));
    snapshot.symbol = "DAX".to_owned();
    assert_eq!(
        snapshot.validate_unbounded(&request),
        Err("tick history request mismatch")
    );
}

#[test]
fn tick_stream_rejects_invalid_range() {
    assert_each_change_is_rejected(
        &tick_stream(),
        &[
            ("symbol empty", |stream| stream.symbol.clear()),
            ("from before epoch", |stream| stream.from_ms = -1),
            ("from at range end", |stream| stream.from_ms = 200),
        ],
        |stream| stream.validate(2),
        "invalid tick stream range",
    );
}

#[test]
fn tick_stream_accepts_epoch_start() {
    assert_each_change_is_accepted(
        &tick_stream(),
        &[("from at epoch", |stream| stream.from_ms = 0)],
        |stream| stream.validate(2),
    );
}

#[test]
fn tick_price_history_snapshot_rejects_invalid_page_bounds() {
    let request = price_history_request();
    assert_each_change_is_rejected(
        &tick_price_history_snapshot(),
        &[
            ("request id empty", |page| page.request_id.clear()),
            ("symbol mismatch", |page| page.symbol = "DAX".to_owned()),
            ("from mismatch", |page| page.from_ms = 11),
            ("to mismatch", |page| page.to_ms = 21),
            ("loaded above request maximum", |page| {
                page.loaded_ticks = 101
            }),
            ("through before range start", |page| page.through_ms = 9),
            ("through after range end", |page| page.through_ms = 21),
            ("complete through inside range", |page| page.complete = true),
            ("incomplete through range end", |page| page.through_ms = 20),
            ("unloaded progress with loaded ticks", |page| {
                page.through_ms = 10
            }),
            ("rejected above loaded", |page| page.rejected_ticks = 4),
            ("prices above page capacity", |page| {
                page.prices = zero_price_ladder(7)
            }),
        ],
        |page| page.validate(&request),
        "invalid tick price page bounds",
    );
}

#[test]
fn tick_price_history_snapshot_accepts_boundary_page_bounds() {
    let request = price_history_request();
    assert_each_change_is_accepted(
        &tick_price_history_snapshot(),
        &[
            ("loaded at request maximum", |page| page.loaded_ticks = 100),
            ("prices at page capacity", |page| {
                page.prices = zero_price_ladder(6)
            }),
        ],
        |page| page.validate(&request),
    );
}

#[test]
fn tick_price_history_snapshot_rejects_invalid_quote_range() {
    let request = price_history_request();
    assert_each_change_is_rejected(
        &tick_price_history_snapshot(),
        &[
            ("loaded page without quote bounds", |page| {
                page.min_quote = None;
                page.max_quote = None;
                page.prices.clear();
            }),
            ("unloaded page with quote bounds", |page| {
                page.loaded_ticks = 0;
                page.through_ms = 10;
                page.prices.clear();
            }),
            ("minimum above maximum", |page| {
                page.min_quote = Some("102".to_owned());
                page.prices.clear();
            }),
        ],
        |page| page.validate(&request),
        "invalid quote range",
    );
}

#[test]
fn tick_price_history_snapshot_accepts_equal_quote_bounds() {
    let request = price_history_request();
    assert_each_change_is_accepted(
        &tick_price_history_snapshot(),
        &[("single price at equal quote bounds", |page| {
            page.min_quote = Some("100".to_owned());
            page.max_quote = Some("100".to_owned());
            page.prices = vec![price_count("100", 3, 2, 0, true)];
        })],
        |page| page.validate(&request),
    );
}

#[test]
fn tick_price_history_snapshot_rejects_invalid_price_counts() {
    let request = price_history_request();
    assert_each_change_is_rejected(
        &tick_price_history_snapshot(),
        &[
            ("duplicate price", |page| {
                page.prices[1].price = "100".to_owned()
            }),
            ("price below quote range", |page| {
                page.prices[1].price = "99".to_owned()
            }),
            ("price above quote range", |page| {
                page.prices[1].price = "102".to_owned()
            }),
            ("bid above price total", |page| page.prices[0].bid = 4),
            ("unseen bid side with trades", |page| {
                page.prices[1].total = 1
            }),
            ("unseen bid side without ask", |page| page.prices[1].ask = 0),
            ("zero price with total", |page| {
                page.min_quote = Some("0".to_owned());
                page.prices[1] = price_count("0", 1, 0, 0, true);
            }),
            ("zero price with ask", |page| {
                page.min_quote = Some("0".to_owned());
                page.prices[1] = price_count("0", 0, 0, 1, false);
            }),
        ],
        |page| page.validate(&request),
        "invalid profile price counts",
    );
}

#[test]
fn tick_price_history_snapshot_accepts_zero_price_at_zero_quote_floor() {
    let request = price_history_request();
    assert_each_change_is_accepted(
        &tick_price_history_snapshot(),
        &[("zero price with no trades", |page| {
            page.min_quote = Some("0".to_owned());
            page.prices[1] = price_count("0", 0, 0, 0, true);
        })],
        |page| page.validate(&request),
    );
}

#[test]
fn tick_price_history_snapshot_rejects_invalid_count_totals() {
    let request = price_history_request();
    assert_each_change_is_rejected(
        &tick_price_history_snapshot(),
        &[("rejected ticks shrink the loaded pool", |page| {
            page.rejected_ticks = 1
        })],
        |page| page.validate(&request),
        "invalid profile count totals",
    );
}

#[test]
fn footprint_level_values_reject_invalid_levels() {
    assert_each_change_is_rejected(
        &footprint_level(),
        &[
            ("price zero", |level| level.price = "0".to_owned()),
            ("buy negative", |level| level.buy = "-1".to_owned()),
            ("sell negative", |level| {
                level.buy = "2".to_owned();
                level.sell = "-1".to_owned();
            }),
            ("both sides zero", |level| {
                level.buy = "0".to_owned();
                level.sell = "0".to_owned();
            }),
            ("buy fractional", |level| level.buy = "0.5".to_owned()),
            ("sell fractional", |level| level.sell = "0.5".to_owned()),
        ],
        |level| validate_level(level, false),
        FOOTPRINT_LEVEL_INVALID,
    );
}

#[test]
fn footprint_level_values_accept_fractional_sides_with_real_volume() {
    assert_each_change_is_accepted(
        &footprint_level(),
        &[("fractional sides", |level| {
            level.buy = "0.5".to_owned();
            level.sell = "0.5".to_owned();
        })],
        |level| validate_level(level, true),
    );
}
