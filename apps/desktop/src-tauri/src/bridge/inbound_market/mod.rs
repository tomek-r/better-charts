//! Handlers for market-domain frames of the post-handshake connection loop:
//! history, bar updates, quotes, account/portfolio snapshots, symbol
//! lookups and the tick-profile page stream. Each handler owns exactly one
//! `message_type` arm of the dispatch in [`connection::handle_connection`]:
//! it validates the payload, applies the state transition and reports how
//! the loop must continue via [`InboundOutcome`]. Teardown frames are never
//! sent here — the loop answers an [`InboundOutcome::ErrorFrame`] with the
//! error frame itself, keeping the send ordering identical to the original
//! if-chain.

mod profile_bars;
mod series;
mod tick_profile;
mod tick_stream;
mod ticks;

#[cfg(test)]
pub(crate) use tick_profile::finish_tick_page;
pub(crate) use tick_profile::{tick_history, tick_history_error, tick_price_history};
pub(crate) use tick_stream::tick_stream;
pub(crate) use ticks::{
    answer_streamed_reads, expire_awaited_ticks, footprint_counts_snapshot, ticks_priced_snapshot,
    ticks_snapshot,
};

use super::watch_daily::{WatchDailyAnswer, WATCH_DAILY_ID_PREFIX};
use super::{
    accept_account, accept_bar_update, accept_quote_locked, accept_symbol_info,
    accept_symbol_search_result, bridge_emit, claim_for_session, log_warn, publish_market_inner,
    queue_chart_feed, remember_shown_window, BarUpdateAcceptance, BridgeState, HistoryPageView,
    Inbound, InboundOutcome, MarketSnapshot, PortfolioView, SymbolSearchOutcome,
};
use std::time::Instant;
use trading_core::protocol::{
    AccountSnapshot, BarUpdate, Envelope, ErrorCode, HistoryRequest, HistorySnapshot,
    PortfolioSnapshot, QuoteUpdate, RawEnvelope, SymbolInfoResult, SymbolSearchResult,
};

/// The open charts whose older-history page slot awaits `request_id`, each with
/// the request it expects that page to answer, the active chart first. No open
/// chart awaiting the id leaves it ignored, exactly as an id that was never
/// sent.
pub(super) fn awaiting_page(
    state: &BridgeState,
    request_id: &str,
) -> Vec<(BridgeState, HistoryRequest)> {
    awaiting(state, request_id, |chart| {
        chart
            .expected_history_page
            .lock()
            .expect("history page mutex poisoned")
            .clone()
    })
}

/// The open charts whose window slot awaits `request_id`, each with the request
/// it expects that window to answer, the active chart first.
pub(super) fn awaiting_window(
    state: &BridgeState,
    request_id: &str,
) -> Vec<(BridgeState, HistoryRequest)> {
    awaiting(state, request_id, |chart| {
        chart
            .expected_history
            .lock()
            .expect("history mutex poisoned")
            .clone()
    })
}

/// Every open chart one of the history slots awaits `request_id` in, so one
/// answer reaches every chart that shares the request.
fn awaiting(
    state: &BridgeState,
    request_id: &str,
    awaited: impl Fn(&BridgeState) -> Option<(String, HistoryRequest)>,
) -> Vec<(BridgeState, HistoryRequest)> {
    state
        .open_charts()
        .into_iter()
        .filter_map(|chart| match awaited(&chart) {
            Some((expected_id, request)) if expected_id == request_id => Some((chart, request)),
            _ => None,
        })
        .collect()
}

/// `history_snapshot`: publish the market snapshot for every chart the history
/// reader answered, and queue the chart feed the EA follows once that snapshot
/// is out.
pub(crate) async fn history_snapshot(
    inbound: &Inbound<'_>,
    message: RawEnvelope,
) -> InboundOutcome {
    let Ok(snapshot) = message.deserialize_payload::<HistorySnapshot>() else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid history snapshot");
    };
    let mut chart_feed_queued = false;
    let outcome = claim_for_session(inbound.state, inbound.session_id, || {
        if is_watch_daily_request(&snapshot.request_id) {
            return answer_watch_daily_close(inbound, &snapshot);
        }
        // The tick profile's own bar requests are claimed first; they carry
        // their own ids and never touch the chart's slots.
        if let Some(outcome) = profile_bars::profile_bar_snapshot(inbound, &snapshot) {
            return outcome;
        }
        // A page is claimed before the window and never replaces the market
        // snapshot, so lazy loading cannot re-point the order ticket's last
        // price or the `bar_update` staleness bound at an old bar.
        let pages = awaiting_page(inbound.state, &snapshot.request_id);
        if !pages.is_empty() {
            return answer_history_pages(inbound, &snapshot, &pages);
        }
        // The desktop's indicator series answer under their own ids too, and
        // never touch the market snapshot the chart shows.
        if let Some(outcome) = series::series_snapshot(inbound, &snapshot) {
            return outcome;
        }
        let windows = awaiting_window(inbound.state, &snapshot.request_id);
        let (outcome, queued) = answer_history_windows(inbound, &snapshot, &windows);
        chart_feed_queued = queued;
        outcome
    })
    .unwrap_or(InboundOutcome::Continue);
    if chart_feed_queued {
        // The EA's socket is woken to write the feed the chart now follows.
        inbound.state.wake_outbound();
    }
    outcome
}

