use super::*;
use crate::protocol::test_cases::{assert_each_change_is_accepted, assert_each_change_is_rejected};

/// An open session the EA observed for `symbol`.
fn market_session(symbol: &str) -> MarketSessionStatus {
    MarketSessionStatus {
        symbol: symbol.to_owned(),
        is_open: true,
        trade_mode: 4,
        server_time_ms: 1,
    }
}

fn market_sessions(count: usize) -> Vec<MarketSessionStatus> {
    (0..count)
        .map(|index| market_session(&format!("S{index}")))
        .collect()
}

#[test]
fn market_session_rejects_a_symbol_outside_its_bound() {
    assert_each_change_is_rejected(
        &market_session("NAS100"),
        &[
            ("symbol blank", |session| session.symbol = " ".into()),
            ("symbol one byte over the bound", |session| {
                session.symbol = "x".repeat(129)
            }),
        ],
        MarketSessionStatus::validate,
        "invalid market session symbol",
    );
}

#[test]
fn market_session_accepts_a_symbol_at_its_bound() {
    assert_each_change_is_accepted(
        &market_session("NAS100"),
        &[("symbol at the bound", |session| {
            session.symbol = "x".repeat(128)
        })],
        MarketSessionStatus::validate,
    );
}

#[test]
fn market_session_rejects_a_server_time_before_the_epoch() {
    assert_each_change_is_rejected(
        &market_session("NAS100"),
        &[("server time before epoch", |session| {
            session.server_time_ms = -1
        })],
        MarketSessionStatus::validate,
        "invalid market session server time",
    );
}

#[test]
fn market_session_accepts_the_epoch_as_a_server_time() {
    assert_each_change_is_accepted(
        &market_session("NAS100"),
        &[("server time at epoch", |session| session.server_time_ms = 0)],
        MarketSessionStatus::validate,
    );
}

#[test]
fn market_sessions_allow_one_session_per_followed_feed() {
    let followed_feeds = crate::protocol::MAX_CHART_FEEDS;
    let at_the_limit = market_sessions(followed_feeds);
    assert_eq!(validate_market_sessions(&at_the_limit), Ok(()));
    let over_the_limit = market_sessions(followed_feeds + 1);
    assert_eq!(
        validate_market_sessions(&over_the_limit),
        Err("invalid market sessions")
    );
}
