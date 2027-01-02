use super::{
    bridge_emit, clear_profile_bar_slots, clear_profile_request_slots, clear_validated_order_check,
    invalidate_validated_order_check, now_ms, AccountView, BridgeConnectionState, BridgeEvents,
    BridgeState, BridgeStatus, BrokerSymbolView, ExecutionAdapterState, ExpectedOrderCheck,
    MarginRiskView, OrderCheckError, OrderCheckErrorView, OrderCheckResult, OrderCheckResultView,
    PendingReconciliation, ReconciliationStatus, SymbolInfoResult, SymbolSearchOutcome,
    SymbolSearchResult, SymbolSearchResultView, ValidatedOrderCheck,
};
use rust_decimal::{Decimal, RoundingStrategy};
use std::sync::Arc;
use trading_core::margin_projection::{
    classify_margin_risk, project_margin_after_fill, MarginLevelsUnit,
};
use trading_core::protocol::{ReconcileRequest, SymbolInfoRequest};

mod market;
mod reconciliation;
pub(crate) use market::*;
pub(crate) use reconciliation::*;

/// Accepts only the current expected search result, mirrors its symbols into
/// the persistent local cache, and builds the `source: "live"` view.
pub(crate) fn accept_symbol_search_result(
    state: &BridgeState,
    result: SymbolSearchResult,
) -> SymbolSearchOutcome {
    if state
        .pending_symbol_search
        .lock()
        .expect("symbol search mutex poisoned")
        .is_some()
    {
        return SymbolSearchOutcome::Stale;
    }
    let expected = state
        .expected_symbol_search
        .lock()
        .expect("symbol search mutex poisoned")
        .clone();
    let Some((expected_id, request)) = expected else {
        return SymbolSearchOutcome::Stale;
    };
    if result.request_id != expected_id {
        return SymbolSearchOutcome::Stale;
    }
    if result.validate(&request).is_err() {
        return SymbolSearchOutcome::Invalid;
    }
    *state
        .expected_symbol_search
        .lock()
        .expect("symbol search mutex poisoned") = None;
    state.remember_symbols(result.symbols.iter().cloned());
    SymbolSearchOutcome::Accepted(SymbolSearchResultView {
        source: "live".into(),
        query: result.query,
        symbols: result.symbols.into_iter().map(Into::into).collect(),
    })
}

/// The open chart whose awaited symbol metadata request `result` answers, with
/// the view to publish for that chart.
pub(crate) struct AcceptedSymbolInfo {
    pub(crate) chart: BridgeState,
    pub(crate) view: BrokerSymbolView,
}

/// Accepts the current expected symbol metadata result of every open chart that
/// awaits it, mirrors the symbol into the persistent local cache once, and
/// answers each of those charts with the view. A chart with a queued newer
/// request gets nothing; an id no open chart awaits answers nobody.
pub(crate) fn accept_symbol_info(
    state: &BridgeState,
    result: SymbolInfoResult,
) -> Result<Vec<AcceptedSymbolInfo>, &'static str> {
    let mut accepted = Vec::new();
    for (chart, expected_id, request) in awaiting_symbol_info(state, &result.request_id) {
        if awaits_newer_symbol_info(&chart) {
            continue;
        }
        result.validate(&expected_id, &request)?;
        *chart
            .expected_symbol_info
            .lock()
            .expect("symbol info mutex poisoned") = None;
        accepted.push(AcceptedSymbolInfo {
            chart,
            view: result.symbol_info.clone().into(),
        });
    }
    if !accepted.is_empty() {
        state.remember_symbols([result.symbol_info]);
    }
    Ok(accepted)
}

/// Whether the chart already queued a newer symbol metadata lookup, which makes
/// the answer of the one it awaits stale.
fn awaits_newer_symbol_info(chart: &BridgeState) -> bool {
    chart
        .pending_symbol_info
        .lock()
        .expect("symbol info mutex poisoned")
        .is_some()
}

/// Every open chart awaiting `request_id` as its symbol metadata answer, with
/// the expected id and request each validates against.
fn awaiting_symbol_info(
    state: &BridgeState,
    request_id: &str,
) -> Vec<(BridgeState, String, SymbolInfoRequest)> {
    state
        .open_charts()
        .into_iter()
        .filter_map(|chart| {
            let (expected_id, request) = chart
                .expected_symbol_info
                .lock()
                .expect("symbol info mutex poisoned")
                .clone()?;
            (expected_id == request_id).then_some((chart, expected_id, request))
        })
        .collect()
}