/// Whether `request_id` names a watchlist daily-close read.
pub(super) fn is_watch_daily_request(request_id: &str) -> bool {
    request_id.starts_with(WATCH_DAILY_ID_PREFIX)
}

/// Answers one awaited daily-close page and republishes that symbol's quote
/// when it is still watched. An invalid page ends only this read; the history
/// connection the charts use stays up.
fn answer_watch_daily_close(inbound: &Inbound<'_>, snapshot: &HistorySnapshot) -> InboundOutcome {
    let answer = {
        let mut daily = inbound
            .state
            .watch_daily
            .lock()
            .expect("watch daily mutex poisoned");
        daily.complete_read(snapshot, Instant::now())
    };
    match answer {
        WatchDailyAnswer::Stale | WatchDailyAnswer::Retry { .. } => {}
        WatchDailyAnswer::Invalid { symbol } => {
            let line = format!("watch daily close page for {symbol} did not validate");
            log_warn(line.as_str());
        }
        WatchDailyAnswer::Stored { symbol } => {
            super::watch_quotes::publish_watch_quote(inbound, &symbol);
        }
    }
    InboundOutcome::Continue
}

/// Routes one correlated history error of a daily-close read to its retry rule;
/// a stale id is ignored.
pub(super) fn answer_watch_daily_error(inbound: &Inbound<'_>, request_id: &str) -> InboundOutcome {
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        inbound
            .state
            .watch_daily
            .lock()
            .expect("watch daily mutex poisoned")
            .fail_read(request_id, Instant::now());
    });
    InboundOutcome::Continue
}

/// Answers the older-history page of every chart that awaits `snapshot`: each
/// chart is answered with its own copy, and the first outcome that is not
/// `Continue` ends the walk.
fn answer_history_pages(
    inbound: &Inbound<'_>,
    snapshot: &HistorySnapshot,
    pages: &[(BridgeState, HistoryRequest)],
) -> InboundOutcome {
    pages
        .iter()
        .find_map(|(chart, expected)| {
            let outcome = answer_history_page(inbound, snapshot.clone(), chart, expected);
            (!matches!(outcome, InboundOutcome::Continue)).then_some(outcome)
        })
        .unwrap_or(InboundOutcome::Continue)
}

/// Answers the window of every chart that awaits `snapshot`: each chart is
/// answered with its own copy, the first outcome that is not `Continue` ends the
/// walk, and the EA is woken once any chart queued a chart feed.
fn answer_history_windows(
    inbound: &Inbound<'_>,
    snapshot: &HistorySnapshot,
    windows: &[(BridgeState, HistoryRequest)],
) -> (InboundOutcome, bool) {
    let mut chart_feed_queued = false;
    let failed = windows.iter().find_map(|(chart, expected)| {
        let (outcome, queued) = answer_history_window(inbound, snapshot.clone(), chart, expected);
        chart_feed_queued |= queued;
        (!matches!(outcome, InboundOutcome::Continue)).then_some(outcome)
    });
    (
        failed.unwrap_or(InboundOutcome::Continue),
        chart_feed_queued,
    )
}

