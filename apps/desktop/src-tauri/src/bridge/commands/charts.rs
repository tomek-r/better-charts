//! The open-chart surface: shows the open charts and switches the active one.

use super::super::chart_registry::ChartId;
use super::super::{
    chart_feed, clear_active_symbol_state, follows_every_chart, invalidate_validated_order_check,
    queue_chart_feed, read_stored_window, remember_shown_window, session_gate, BridgeState,
    ChartEvent, TickProfileCancelledView,
};
use super::apply_active_window_selection;
use super::market::cancel_tick_profile_locked;
use tauri::{Emitter, State};

/// Shows `chart_ids` and makes `active_chart_id` the active chart, emitting
/// `tick-profile-cancelled` when the new active chart drops the tick profile
/// load the previous chart showed.
///
/// An EA that follows one feed is queued the active chart's window; one that
/// follows several is queued the list of every open chart's feed. The order
/// queue, the journal, the dispatch gates, reconciliation, the account and
/// commands already submitted are untouched.
#[tauri::command]
pub(crate) fn show_charts(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    chart_ids: Vec<String>,
    active_chart_id: String,
) -> Result<(), String> {
    if let Some(cancelled) = show_charts_inner(&state, chart_ids, active_chart_id)? {
        let chart = state.active_chart();
        let _ = app.emit("tick-profile-cancelled", ChartEvent::new(&chart, cancelled));
    }
    Ok(())
}

/// Shows `chart_ids` and switches the active chart to `active_chart_id`.
/// Returns the tick profile the switch had to drop, so the caller can tell the
/// frontend it was cancelled. Every chart the list no longer shows has its
/// profile load cancelled too. A refused request changes nothing.
///
/// The order queue, the journal, the dispatch gates, reconciliation, the
/// account and commands already submitted are not touched.
pub(crate) fn show_charts_inner(
    state: &BridgeState,
    chart_ids: Vec<String>,
    active_chart_id: String,
) -> Result<Option<TickProfileCancelledView>, String> {
    let ids = chart_ids
        .iter()
        .map(|id| ChartId::parse(id))
        .collect::<Result<Vec<_>, _>>()?;
    let active = ChartId::parse(&active_chart_id)?;
    let _session_work = session_gate(state)?;
    let open_charts = state.open_charts();
    let changed = {
        let mut charts = state.charts.lock().expect("chart registry mutex poisoned");
        let previous = charts.active().clone();
        charts.show(ids.clone(), active)?;
        previous.ne(charts.active())
    };
    cancel_closed_chart_profiles(&open_charts, &ids);
    if follows_every_chart(state) {
        if !changed {
            queue_live_chart_feeds(state);
            return Ok(None);
        }
        return Ok(switch_charts_following_every_chart(state));
    }
    if !changed {
        return Ok(None);
    }
    let chart = state.active_chart();
    let selected_symbol = selected_symbol(&chart);
    clear_active_symbol_state(&chart);
    clear_active_risk_state(&chart);
    let session_live = chart.has_session();
    if session_live {
        queue_chart_feed(&chart);
    } else {
        *state
            .pending_chart_feed
            .lock()
            .expect("chart feed mutex poisoned") = None;
    }
    if let Some(feed) = chart_feed(&chart).filter(|_| session_live) {
        remember_shown_window(&chart, &feed.symbol, &feed.timeframe);
    }
    let cancelled = match (session_live, selected_symbol.as_deref()) {
        (true, Some(symbol)) => apply_active_window_selection(&chart, symbol),
        _ => None,
    };
    read_stored_window(&chart);
    state.wake_outbound();
    Ok(cancelled)
}

/// Queues the list of every open chart's feed while a session is live, so a
/// chart that closed drops out of the list even when the active chart stays.
fn queue_live_chart_feeds(state: &BridgeState) {
    let chart = state.active_chart();
    if !chart.has_session() {
        return;
    }
    queue_chart_feed(&chart);
    state.wake_outbound();
}

/// Switches the active chart for an EA that follows every open chart's feed:
/// the checked order and risk state of the previous chart are dropped, while
/// the newly active chart keeps its own live ticks and quote because its feed
/// never stopped.
fn switch_charts_following_every_chart(state: &BridgeState) -> Option<TickProfileCancelledView> {
    let chart = state.active_chart();
    let selected_symbol = selected_symbol(&chart);
    invalidate_validated_order_check(state);
    clear_active_risk_state(&chart);
    let session_live = chart.has_session();
    if session_live {
        queue_chart_feed(&chart);
        if let Some(feed) = chart_feed(&chart) {
            remember_shown_window(&chart, &feed.symbol, &feed.timeframe);
        }
    }
    let cancelled = match (session_live, selected_symbol.as_deref()) {
        (true, Some(symbol)) => apply_active_window_selection(&chart, symbol),
        _ => None,
    };
    read_stored_window(&chart);
    state.wake_outbound();
    cancelled
}

/// Cancels the profile load of every open chart the new list closes: a closed
/// chart has nobody waiting for its cancellation view, so it is dropped.
fn cancel_closed_chart_profiles(open_charts: &[BridgeState], kept_ids: &[ChartId]) {
    for chart in open_charts {
        if !kept_ids.contains(&chart.chart_id) {
            cancel_tick_profile_locked(chart);
        }
    }
}

/// The symbol the chart selected: the window it queued or awaits, else the
/// symbol its market shows.
fn selected_symbol(chart: &BridgeState) -> Option<String> {
    let pending = {
        let slot = chart
            .pending_history
            .lock()
            .expect("history mutex poisoned");
        slot.as_ref().map(|request| request.symbol.clone())
    };
    let awaited = {
        let slot = chart
            .expected_history
            .lock()
            .expect("history mutex poisoned");
        slot.as_ref().map(|(_, request)| request.symbol.clone())
    };
    pending.or(awaited).or_else(|| {
        chart
            .market
            .lock()
            .expect("market mutex poisoned")
            .symbol
            .clone()
    })
}

/// Drops the risk preview and quote state a previous chart or symbol produced:
/// a preview or check made for one chart never counts for another, even when
/// both show the same symbol.
fn clear_active_risk_state(chart: &BridgeState) {
    *chart.pending_risk.lock().expect("risk mutex poisoned") = None;
    *chart.expected_risk.lock().expect("risk mutex poisoned") = None;
    *chart
        .last_risk_quote
        .lock()
        .expect("risk quote mutex poisoned") = None;
}