struct MarginAfterFill {
    free_margin: Option<String>,
    margin_level: Option<String>,
    risk: MarginRiskView,
}

fn parse_decimal(value: &Option<String>) -> Option<Decimal> {
    value.as_deref()?.parse().ok()
}

/// Display-only projection of the account after the order fills. Funds come
/// from the account values sampled with the check itself (`account_*`, not the
/// `MqlTradeCheckResult` fields), so they are mutually consistent and valid
/// even when the check was not evaluated; broker thresholds come from the stored account snapshot, and
/// only when it belongs to the same login and server as the result. Nothing
/// here feeds a dispatch gate.
fn margin_after_fill(result: &OrderCheckResult, account: Option<&AccountView>) -> MarginAfterFill {
    // Never `result.equity`: it is MT5's post-deal figure, zero when the check
    // was not evaluated (e.g. retcode 10027), which would read as a 0% level.
    let equity = parse_decimal(&result.account_equity);
    let projection = project_margin_after_fill(
        equity,
        parse_decimal(&result.account_margin_used),
        parse_decimal(&result.account_free_margin),
        parse_decimal(&result.margin_at_fill),
    );
    let account = account.filter(|account| {
        account.account_login == result.account_login
            && account.broker_server == result.broker_server
    });
    let mode = account.and_then(|account| match account.margin_levels_mode {
        Some(0) => Some(MarginLevelsUnit::Percent),
        Some(1) => Some(MarginLevelsUnit::Money),
        _ => None,
    });
    let risk = classify_margin_risk(
        mode,
        account.and_then(|account| parse_decimal(&account.margin_call_level)),
        account.and_then(|account| parse_decimal(&account.stop_out_level)),
        equity,
        projection.margin_level_after,
    );
    MarginAfterFill {
        free_margin: projection.free_margin_after.map(|value| value.to_string()),
        margin_level: projection.margin_level_after.map(|value| {
            value
                .round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
                .to_string()
        }),
        risk,
    }
}

pub(crate) fn accept_order_check_result(
    expected: &mut Option<ExpectedOrderCheck>,
    has_pending_request: bool,
    account: Option<&AccountView>,
    result: OrderCheckResult,
) -> Result<Option<OrderCheckResultView>, &'static str> {
    if has_pending_request {
        return Ok(None);
    }
    let Some((expected_id, request, draft_version)) = expected.as_ref() else {
        return Ok(None);
    };
    if result.draft_id != *expected_id {
        return Ok(None);
    }
    result.validate(request)?;
    let after_fill = margin_after_fill(&result, account);
    let view = OrderCheckResultView {
        draft_version: *draft_version,
        draft_id: result.draft_id,
        account_login: result.account_login,
        broker_server: result.broker_server,
        symbol: result.symbol,
        side: result.side,
        order_kind: result.order_kind,
        volume: result.volume,
        requested_entry: result.requested_entry,
        check_price: result.check_price,
        stop_loss: result.stop_loss,
        take_profit: result.take_profit,
        check_passed: result.check_passed,
        retcode: result.retcode,
        last_error: result.last_error,
        balance: result.balance,
        equity: result.equity,
        profit: result.profit,
        margin: result.margin,
        free_margin: result.free_margin,
        margin_level: result.margin_level,
        comment: result.comment,
        checked_at_ms: result.checked_at_ms,
        time_in_force: result.time_in_force,
        limit_price: result.limit_price,
        margin_at_fill: result.margin_at_fill,
        free_margin_after_fill: after_fill.free_margin,
        margin_level_after_fill: after_fill.margin_level,
        margin_risk: after_fill.risk,
    };
    *expected = None;
    Ok(Some(view))
}

pub(crate) fn accept_and_store_order_check_result(
    state: &BridgeState,
    has_pending_request: bool,
    result: OrderCheckResult,
) -> Result<Option<OrderCheckResultView>, &'static str> {
    // Cloned before taking the expected-check lock so the two mutexes are
    // never held together.
    let account = state
        .account
        .lock()
        .expect("account mutex poisoned")
        .clone();
    let mut expected = state
        .expected_order_check
        .lock()
        .expect("order check mutex poisoned");
    let stored_result = result.clone();
    let Some(view) =
        accept_order_check_result(&mut expected, has_pending_request, account.as_ref(), result)?
    else {
        return Ok(None);
    };
    *state
        .validated_order_check
        .lock()
        .expect("validated order check mutex poisoned") = Some(ValidatedOrderCheck {
        result: stored_result,
        draft_version: view.draft_version,
    });
    Ok(Some(view))
}

