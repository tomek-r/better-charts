//! The tick bars of the chart's tick-built intervals: the chart symbol's raw ticks, read over the
//! indicator ticks route under a reserved key whose answers never reach the frontend (see
//! `docs/protocol/bridge-v1.md`, "Indicator ticks").
//!
//! A tick chart groups hundreds of ticks into a bar, so a pane of its bars is up to a million raw
//! ticks — more than the frontend can take without freezing. The host reads those ticks itself,
//! builds the interval's bars with `trading_core::tick_bars` and publishes only the bars, one draw at
//! a time: the pane the read opens with, then the bars of each older page a scroll asks for. The read
//! sizes its windows from the rate the page before it showed, so a thousand-tick bar chart fills a
//! pane in about four pages instead of ten with half of them thrown away.
//!
//! Everything here expects the caller to hold `session_work`, which every caller already does: both
//! commands and the ticks answer all run inside that gate.

use super::{
    bridge_emit, cached_tick_size, log_warn, queue_indicator_ticks, tauri_events, BridgeEvents,
    BridgeState, IndicatorTicksRequest, TickHistorySnapshot,
};
use crate::chart_tick_read::{
    frame_page_bound, ChartTickRead, ReadStep, TickBarsDraw, TickWindow, MILLISECONDS_PER_SECOND,
};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, MutexGuard};
use tauri::State;
use trading_core::tick_bars::{priced_ticks, RangeSize, TickBar, TickGrouping};

/// The key the chart's tick read is routed under. The frontend never asks for it, and an answer under
/// it fills the chart's own read instead of being published as `indicator-ticks`.
pub(crate) const CHART_TICK_BARS_KEY: &str = "chart-tick-bars";

/// The event the bars of the chart's tick read are published on.
pub(crate) const CHART_TICK_BARS_EVENT: &str = "chart-tick-bars";

/// The most ticks one bar may group: past this an interval no longer fits a chart's ticks.
const MAX_TICKS_PER_BAR: u32 = 100_000;

/// The most seconds one bar may group: a day holds no more, and a longer block cannot be drawn.
const MAX_SECONDS_PER_BAR: u32 = 86_400;

/// The widest range a chart offers, in symbol ticks: a range bar spans at most this many of them.
const MAX_RANGE_TICKS: u32 = 10_000;

const INVALID_INTERVAL: &str = "invalid tick chart interval";
const INVALID_INSTANT: &str = "invalid tick chart instant";

/// The refusal of a range grouping the host cannot measure: a range bar is as wide as a count of the
/// symbol's tick sizes, and the host knows none for its symbol.
const RANGE_TICK_SIZE_UNKNOWN: &str = "range tick size unknown";

/// How the chart turned an interval into bars, as the frontend names it.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ChartTickGroupingInput {
    /// One bar per `count` ticks.
    Ticks { count: u32 },
    /// One bar per `count` seconds of the broker day.
    Seconds { count: u32 },
    /// One bar per span of `count` of the symbol's own tick sizes.
    Range { count: u32 },
}

impl ChartTickGroupingInput {
    /// The grouping the read builds bars with, or the refusal the chart gets for an interval it
    /// cannot draw; `tick_size` is the symbol's, which a range bar is measured in.
    fn grouping(self, tick_size: Option<Decimal>) -> Result<TickGrouping, String> {
        match self {
            Self::Ticks { count } if (1..=MAX_TICKS_PER_BAR).contains(&count) => {
                Ok(TickGrouping::Ticks(count))
            }
            Self::Seconds { count } if (1..=MAX_SECONDS_PER_BAR).contains(&count) => {
                Ok(TickGrouping::Seconds(count))
            }
            Self::Range { count } if (1..=MAX_RANGE_TICKS).contains(&count) => {
                let tick_size = tick_size.ok_or_else(range_tick_size_unknown)?;
                RangeSize::new(count, tick_size)
                    .map(TickGrouping::Range)
                    .ok_or_else(range_tick_size_unknown)
            }
            _ => Err(INVALID_INTERVAL.to_owned()),
        }
    }
}

/// The refusal a range grouping gets when the host cannot measure its symbol's tick size.
fn range_tick_size_unknown() -> String {
    RANGE_TICK_SIZE_UNKNOWN.to_owned()
}

/// The chart's tick read, bound to the symbol and interval it draws: a read of the symbol the chart
/// stopped showing never draws into the chart that replaced it.
pub(crate) struct HeldChartTickRead {
    symbol: String,
    interval: String,
    read: ChartTickRead,
}

