//! The Tauri command the chart turns its footprint on and off with.

use super::{apply, ChartFootprintRequest};
use crate::bridge::state::{tauri_events, BridgeState};
use tauri::State;

/// Turns the footprint of the open chart `chart_id` names on with `settings`, or off with `null`;
/// `None` asks for the active chart.
///
/// Turning it on starts the window's tick read too, which publishes `chart-footprint` when it
/// finishes, and also publishes the tick chart's footprints when a tick interval is drawn. A request
/// the host cannot publish is refused as its reason, so the chart never shows rows the host would
/// not compute.
///
/// Async so the session gate the read needs is never taken on the thread that draws the window.
#[tauri::command]
pub(crate) async fn set_chart_footprint<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    settings: Option<ChartFootprintRequest>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    apply(&chart, &tauri_events(&app), settings)
}