pub(crate) fn accept_and_clear_order_check_error(
    state: &BridgeState,
    has_pending_request: bool,
    error: OrderCheckError,
) -> Result<Option<OrderCheckErrorView>, &'static str> {
    let mut expected = state
        .expected_order_check
        .lock()
        .expect("order check mutex poisoned");
    let view = accept_order_check_error(&mut expected, has_pending_request, error)?;
    if view.is_some() {
        clear_validated_order_check(state);
    }
    Ok(view)
}

pub(crate) fn accept_order_check_error(
    expected: &mut Option<ExpectedOrderCheck>,
    has_pending_request: bool,
    error: OrderCheckError,
) -> Result<Option<OrderCheckErrorView>, &'static str> {
    if has_pending_request {
        return Ok(None);
    }
    let Some((expected_id, request, draft_version)) = expected.as_ref() else {
        return Ok(None);
    };
    if error.draft_id != *expected_id {
        return Ok(None);
    }
    error.validate(request)?;
    let view = OrderCheckErrorView {
        draft_version: *draft_version,
        draft_id: error.draft_id,
        code: error.code,
        message: error.message,
    };
    *expected = None;
    Ok(Some(view))
}

pub(crate) fn publish(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    update: impl FnOnce(&mut BridgeStatus),
) {
    let snapshot = {
        let mut status = state.status.lock().expect("bridge status mutex poisoned");
        update(&mut status);
        status.clone()
    };
    bridge_emit(events, "bridge-status", snapshot);
}

pub(crate) fn publish_reconciliation_status(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    status: ReconciliationStatus,
) {
    let mut slot = state
        .reconciliation_status
        .lock()
        .expect("reconciliation status mutex poisoned");
    *slot = status.clone();
    drop(slot);
    bridge_emit(events, "reconciliation-status", status);
}

pub(crate) fn reset_reconciliation(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    status: ReconciliationStatus,
) {
    *state
        .pending_reconciliation
        .lock()
        .expect("pending reconciliation mutex poisoned") = None;
    *state
        .expected_reconciliation
        .lock()
        .expect("expected reconciliation mutex poisoned") = None;
    publish_reconciliation_status(events, state, status);
}

/// How far back a reconciliation request asks the terminal for closed history:
/// one week of orders and deals.
const RECONCILIATION_HISTORY_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Closed orders and closed deals one reconciliation request asks the terminal
/// for.
const RECONCILIATION_HISTORY_LIMIT: usize = 500;

/// Queues the reconciliation request the live `session_id` needs before it may
/// dispatch anything, and closes the F-2 claim gate until its answer reaches
/// `Complete`. The caller holds `session_work`, so the request cannot land on a
/// session that has already ended. A request the protocol refuses is reported
/// as `Err` for the caller to answer, and changes nothing.
pub(crate) fn queue_reconciliation(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    session_id: &str,
    account_login: &str,
    broker_server: &str,
) -> Result<(), &'static str> {
    let request = ReconcileRequest {
        request_id: format!("rust-reconcile-{}", state.next_id()),
        account_login: account_login.to_owned(),
        broker_server: broker_server.to_owned(),
        history_from_ms: now_ms().saturating_sub(RECONCILIATION_HISTORY_MS).max(0),
        max_history_orders: RECONCILIATION_HISTORY_LIMIT,
        max_history_deals: RECONCILIATION_HISTORY_LIMIT,
    };
    request
        .validate()
        .map_err(|_| "invalid reconciliation request")?;
    *state
        .pending_reconciliation
        .lock()
        .expect("pending reconciliation mutex poisoned") = Some(PendingReconciliation {
        session_id: session_id.to_owned(),
        request: request.clone(),
    });
    publish_reconciliation_status(events, state, reconciliation_request_status(&request));
    // A fresh request keeps the F-2 claim gate closed; it opens only when the
    // terminal's response reaches `Complete`.
    adapter.set_reconciliation_complete(false);
    Ok(())
}

/// Why a protocol error was reported. `ComponentOutdated` is fixed by
/// reinstalling the bundled MT5 files, `TokenMismatch` by installing them
/// through the setup guide, so each sets its own flag the UI reads;
/// `Other` sets neither.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProtocolErrorCause {
    ComponentOutdated,
    TokenMismatch,
    Other,
}