/// Answers the older-history page the chart awaits with `snapshot`: the page is
/// published naming that chart, and a snapshot that does not match what the
/// chart asked for is refused.
fn answer_history_page(
    inbound: &Inbound<'_>,
    snapshot: HistorySnapshot,
    chart: &BridgeState,
    expected: &HistoryRequest,
) -> InboundOutcome {
    if snapshot.validate(expected).is_err() {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid history snapshot");
    }
    // The page slot is written only by `request_history_page`, which
    // always carries an anchor, and an older peer omits the echo, so
    // the request is the authority here. A request without one cannot
    // be answered as a page: drop it rather than invent an anchor.
    *chart
        .expected_history_page
        .lock()
        .expect("history page mutex poisoned") = None;
    let Some(before_ms) = expected.before_ms else {
        return InboundOutcome::Continue;
    };
    bridge_emit(
        inbound.events,
        "history-page",
        HistoryPageView {
            chart_id: chart.chart_id.as_str().to_owned(),
            symbol: snapshot.symbol,
            timeframe: snapshot.timeframe,
            complete: snapshot.complete,
            before_ms,
            candles: snapshot.candles,
        },
    );
    InboundOutcome::Continue
}

/// Answers the window the chart awaits with `snapshot`, and says whether the EA
/// must be woken for a queued chart feed.
pub(crate) fn answer_history_window(
    inbound: &Inbound<'_>,
    snapshot: HistorySnapshot,
    chart: &BridgeState,
    expected: &HistoryRequest,
) -> (InboundOutcome, bool) {
    if snapshot.validate(expected).is_err() {
        return (
            InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid history snapshot"),
            false,
        );
    }
    // The EA remembers the active chart's window as what the next session
    // reopens; a background chart's window is not the selection.
    if chart.is_active_chart() {
        remember_shown_window(chart, &snapshot.symbol, &snapshot.timeframe);
    }
    let symbol = snapshot.symbol.clone();
    let market = MarketSnapshot {
        symbol: Some(snapshot.symbol),
        timeframe: Some(snapshot.timeframe),
        complete: snapshot.complete,
        candles: snapshot.candles,
    };
    publish_market_inner(inbound.events, chart, inbound.session_id, market);
    adopt_held_quote(inbound, chart, &symbol);
    *chart
        .expected_history
        .lock()
        .expect("history mutex poisoned") = None;
    let queued = queue_chart_feed(chart);
    (InboundOutcome::Continue, queued)
}

/// Gives a chart that holds no quote yet the quote another open chart already
/// holds for the answered symbol, so the EA need not send a quote it already
/// sent.
fn adopt_held_quote(inbound: &Inbound<'_>, chart: &BridgeState, symbol: &str) {
    if chart.quote.lock().expect("quote mutex poisoned").is_some() {
        return;
    }
    let held = inbound
        .state
        .open_charts()
        .into_iter()
        .filter(|other| other.chart_id != chart.chart_id)
        .find_map(|other| {
            let quote = other.quote.lock().expect("quote mutex poisoned").clone()?;
            (quote.symbol == symbol).then_some(quote)
        });
    let Some(quote) = held else {
        return;
    };
    *chart.quote.lock().expect("quote mutex poisoned") = Some(quote.clone());
    bridge_emit(inbound.events, "quote-update", quote);
}

/// `bar_update`: fold accepted live bars into the market snapshot of every open
/// chart showing the bar's symbol and timeframe.
pub(crate) async fn bar_update(inbound: &Inbound<'_>, message: RawEnvelope) -> InboundOutcome {
    let Ok(update) = message.deserialize_payload::<BarUpdate>() else {
        return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid bar update");
    };
    for chart in inbound.state.open_charts() {
        match accept_bar_update(&chart, inbound.session_id, &update) {
            BarUpdateAcceptance::Applied => {
                let _ = claim_for_session(inbound.state, inbound.session_id, || {
                    emit_bar_update(inbound, &chart, &update);
                });
            }
            BarUpdateAcceptance::Stale => {}
            BarUpdateAcceptance::Invalid => {
                return InboundOutcome::ErrorFrame(ErrorCode::InvalidMessage, "invalid bar update");
            }
        }
    }
    InboundOutcome::Continue
}

/// Emits the accepted `update` of `chart`, tagged with that chart's id.
fn emit_bar_update(inbound: &Inbound<'_>, chart: &BridgeState, update: &BarUpdate) {
    let key = format!(
        "{}|{}|{}|{}",
        chart.chart_id.as_str(),
        update.symbol,
        update.timeframe,
        update.candle.time_ms
    );
    super::state::bridge_emit_coalesced(
        inbound.events,
        "bar-update",
        &key,
        super::views::ChartEvent::new(chart, update),
    );
}