impl HeldChartTickRead {
    /// The bars a step publishes, named with the symbol and interval the read draws, and the page it
    /// asks next.
    fn take_step(&self, step: ReadStep) -> ChartTickStep {
        ChartTickStep {
            published: step.draw.map(|draw| self.view_of(draw)),
            next: step.next.map(|window| ChartTickPage {
                symbol: self.symbol.clone(),
                window,
            }),
        }
    }

    /// The payload one draw publishes.
    fn view_of(&self, draw: TickBarsDraw) -> ChartTickBarsView {
        ChartTickBarsView {
            symbol: self.symbol.clone(),
            interval: self.interval.clone(),
            phase: draw.phase.as_str(),
            bars: draw.bars.into_iter().map(ChartTickBarView::from).collect(),
            more: draw.more,
        }
    }
}

/// One step of the chart's tick read taken out of its lock: the bars it publishes and the page it
/// asks the peer for.
struct ChartTickStep {
    published: Option<ChartTickBarsView>,
    next: Option<ChartTickPage>,
}

/// The page a read asks next, named with the symbol it reads.
struct ChartTickPage {
    symbol: String,
    window: TickWindow,
}

/// The bars one draw of the chart's tick read publishes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartTickBarsView {
    pub(crate) symbol: String,
    pub(crate) interval: String,
    /// `opening` for the pane the read filled, `older` for the page a scroll asked for, `rebuilt`
    /// for a range read's whole series after an older page.
    pub(crate) phase: &'static str,
    pub(crate) bars: Vec<ChartTickBarView>,
    /// Whether the chart may ask for older bars after these.
    pub(crate) more: bool,
}

/// One bar of a tick chart, its prices as the wire's decimal strings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartTickBarView {
    pub(crate) time_ms: i64,
    pub(crate) open: String,
    pub(crate) high: String,
    pub(crate) low: String,
    pub(crate) close: String,
    pub(crate) tick_volume: u64,
}

impl From<TickBar> for ChartTickBarView {
    fn from(bar: TickBar) -> Self {
        Self {
            time_ms: bar.time_s.saturating_mul(MILLISECONDS_PER_SECOND),
            open: bar.open.to_string(),
            high: bar.high.to_string(),
            low: bar.low.to_string(),
            close: bar.close.to_string(),
            tick_volume: bar.volume,
        }
    }
}

/// Reads `interval`'s ticks of the chart symbol and draws the bars they build, replacing the read in
/// flight: the chart shows one tick interval at a time, so the latest read wins.
///
/// Async, like the other commands that take the session gate, so the gate is never taken on the
/// thread that draws the window.
#[tauri::command]
pub(crate) async fn show_chart_tick_bars(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
    symbol: String,
    interval: String,
    grouping: ChartTickGroupingInput,
    newest_ms: i64,
) -> Result<(), String> {
    show_chart_tick_bars_inner(
        &state,
        &tauri_events(&app),
        symbol,
        interval,
        grouping,
        newest_ms,
    )
}

/// The body of [`show_chart_tick_bars`]: refuses a grouping, an instant or a symbol the chart does
/// not show, then queues the read's first window.
pub(crate) fn show_chart_tick_bars_inner(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    symbol: String,
    interval: String,
    grouping: ChartTickGroupingInput,
    newest_ms: i64,
) -> Result<(), String> {
    let grouping = grouping.grouping(cached_tick_size(state, &symbol))?;
    if newest_ms <= 0 {
        return Err(INVALID_INSTANT.to_owned());
    }
    let page_bound = page_bound(state);
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    if state
        .current_session
        .lock()
        .expect("session mutex poisoned")
        .is_none()
    {
        return Err("bridge is not connected".into());
    }
    if state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .as_deref()
        != Some(symbol.as_str())
    {
        return Err("symbol is not the chart's symbol".into());
    }
    let (read, step) = ChartTickRead::start(grouping, newest_ms, page_bound);
    let step = {
        let held = HeldChartTickRead {
            symbol,
            interval,
            read,
        };
        let step = held.take_step(step);
        *chart_tick_read(state) = Some(held);
        step
    };
    publish_step(state, events, step, page_bound);
    Ok(())
}

/// Reads one page of ticks older than the ones the chart holds, which is what a scroll past its
/// oldest bar asks for.
#[tauri::command]
pub(crate) async fn request_older_chart_tick_bars(
    app: tauri::AppHandle,
    state: State<'_, BridgeState>,
) -> Result<(), String> {
    request_older_chart_tick_bars_inner(&state, &tauri_events(&app))
}