/// Publishes the protocol-error status. The caller has already decided that no
/// session is live; the cause rides along as machine-readable flags so no UI
/// code has to read `message`.
fn report_protocol_error(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    message: impl Into<String>,
    cause: ProtocolErrorCause,
) {
    if state.has_session() {
        return;
    }
    invalidate_validated_order_check(state);
    end_chart_profiles(state);
    publish(events, state, |status| {
        status.state = BridgeConnectionState::ProtocolError;
        status.message = Some(message.into());
        status.component_outdated = cause == ProtocolErrorCause::ComponentOutdated;
        status.token_mismatch = cause == ProtocolErrorCause::TokenMismatch;
        status.clear_session_fields();
    });
    reset_reconciliation(
        events,
        state,
        ReconciliationStatus::unavailable("bridge protocol error"),
    );
}

/// A rejection the bundled MT5 files fix: the installed EA or tick reader is
/// not the version this app requires. Marks the status so the UI can offer
/// reinstalling them; the message keeps the human-readable instructions.
pub(crate) fn protocol_error_component_outdated(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    message: impl Into<String>,
) {
    report_protocol_error(
        events,
        state,
        message,
        ProtocolErrorCause::ComponentOutdated,
    );
}

/// A rejection the setup guide fixes: the EA presented a token other than the one in
/// App settings. Marks the status so the UI can point at the guide instead of asking
/// the user to read the message.
pub(crate) fn protocol_error_token_mismatch(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    message: impl Into<String>,
) {
    report_protocol_error(events, state, message, ProtocolErrorCause::TokenMismatch);
}

pub(crate) fn protocol_error(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    message: impl Into<String>,
) {
    report_protocol_error(events, state, message, ProtocolErrorCause::Other);
}

/// Message the status carries while a restart waits for the terminal it launched:
/// nothing is wrong yet, the freshly installed advisor still has to connect.
pub(crate) const RESTARTED_TERMINAL_WAITING: &str =
    "Waiting for the restarted MetaTrader 5 to connect.";

/// Reports that a restart closed the old terminal and launched the new one, so the
/// app waits for the restarted advisor instead of keeping a refusal it can no
/// longer explain.
///
/// The `tokenMismatch`/`componentOutdated` flags describe the terminal that
/// presented them; the restart's startup preset carries the current token and the
/// files it just installed, so a refusal left behind is stale and would send the
/// user back to an install that already succeeded. Only a refusal (protocol error)
/// or a disconnect is replaced: a `connected` session is left to [`disconnect`],
/// which publishes its own status when the restart drops it, and a refusal from the
/// new terminal is published normally.
pub(crate) fn expect_restarted_terminal(events: &Arc<dyn BridgeEvents>, state: &BridgeState) {
    let awaits_terminal = {
        let status = state.status.lock().expect("bridge status mutex poisoned");
        matches!(
            status.state,
            BridgeConnectionState::Disconnected | BridgeConnectionState::ProtocolError
        )
    };
    if !awaits_terminal {
        return;
    }
    publish(events, state, |status| {
        status.state = BridgeConnectionState::Connecting;
        status.message = Some(RESTARTED_TERMINAL_WAITING.to_owned());
        status.clear_refusal_flags();
    });
}

/// Ends the current bridge session, if any, through the same teardown a lost
/// connection runs: queued commands are dropped and the in-flight one goes `unknown`.
/// A connection task that is still running notices the cleared session and closes its
/// socket.
pub(crate) fn end_current_session(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
) {
    let current = state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .clone();
    if let Some(session_id) = current {
        disconnect(events, state, adapter, &session_id);
    }
}

/// Forgets every request in flight that belongs to the session: the history
/// window, the symbol metadata and the profile requests of every open chart,
/// the queued chart feeds and watchlist, the symbol lookups, and the account,
/// portfolio and risk snapshots. The caller holds `session_work`.
pub(crate) fn clear_request_slots(state: &BridgeState) {
    for chart in state.open_charts() {
        *chart
            .pending_history
            .lock()
            .expect("history mutex poisoned") = None;
        *chart
            .expected_history
            .lock()
            .expect("history mutex poisoned") = None;
        *chart
            .pending_symbol_info
            .lock()
            .expect("symbol info mutex poisoned") = None;
        *chart
            .expected_symbol_info
            .lock()
            .expect("symbol info mutex poisoned") = None;
        clear_profile_request_slots(&chart);
    }
    *state
        .pending_chart_feed
        .lock()
        .expect("chart feed mutex poisoned") = None;
    *state
        .pending_chart_feeds
        .lock()
        .expect("chart feeds mutex poisoned") = None;
    *state
        .pending_watch_quotes
        .lock()
        .expect("watch quotes mutex poisoned") = None;
    state
        .watched_symbols
        .lock()
        .expect("watched symbols mutex poisoned")
        .clear();
    state
        .watch_daily
        .lock()
        .expect("watch daily mutex poisoned")
        .clear();
    *state
        .pending_symbol_search
        .lock()
        .expect("symbol search mutex poisoned") = None;
    *state
        .expected_symbol_search
        .lock()
        .expect("symbol search mutex poisoned") = None;
    *state.account.lock().expect("account mutex poisoned") = None;
    *state.portfolio.lock().expect("portfolio mutex poisoned") = None;
    *state.pending_risk.lock().expect("risk mutex poisoned") = None;
    *state.expected_risk.lock().expect("risk mutex poisoned") = None;
}