/// `portfolio_snapshot`: accept only snapshots bound to the current account.
pub(crate) async fn portfolio_snapshot(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(snapshot) = serde_json::from_value::<PortfolioSnapshot>(message.payload) else {
        return InboundOutcome::Teardown("invalid portfolio snapshot");
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        let account = inbound
            .state
            .account
            .lock()
            .expect("account mutex poisoned")
            .as_ref()
            .map(|value| (value.account_login.clone(), value.broker_server.clone()));
        let Some((account_login, broker_server)) = account else {
            return InboundOutcome::Continue;
        };
        if snapshot.account_login != account_login {
            return InboundOutcome::Teardown("portfolio account mismatch");
        }
        if snapshot.validate().is_err() {
            return InboundOutcome::Teardown("invalid portfolio snapshot");
        }
        // The event carries the server too: a login alone is shared by different brokers.
        let view = PortfolioView::from(snapshot).with_broker_server(broker_server);
        *inbound
            .state
            .portfolio
            .lock()
            .expect("portfolio mutex poisoned") = Some(view.clone());
        bridge_emit(inbound.events, "portfolio-snapshot", view);
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// `account_snapshot`: store the account the bridge is currently bound to.
pub(crate) async fn account_snapshot(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(account) = serde_json::from_value::<AccountSnapshot>(message.payload) else {
        return InboundOutcome::Teardown("invalid account snapshot");
    };
    match accept_account(inbound.state, inbound.session_id, account) {
        Ok(Some(view)) => {
            let _ = claim_for_session(inbound.state, inbound.session_id, || {
                bridge_emit(inbound.events, "account-snapshot", view);
            });
        }
        Ok(None) => {}
        Err(error) => return InboundOutcome::Teardown(error),
    }
    InboundOutcome::Continue
}

/// `quote_update`: offer a fresh quote to every open chart showing it; malformed
/// quotes are dropped silently, exactly as before, and one `quote-update` goes out
/// when at least one chart took it.
pub(crate) async fn quote_update(inbound: &Inbound<'_>, message: RawEnvelope) -> InboundOutcome {
    let Ok(quote) = message.deserialize_payload::<QuoteUpdate>() else {
        return InboundOutcome::Continue;
    };
    let _ = claim_for_session(inbound.state, inbound.session_id, || {
        let mut accepted = None;
        for chart in inbound.state.open_charts() {
            let shows_symbol = chart
                .market
                .lock()
                .expect("market mutex poisoned")
                .symbol
                .as_deref()
                == Some(quote.symbol.as_str());
            if !shows_symbol {
                continue;
            }
            let view =
                accept_quote_locked(inbound.events, &chart, inbound.session_id, quote.clone());
            if accepted.is_none() {
                accepted = view;
            }
        }
        if let Some(view) = accepted {
            let symbol = view.symbol.clone();
            super::state::bridge_emit_coalesced(inbound.events, "quote-update", &symbol, view);
        }
    });
    InboundOutcome::Continue
}

/// `symbol_info_result`: accept the symbol metadata for every chart symbol that
/// awaits it.
pub(crate) async fn symbol_info(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(result) = serde_json::from_value::<SymbolInfoResult>(message.payload) else {
        return InboundOutcome::Teardown("invalid symbol info result");
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        match accept_symbol_info(inbound.state, result) {
            Ok(accepted) => {
                for answer in accepted {
                    super::state::bridge_emit_for_chart(
                        inbound.events,
                        &answer.chart,
                        "symbol-info",
                        answer.view,
                    );
                }
            }
            Err(error) => return InboundOutcome::Teardown(error),
        }
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}

/// `symbol_search_result`: last-wins handling of a live search response.
pub(crate) async fn symbol_search(inbound: &Inbound<'_>, message: Envelope) -> InboundOutcome {
    let Ok(result) = serde_json::from_value::<SymbolSearchResult>(message.payload) else {
        return InboundOutcome::ErrorFrame(
            ErrorCode::InvalidMessage,
            "invalid symbol search result",
        );
    };
    claim_for_session(inbound.state, inbound.session_id, || {
        match accept_symbol_search_result(inbound.state, result) {
            SymbolSearchOutcome::Stale => {}
            SymbolSearchOutcome::Invalid => {
                return InboundOutcome::ErrorFrame(
                    ErrorCode::InvalidMessage,
                    "invalid symbol search result",
                );
            }
            SymbolSearchOutcome::Accepted(view) => {
                bridge_emit(inbound.events, "symbol-search-result", view);
            }
        }
        InboundOutcome::Continue
    })
    .unwrap_or(InboundOutcome::Continue)
}