/// The body of [`request_older_chart_tick_bars`]: queues the next page of an older walk, and draws
/// the empty older page when the walk has no window left to ask for.
pub(crate) fn request_older_chart_tick_bars_inner(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
) -> Result<(), String> {
    let page_bound = page_bound(state);
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    let step = {
        let mut read = chart_tick_read(state);
        let Some(held) = read.as_mut() else {
            return Ok(());
        };
        let step = held.read.request_older(page_bound);
        held.take_step(step)
    };
    publish_step(state, events, step, page_bound);
    Ok(())
}

/// Drops the chart's tick read: the chart stopped showing the tick interval it drew.
#[tauri::command]
pub(crate) async fn stop_chart_tick_bars(state: State<'_, BridgeState>) -> Result<(), String> {
    stop_chart_tick_bars_inner(&state)
}

/// The body of [`stop_chart_tick_bars`].
pub(crate) fn stop_chart_tick_bars_inner(state: &BridgeState) -> Result<(), String> {
    let _session_work = state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())?;
    drop_chart_tick_read(state);
    Ok(())
}

/// Folds one answered page of the chart's tick read in and answers whether `key` is its reserved key;
/// a key that is not feeds the frontend's `indicator-ticks` event instead.
pub(crate) fn accept_chart_tick_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    snapshot: &TickHistorySnapshot,
) -> bool {
    if key != CHART_TICK_BARS_KEY {
        return false;
    }
    let page_bound = page_bound(state);
    let priced = priced_ticks(&snapshot.ticks);
    let step = {
        let mut read = chart_tick_read(state);
        let Some(held) = read.as_mut() else {
            return true;
        };
        if held.symbol != snapshot.symbol {
            // A page of the symbol the chart stopped showing: its read is gone with it.
            return true;
        }
        let step = held.read.accept_page(
            snapshot.from_ms,
            snapshot.to_ms,
            snapshot.complete,
            snapshot.ticks.len(),
            &priced,
            page_bound,
        );
        held.take_step(step)
    };
    publish_step(state, events, step, page_bound);
    true
}

/// Ends the chart's tick read where it stands, because the peer could not answer one of its pages,
/// and answers whether `key` is its reserved key. The read publishes the bars it holds, so the chart
/// keeps them.
pub(crate) fn abandon_chart_tick_read(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
) -> bool {
    if key != CHART_TICK_BARS_KEY {
        return false;
    }
    let page_bound = page_bound(state);
    let step = {
        let mut read = chart_tick_read(state);
        let Some(held) = read.as_mut() else {
            return true;
        };
        let step = held.read.abandon();
        held.take_step(step)
    };
    publish_step(state, events, step, page_bound);
    true
}

/// Forgets the chart's tick read: another session or chart symbol computes from here.
pub(crate) fn drop_chart_tick_read(state: &BridgeState) {
    *chart_tick_read(state) = None;
}

/// Publishes the bars one step draws and queues the page it asks next, with no read locked: the
/// chart hears its bars before the wire hears the next window.
fn publish_step(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    step: ChartTickStep,
    page_bound: u32,
) {
    if let Some(view) = step.published {
        bridge_emit(events, CHART_TICK_BARS_EVENT, view);
    }
    if let Some(page) = step.next {
        queue_page(state, page, page_bound);
    }
}

/// Queues one page of the chart's tick read on the indicator ticks route.
fn queue_page(state: &BridgeState, page: ChartTickPage, page_bound: u32) {
    let window = page.window;
    let request = IndicatorTicksRequest::build(
        CHART_TICK_BARS_KEY.to_owned(),
        page.symbol,
        window.from_ms,
        window.to_ms,
        window.max_ticks,
        page_bound,
    );
    match request {
        Ok(request) => queue_indicator_ticks(state, request),
        Err(error) => log_warn(&format!(
            "chart tick bars {}..{} were not asked for: {error}",
            window.from_ms, window.to_ms
        )),
    }
}

/// The chart's tick read slot: the single place naming the poisoned-mutex expectation.
fn chart_tick_read(state: &BridgeState) -> MutexGuard<'_, Option<HeldChartTickRead>> {
    state
        .chart_tick_read
        .lock()
        .expect("chart tick read mutex poisoned")
}

/// The largest raw tick page the read asks for: what the connected EA accepts, and no more than one
/// frame carries, so no page is cut and read again.
fn page_bound(state: &BridgeState) -> u32 {
    let limits = state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned");
    frame_page_bound(limits.max_ticks_per_page, limits.max_frame_bytes)
}