/// Ends the tick profile of every open chart: no controller serves the session
/// that asked for its pages any more, and no profile bar page stays queued or
/// awaited.
fn end_chart_profiles(state: &BridgeState) {
    for chart in state.open_charts() {
        chart
            .tick_controller
            .lock()
            .expect("tick controller mutex poisoned")
            .end_session();
        clear_profile_bar_slots(&chart);
    }
}

/// How a session ended: the peer went away, or it broke the protocol and the
/// status keeps the message saying how.
#[derive(Debug, Clone, Copy)]
enum SessionEnding<'a> {
    Disconnected,
    ProtocolError(&'a str),
}

pub(crate) fn disconnect(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    session_id: &str,
) {
    end_session(
        events,
        state,
        adapter,
        session_id,
        SessionEnding::Disconnected,
    );
}

pub(crate) fn protocol_error_session(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    session_id: &str,
    message: &str,
) {
    end_session(
        events,
        state,
        adapter,
        session_id,
        SessionEnding::ProtocolError(message),
    );
}

/// Ends `session_id` if it is still the live session: publishes the status,
/// drops the session token and every slot bound to it, and journals the
/// execution queue's teardown. A stale `session_id` ends nothing.
fn end_session(
    events: &Arc<dyn BridgeEvents>,
    state: &BridgeState,
    adapter: &ExecutionAdapterState,
    session_id: &str,
    ending: SessionEnding<'_>,
) {
    let _session_work = state
        .session_work
        .lock()
        .expect("session work mutex poisoned");
    if !state.is_current_session(session_id) {
        return;
    }
    let (connection_state, message) = match ending {
        SessionEnding::Disconnected => (BridgeConnectionState::Disconnected, None),
        SessionEnding::ProtocolError(message) => (
            BridgeConnectionState::ProtocolError,
            Some(message.to_owned()),
        ),
    };
    publish(events, state, |status| {
        status.state = connection_state;
        status.message = message;
        // Ending a session clears any refusal flags: version and token
        // mismatches are checked before a session exists.
        status.clear_refusal_flags();
        status.clear_session_fields();
    });
    *state
        .current_session
        .lock()
        .expect("session mutex poisoned") = None;
    // The history reader is bound to the session that just ended.
    super::clear_history_link(state);
    state
        .chart_selection
        .lock()
        .expect("chart selection mutex poisoned")
        .session_ended(matches!(ending, SessionEnding::ProtocolError(_)));
    if matches!(ending, SessionEnding::ProtocolError(_)) {
        // Session close (F-1) on a protocol refusal: the in-flight command is
        // journaled `unknown` (never retried automatically) and every queued
        // command is dropped with a `QueueDropped` journal event — never
        // replayed into a future session.
        adapter.session_closed();
    }
    reset_reconciliation(
        events,
        state,
        ReconciliationStatus::unavailable(match ending {
            SessionEnding::Disconnected => "bridge disconnected",
            SessionEnding::ProtocolError(_) => "bridge protocol error",
        }),
    );
    invalidate_validated_order_check(state);
    clear_request_slots(state);
    end_chart_profiles(state);
    clear_open_chart_quotes(state);
    if matches!(ending, SessionEnding::Disconnected) {
        // Session close (F-1) for a lost connection: the in-flight command is
        // journaled `unknown` (never retried automatically) and every queued
        // command is dropped with a `QueueDropped` journal event — never
        // replayed into a future session.
        adapter.session_closed();
    }
}

/// Drops the quote every open chart holds: a quote of the ended session says
/// nothing about the next one.
fn clear_open_chart_quotes(state: &BridgeState) {
    for chart in state.open_charts() {
        *chart.quote.lock().expect("quote mutex poisoned") = None;
    }
}
