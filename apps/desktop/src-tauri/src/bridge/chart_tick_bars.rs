//! The tick bars of the chart's tick-built intervals: the chart symbol's raw ticks, read over the
//! indicator ticks route under a reserved key whose answers never reach the frontend (see
//! `docs/protocol/bridge-v1.md`, "Indicator ticks").
//!
//! A tick chart groups hundreds of ticks into a bar, so a pane of its bars is up to a million raw
//! ticks — more than the frontend can take without freezing. The host reads those ticks itself,
//! builds the interval's bars with `trading_core::tick_bars` and publishes only the bars, one draw at
//! a time: the bars the chart shows at once, then the bars of each older page a scroll asks for. An
//! opening draws after at most a few small pages with the bars it holds, and the rest of its pane
//! loads one screen per scroll. The read sizes its windows from the rate the page before it showed, so
//! a thousand-tick bar chart fills its pane in about four pages instead of ten with half of them
//! thrown away, and no page of it asks for more ticks than MT5 reads quickly.
//!
//! A pane that drew then follows the feed: every accepted quote of the chart symbol asks the read for
//! the ticks after the ones it took, and the bars those ticks change publish as a live draw on the
//! same event. The interval the chart showed before keeps that live tail while its bars stay on
//! screen, until the read that replaced it draws its own opening.
//!
//! Every open chart owns its reads, and every event names the chart it is drawn for: a chart in the
//! background keeps drawing its own tick interval, and a switch of the active chart drops nothing.
//!
//! Everything here expects the caller to hold `session_work`, which every caller already does: both
//! commands and the ticks answer all run inside that gate.

use super::footprint_ticks::{drop_footprint_feed, footprint_needed, quote_read_end_ms};
use super::indicator_slots::KeyedRoute;
use super::state::ChartTickReads;
use super::{
    bridge_emit, cached_price_basis, cached_quote_schedule, cached_tick_size, log_warn,
    queue_tick_page, session_gate, tauri_events, ticks_slots, BridgeEvents, BridgeState,
    IndicatorTicksRequest, OutboundSlot, TickHistorySnapshot,
};
use crate::chart_footprint::events::{
    FootprintChart, CHART_FOOTPRINT_CLOSED_EVENT, CHART_FOOTPRINT_EVENT,
    CHART_FOOTPRINT_FORMING_EVENT,
};
use crate::chart_footprint::tick_bars::{
    ClosedBarsChange, TickBarFootprintEvents, TickBarFootprints,
};
use crate::chart_tick_read::{
    chart_read_page_bound, frame_page_bound, open_ms_of, ChartTickRead, ReadStep, TickBarsDraw,
    TickWindow, MAX_PANE_BARS,
};
use crate::tick_store::PricedTickPage;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, MutexGuard};
use tauri::State;
use trading_core::footprint::{footprint_trade, FootprintSettings, TradeRule, TradeWeighting};
use trading_core::protocol::PriceBasis;
use trading_core::tick_bars::{priced_ticks, PricedTick, RangeSize, TickBar, TickGrouping};

/// The key the chart's tick read is routed under. The frontend never asks for it, and an answer under
/// it fills the chart's own read instead of being published as `indicator-ticks`.
pub(crate) const CHART_TICK_BARS_KEY: &str = "chart-tick-bars";

/// The key the live tail's pages are routed under: apart from the read's own walk, so neither
/// replaces the other's answer.
pub(crate) const CHART_TICK_BARS_LIVE_KEY: &str = "chart-tick-bars-live";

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

/// The refusal of a pane of bars no chart shows: a chart draws one bar at least, and no more than a
/// pane holds.
const INVALID_PANE_BARS: &str = "invalid tick chart pane bars";

/// The refusal of a scroll of no older bars: a chart misses at least one bar before the ones it
/// draws.
const INVALID_OLDER_BARS: &str = "invalid tick chart older bars";

/// The refusal of a range grouping the host cannot measure: a range bar is as wide as a count of the
/// symbol's tick sizes, and the host knows none for its symbol.
const RANGE_TICK_SIZE_UNKNOWN: &str = "range tick size unknown";

/// What a stalled live tail tells the log once: a hole it cannot read across keeps its bars where
/// they are until the chart shows the interval again.
const LIVE_STALLED_MESSAGE: &str =
    "the live bars stop following the feed until the interval is shown again";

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

/// The bars the chart shows at once, or the refusal of a count no chart shows: absent reads a pane's
/// worth.
fn pane_bars_of(pane_bars: Option<u32>) -> Result<usize, String> {
    let Some(pane_bars) = pane_bars else {
        return Ok(MAX_PANE_BARS);
    };
    let pane_bars = usize::try_from(pane_bars).map_err(|_| INVALID_PANE_BARS.to_owned())?;
    if (1..=MAX_PANE_BARS).contains(&pane_bars) {
        return Ok(pane_bars);
    }
    Err(INVALID_PANE_BARS.to_owned())
}

/// The bars a scroll reads before the ones the chart draws, or the refusal of none: absent leaves the
/// read's own pane of bars.
fn older_bars_of(older_bars: Option<u32>) -> Result<Option<usize>, String> {
    let Some(older_bars) = older_bars else {
        return Ok(None);
    };
    let older_bars = usize::try_from(older_bars).map_err(|_| INVALID_OLDER_BARS.to_owned())?;
    if older_bars == 0 {
        return Err(INVALID_OLDER_BARS.to_owned());
    }
    Ok(Some(older_bars))
}

/// The chart's tick read, bound to the symbol and interval it draws: a read of the symbol the chart
/// stopped showing never draws into the chart that replaced it.
pub(crate) struct HeldChartTickRead {
    symbol: String,
    interval: String,
    /// The price this read's bars and footprint trades are built from, held from the moment the read
    /// started: a mirror that changes mid-read never reprices the bars already on screen.
    basis: PriceBasis,
    read: ChartTickRead,
    /// The footprints the draws fed; empty while a range read's chart shows no footprint, which
    /// keeps its trades in no bar and rebuilds them from the ticks it holds when the footprint turns
    /// on.
    pub(crate) footprints: TickBarFootprints,
}

impl HeldChartTickRead {
    /// The bars a step publishes, named with the open chart, the symbol and the interval the read
    /// draws, the footprint events of the draw it holds, and the page it asks next. Every draw feeds
    /// the footprints first, even while the chart footprint is off, so turning it on later finds the
    /// bars already drawn — except a range read's, which keeps no trade per tick while the footprint
    /// is off and rebuilds its series when the footprint turns on.
    fn take_step(&mut self, state: &BridgeState, step: ReadStep) -> ChartTickStep {
        let ReadStep { draw, next } = step;
        let (published, footprints) = match draw {
            Some(mut draw) => {
                let footprints = self.footprint_events(state, &mut draw);
                (Some(self.view_of(state, draw)), footprints)
            }
            None => (None, TickBarFootprintEvents::default()),
        };
        ChartTickStep {
            published,
            footprints,
            next: next.map(|window| ChartTickPage {
                symbol: self.symbol.clone(),
                window,
            }),
        }
    }

    /// Folds `draw` into the footprints and names the events to publish for it: the closed bars'
    /// window when the draw replaced every bar or the chart cannot merge the bars it finished into the
    /// window it holds, those finished bars when it can, and the forming bar when the draw holds bars.
    /// Nothing while the footprint is off, the symbol has no tick size, or no settings stand.
    fn footprint_events(
        &mut self,
        state: &BridgeState,
        draw: &mut TickBarsDraw,
    ) -> TickBarFootprintEvents {
        let closed_change = if self.stores_draw_trades(state) {
            self.footprints.apply_draw(draw)
        } else {
            // A range read whose footprint is off carries no trade to store, so nothing of this draw
            // is kept: the ticks the read holds rebuild the series' footprints when the footprint
            // turns on.
            self.footprints = TickBarFootprints::default();
            ClosedBarsChange::Replaced
        };
        let Some((chart, settings)) = self.footprint_chart_settings(state) else {
            return TickBarFootprintEvents::default();
        };
        let mut events = self
            .footprints
            .closed_bars_events(&closed_change, &chart, &settings);
        events.forming =
            (!draw.bars.is_empty()).then(|| self.footprints.forming_event(&chart, &settings));
        events
    }

    /// Whether `draw`'s trades are stored at all: every draw of a read that draws other bars than a
    /// range read's is stored, even while the footprint is off, so turning it on later finds the bars
    /// already drawn, while a range read whose footprint is off keeps no trade per tick — the ticks
    /// it holds rebuild the series' footprints when the footprint turns on.
    fn stores_draw_trades(&self, state: &BridgeState) -> bool {
        crate::chart_footprint::is_on(state) || !self.read.is_range()
    }

    /// Rebuilds the footprints of a range read that kept no trades of its own, so a chart that turned
    /// its footprint on after the read drew finds the closed bars' window and the forming bar alike;
    /// answers whether the footprints now hold trades. Every other read's draws fed them already,
    /// even while the footprint was off.
    fn load_range_footprints(&mut self, state: &BridgeState) -> bool {
        if !crate::chart_footprint::is_on(state) {
            return false;
        }
        let Some(mut draw) = self.read.rebuild_range_footprint_draw() else {
            return false;
        };
        self.footprints.apply_draw(&mut draw);
        !self.footprints.is_empty()
    }

    /// Keeps the read's collecting of trades in step with whether the chart shows a footprint, which
    /// is the only reader of them: a range read whose chart shows none keeps no trade per tick.
    fn sync_trade_collecting(&mut self, state: &BridgeState) {
        self.read
            .set_collect_trades(crate::chart_footprint::is_on(state));
    }

    /// The chart the footprint events name — the open chart, this read's symbol, its interval as the
    /// timeframe, and the symbol's tick size — with the settings over the finished bars drawn so far,
    /// or over the read's own range span while it draws range bars; `None` while the chart footprint
    /// is off or either is unknown. Every open chart owns its footprint, so the chart's own bars
    /// publish their events.
    fn footprint_chart_settings(
        &self,
        state: &BridgeState,
    ) -> Option<(FootprintChart, FootprintSettings)> {
        if !crate::chart_footprint::is_on(state) {
            return None;
        }
        let mintick = crate::chart_footprint::mintick_of(state, &self.symbol)?;
        let basis = match self.read.range_span() {
            Some(span) => crate::chart_footprint::AutoRowBasis::FixedBarSpan(span),
            None => {
                let ranges = self.footprints.row_basis();
                crate::chart_footprint::AutoRowBasis::FinishedBars(ranges)
            }
        };
        let settings = crate::chart_footprint::tick_bar_settings(state, basis, mintick)?;
        Some((
            FootprintChart {
                chart_id: state.chart_id.as_str().to_owned(),
                symbol: self.symbol.clone(),
                timeframe: self.interval.clone(),
                mintick,
            },
            settings,
        ))
    }

    /// The payload one draw publishes.
    fn view_of(&self, state: &BridgeState, draw: TickBarsDraw) -> ChartTickBarsView {
        ChartTickBarsView {
            chart_id: state.chart_id.as_str().to_owned(),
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
    footprints: TickBarFootprintEvents,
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
    /// The open chart the event belongs to.
    pub(crate) chart_id: String,
    pub(crate) symbol: String,
    pub(crate) interval: String,
    /// `opening` for the pane the read filled, `older` for the page a scroll asked for, `rebuilt`
    /// for a range read's whole series after an older page, `live` for the bars a quote's ticks
    /// changed.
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
            time_ms: open_ms_of(&bar),
            open: bar.open.to_string(),
            high: bar.high.to_string(),
            low: bar.low.to_string(),
            close: bar.close.to_string(),
            tick_volume: bar.volume,
        }
    }
}

/// Reads `interval`'s ticks of the chart symbol and draws the bars they build, replacing the read in
/// flight: the chart shows one tick interval at a time, so the latest read wins. The interval it drew
/// before is kept until this read's opening lands, because the chart keeps drawing that one's bars
/// until then. `price_basis` is the chart's own choice of the price those bars and their footprint
/// trades are built from; `None` follows the price MT5 builds the mirrored symbol's bars from.
/// `pane_bars` is the bars the chart shows at once, which its opening reads and draws; `None` reads a
/// pane's worth. `chart_id` names the open chart the read belongs to; `None` asks for the active one.
///
/// Nothing is published here: an opening read draws no bar until its first page answers, so it only
/// queues that window and returns, and every draw of its bars comes from a page's own answer.
///
/// Async, like the other commands that take the session gate, so the gate is never taken on the
/// thread that draws the window.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn show_chart_tick_bars(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    symbol: String,
    interval: String,
    grouping: ChartTickGroupingInput,
    price_basis: Option<PriceBasis>,
    pane_bars: Option<u32>,
    newest_ms: i64,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    show_chart_tick_bars_inner(
        &chart,
        symbol,
        interval,
        grouping,
        price_basis,
        pane_bars,
        newest_ms,
    )
}

/// The body of [`show_chart_tick_bars`]: refuses a grouping, an instant, a pane of bars or a symbol the
/// chart does not show, then queues the read's first window.
pub(crate) fn show_chart_tick_bars_inner(
    state: &BridgeState,
    symbol: String,
    interval: String,
    grouping: ChartTickGroupingInput,
    price_basis: Option<PriceBasis>,
    pane_bars: Option<u32>,
    newest_ms: i64,
) -> Result<(), String> {
    let pane_bars = pane_bars_of(pane_bars)?;
    let grouping = grouping.grouping(cached_tick_size(state, &symbol))?;
    if newest_ms <= 0 {
        return Err(INVALID_INSTANT.to_owned());
    }
    let page_bound = page_bound(state);
    let _gate = session_gate(state)?;
    if !state.has_session() {
        return Err("bridge is not connected".into());
    }
    if chart_symbol(state).as_deref() != Some(symbol.as_str()) {
        return Err("symbol is not the chart's symbol".into());
    }
    let basis = price_basis.unwrap_or_else(|| cached_price_basis(state, &symbol));
    let schedule = cached_quote_schedule(state, &symbol);
    let (read, step) = ChartTickRead::start(grouping, schedule, newest_ms, page_bound, pane_bars);
    let step = {
        let mut held = HeldChartTickRead {
            symbol,
            interval,
            basis,
            read,
            footprints: TickBarFootprints::default(),
        };
        held.sync_trade_collecting(state);
        let step = held.take_step(state, step);
        let mut slot = chart_tick_reads(state);
        let outgoing = outgoing_read(slot.take(), &held);
        *slot = Some(ChartTickReads {
            current: held,
            outgoing,
        });
        step
    };
    queue_step_page(state, CHART_TICK_BARS_KEY, step.next, page_bound);
    Ok(())
}

/// Reads the ticks older than the ones the chart holds, which is what a scroll past its oldest bar
/// asks for: `older_bars` names the bars the chart misses before the ones it draws, and `None` reads
/// the read's own pane of bars. `chart_id` names the open chart that scrolled; `None` asks for the
/// active one.
#[tauri::command]
pub(crate) async fn request_older_chart_tick_bars<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
    older_bars: Option<u32>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    request_older_chart_tick_bars_inner(&chart, &tauri_events(&app), older_bars)
}

/// The body of [`request_older_chart_tick_bars`]: refuses a scroll of no older bars, then queues the
/// next page of an older walk, and draws the empty older page when the walk has no window left to
/// ask for.
pub(crate) fn request_older_chart_tick_bars_inner(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    older_bars: Option<u32>,
) -> Result<(), String> {
    let older_bars = older_bars_of(older_bars)?;
    let page_bound = page_bound(state);
    let _gate = session_gate(state)?;
    let step = {
        let mut slot = chart_tick_reads(state);
        let Some(reads) = slot.as_mut() else {
            return Ok(());
        };
        let older_bars = match older_bars {
            Some(older_bars) => older_bars,
            None => reads.current.read.pane_bars(),
        };
        reads.current.sync_trade_collecting(state);
        let step = reads.current.read.request_older(older_bars, page_bound);
        reads.current.take_step(state, step)
    };
    publish_step(state, events, CHART_TICK_BARS_KEY, step, page_bound);
    Ok(())
}

/// Drops the chart's tick read: the chart stopped showing the tick interval it drew. `chart_id`
/// names the open chart that stopped; `None` asks for the active one, and the other open charts keep
/// their reads.
#[tauri::command]
pub(crate) async fn stop_chart_tick_bars(
    state: State<'_, BridgeState>,
    chart_id: Option<String>,
) -> Result<(), String> {
    let chart = state.for_chart(chart_id.as_deref())?;
    stop_chart_tick_bars_inner(&chart)
}

/// The body of [`stop_chart_tick_bars`]: drops the chart's tick read, and reads the stored window
/// again when dropping it makes the MT5 window's ticks needed once more, as a chart that drew a
/// tick-built series now reads its MT5 timeframe's bars again. Nothing is read when they were needed
/// already.
pub(crate) fn stop_chart_tick_bars_inner(state: &BridgeState) -> Result<(), String> {
    let _gate = session_gate(state)?;
    let needed_before = footprint_needed(state);
    drop_chart_tick_read(state);
    if !needed_before && footprint_needed(state) {
        super::accept::read_stored_window(state);
    }
    Ok(())
}

/// Asks the chart's read for the ticks after the ones it took, because a quote of its symbol says
/// the feed reached `quote_time_ms`: the window is queued under the live tail's key, with no read
/// locked. Nothing publishes here — the live draw comes with the page's answer. The caller names the
/// chart whose quote it accepted, which is the active chart.
pub(crate) fn follow_chart_tick_quote(state: &BridgeState, quote_time_ms: i64) {
    let Some(symbol) = chart_symbol(state) else {
        return;
    };
    let page_bound = page_bound(state);
    let read_end_ms = quote_read_end_ms(state, quote_time_ms);
    let window = {
        let mut slot = chart_tick_reads(state);
        let Some(reads) = slot.as_mut() else {
            return;
        };
        let held = live_read(reads);
        if held.symbol != symbol {
            return;
        }
        held.read.follow_quote(read_end_ms, page_bound)
    };
    let Some(window) = window else {
        return;
    };
    queue_page(
        state,
        CHART_TICK_BARS_LIVE_KEY,
        ChartTickPage { symbol, window },
        page_bound,
    );
}

/// The oldest instant the chart's tick tail may still ask for, while a read holds one; `None` with no
/// chart read, or a read whose tail follows nothing.
pub(crate) fn chart_tick_live_edge(state: &BridgeState) -> Option<i64> {
    let mut slot = chart_tick_reads(state);
    let reads = slot.as_mut()?;
    live_read(reads).read.live_edge_ms()
}

/// Folds one answered page of the chart's tick read in and answers whether `key` is one of its
/// reserved keys; a key that is neither feeds the frontend's `indicator-ticks` event instead.
pub(crate) fn accept_chart_tick_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    snapshot: &TickHistorySnapshot,
) -> bool {
    if key == CHART_TICK_BARS_KEY {
        accept_walk_page(state, events, snapshot);
        return true;
    }
    if key == CHART_TICK_BARS_LIVE_KEY {
        accept_live_tail_page(state, events, snapshot);
        return true;
    }
    false
}

/// The footprint rule the stored ticks of `slot`'s page are priced and traded for, or `None` when the
/// read must take the raw ticks the EA sends.
///
/// Only the chart's own walk page qualifies: a feed-following read and a counted page never come from
/// the store. Every chart that awaits the page must be waiting for that walk key and must have a walk
/// read of the page's symbol, and all of them must read the symbol under the same price basis and
/// trade weighting, so one decoded page is the very page each of them would have built from the wire
/// ticks.
pub(crate) fn stored_priced_rule(
    state: &BridgeState,
    slot: &OutboundSlot<IndicatorTicksRequest>,
) -> Option<TradeRule> {
    if slot.request.key != CHART_TICK_BARS_KEY
        || slot.request.follows_feed()
        || slot.request.footprint_counts.is_some()
    {
        return None;
    }
    let mut rule: Option<TradeRule> = None;
    for chart in state.open_charts() {
        let (awaits, walk_key_only) = {
            let slots = ticks_slots(&chart);
            let mut awaits = false;
            let mut walk_key_only = true;
            for request in slots.awaited_requests(&slot.request_id) {
                awaits = true;
                walk_key_only &= request.key == CHART_TICK_BARS_KEY;
            }
            (awaits, walk_key_only)
        };
        if !awaits {
            continue;
        }
        if !walk_key_only {
            return None;
        }
        let basis = {
            let read_slot = chart_tick_reads(&chart);
            let reads = read_slot.as_ref()?;
            let held = &reads.current;
            if held.symbol.as_str() != slot.request.page.symbol.as_str() {
                return None;
            }
            held.basis
        };
        let chart_rule = TradeRule {
            basis,
            weighting: tick_trade_weighting(&chart),
        };
        match rule {
            Some(agreed) if agreed != chart_rule => return None,
            _ => rule = Some(chart_rule),
        }
    }
    rule
}

/// Folds one answered page of the read's own walk in: the bars it builds publish, and the page it
/// asks next is queued under the same key. An opening draw hands the chart over to this read, so the
/// read it replaced is dropped.
fn accept_walk_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickHistorySnapshot,
) {
    let weighting = tick_trade_weighting(state);
    let folded = fold_chart_tick_page(
        state,
        snapshot.symbol.as_str(),
        walk_read,
        |held, page_bound| {
            let priced = chart_priced_ticks(snapshot, weighting, held.basis);
            held.sync_trade_collecting(state);
            let step = held.read.accept_page(
                snapshot.from_ms,
                snapshot.to_ms,
                snapshot.complete,
                snapshot.ticks.len(),
                &priced,
                page_bound,
            );
            held.take_step(state, step)
        },
    );
    publish_walk_step(state, events, folded);
}

/// Folds one answered page of stored priced ticks into the read's own walk: the store priced and
/// traded every tick already, so the read parses no price or volume back out of wire text.
pub(crate) fn accept_walk_page_priced(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    page: &PricedTickPage,
) {
    let folded = fold_chart_tick_page(
        state,
        page.symbol.as_str(),
        walk_read,
        |held, page_bound| {
            held.sync_trade_collecting(state);
            let step = held.read.accept_page(
                page.from_ms,
                page.to_ms,
                page.complete,
                page.answered_ticks,
                &page.priced,
                page_bound,
            );
            held.take_step(state, step)
        },
    );
    publish_walk_step(state, events, folded);
}

/// Publishes the step a walk page folded in: an opening draw hands the chart over to this read, so
/// the read it replaced is dropped, and the live buffer keeps only the ticks its tail still asks for.
fn publish_walk_step(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    folded: Option<(ChartTickStep, u32)>,
) {
    let Some((step, page_bound)) = folded else {
        return;
    };
    forget_outgoing_once_drawn(state);
    if step
        .published
        .as_ref()
        .is_some_and(|view| view.phase == "opening")
    {
        super::retain_live_reads(state);
    }
    publish_step(state, events, CHART_TICK_BARS_KEY, step, page_bound);
    drop_window_feed_when_ticks_serve_nobody(state);
}

/// Folds one answered page of the live tail in: the bars its ticks changed publish as a live draw, and
/// the window it asks next is queued under the live key.
fn accept_live_tail_page(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    snapshot: &TickHistorySnapshot,
) {
    let weighting = tick_trade_weighting(state);
    let newest_answered_ms = snapshot.ticks.last().map(|tick| tick.time_ms);
    let folded = fold_chart_tick_page(
        state,
        snapshot.symbol.as_str(),
        live_read,
        |held, page_bound| {
            let priced = chart_priced_ticks(snapshot, weighting, held.basis);
            held.sync_trade_collecting(state);
            let live = held.read.accept_live_page(
                snapshot.from_ms,
                snapshot.to_ms,
                snapshot.complete,
                newest_answered_ms,
                &priced,
                page_bound,
            );
            let step = held.take_step(
                state,
                ReadStep {
                    draw: live.draw,
                    next: live.next,
                },
            );
            (step, live.stalled)
        },
    );
    let Some(((step, stalled), page_bound)) = folded else {
        return;
    };
    if stalled {
        log_warn(&format!(
            "chart tick bars {} live tail stalled at {}..{}: {LIVE_STALLED_MESSAGE}",
            snapshot.symbol, snapshot.from_ms, snapshot.to_ms
        ));
    }
    // The live page moved the read's tail, so the stream keeps only the ticks its readers still ask
    // for.
    super::retain_live_reads(state);
    publish_step(state, events, CHART_TICK_BARS_LIVE_KEY, step, page_bound);
}

/// Folds a page of `symbol` into the read `pick` names with `fold`, and names the page bound the
/// fold used; `None` when no chart holds a read or the page is of another symbol.
fn fold_chart_tick_page<T>(
    state: &BridgeState,
    symbol: &str,
    pick: fn(&mut ChartTickReads) -> &mut HeldChartTickRead,
    fold: impl FnOnce(&mut HeldChartTickRead, u32) -> T,
) -> Option<(T, u32)> {
    let page_bound = page_bound(state);
    let mut slot = chart_tick_reads(state);
    let held = pick(slot.as_mut()?);
    if held.symbol.as_str() != symbol {
        // A page of the symbol the chart stopped showing: its read is gone with it.
        return None;
    }
    Some((fold(held, page_bound), page_bound))
}

/// Ends the read whose pages the peer cannot answer where it stands, and answers whether `key` is one
/// of the chart's reserved keys. A page of the walk ends the read the chart shows with the bars it
/// holds, so the chart keeps them; a live page is only forgotten, so the tick tail asks its window
/// again on the next quote.
pub(crate) fn abandon_chart_tick_read(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
) -> bool {
    if key == CHART_TICK_BARS_LIVE_KEY {
        forget_live_page(state);
        return true;
    }
    if key != CHART_TICK_BARS_KEY {
        return false;
    }
    let page_bound = page_bound(state);
    let step = {
        let mut slot = chart_tick_reads(state);
        let Some(reads) = slot.as_mut() else {
            return true;
        };
        reads.current.sync_trade_collecting(state);
        let step = reads.current.read.abandon();
        reads.current.take_step(state, step)
    };
    forget_outgoing_once_drawn(state);
    publish_step(state, events, CHART_TICK_BARS_KEY, step, page_bound);
    drop_window_feed_when_ticks_serve_nobody(state);
    true
}

/// Forgets the live page in flight: no tick is taken from it, so the next quote asks its window
/// again.
fn forget_live_page(state: &BridgeState) {
    let mut slot = chart_tick_reads(state);
    let Some(reads) = slot.as_mut() else {
        return;
    };
    live_read(reads).read.abandon_live();
}

/// Forgets the tick reads of the chart the handle works on: another session or another symbol of
/// that chart computes from here, and the other open charts keep their reads.
pub(crate) fn drop_chart_tick_read(state: &BridgeState) {
    *chart_tick_reads(state) = None;
}

/// Whether the chart draws a tick-built series: its current read has drawn its opening, or the read
/// the chart drew before still stands on screen until the new one draws.
pub(crate) fn draws_tick_bars(state: &BridgeState) -> bool {
    let slot = chart_tick_reads(state);
    slot.as_ref().is_some_and(|reads| {
        reads.current.read.has_drawn()
            || reads
                .outgoing
                .as_ref()
                .is_some_and(|outgoing| outgoing.read.has_drawn())
    })
}

/// Publishes the bars one step draws and queues the page it asks next, with no read locked: the
/// chart hears its bars before the wire hears the next window. The footprint events of the step go
/// out with its bars: the closed bars' window, then the bars a draw finished, then the forming bar.
fn publish_step(
    state: &BridgeState,
    events: &Arc<dyn BridgeEvents>,
    key: &str,
    step: ChartTickStep,
    page_bound: u32,
) {
    if let Some(view) = step.published {
        if view.phase == "live" && view.bars.len() == 1 {
            let key = format!(
                "{}|{}|{}|{}",
                view.chart_id, view.symbol, view.interval, view.bars[0].time_ms
            );
            super::state::bridge_emit_coalesced(events, CHART_TICK_BARS_EVENT, &key, view);
        } else {
            bridge_emit(events, CHART_TICK_BARS_EVENT, view);
        }
    }
    publish_footprint_events(events, step.footprints);
    queue_step_page(state, key, step.next, page_bound);
}

/// Queues the page a step asks next, if it asks for one.
fn queue_step_page(state: &BridgeState, key: &str, next: Option<ChartTickPage>, page_bound: u32) {
    if let Some(page) = next {
        queue_page(state, key, page, page_bound);
    }
}

/// Publishes the footprint events one batch of tick-built bars carries: the closed bars' window, then
/// the bars a draw finished, then the newest bar forming.
fn publish_footprint_events(events: &Arc<dyn BridgeEvents>, footprints: TickBarFootprintEvents) {
    if let Some(window) = footprints.window {
        bridge_emit(events, CHART_FOOTPRINT_EVENT, window);
    }
    if let Some(closed) = footprints.closed {
        bridge_emit(events, CHART_FOOTPRINT_CLOSED_EVENT, closed);
    }
    if let Some(forming) = footprints.forming {
        bridge_emit(events, CHART_FOOTPRINT_FORMING_EVENT, forming);
    }
}

/// Publishes the footprints of the bars the read the chart draws already holds, for a chart that
/// turned its footprint on while a tick interval stands drawn: the closed window and the forming
/// bar, built by [`HeldChartTickRead::footprint_chart_settings`] from the store. A range read that
/// kept no trade per tick while the footprint was off rebuilds them from the ticks it holds. Nothing
/// while no read holds a bar, the footprint is off, or the read's symbol has no tick size.
pub(crate) fn publish_tick_bar_footprints(state: &BridgeState, events: &Arc<dyn BridgeEvents>) {
    let footprints = {
        let mut slot = chart_tick_reads(state);
        let Some(reads) = slot.as_mut() else {
            return;
        };
        let held = live_read(reads);
        if held.footprints.is_empty() && !held.load_range_footprints(state) {
            return;
        }
        let Some((chart, settings)) = held.footprint_chart_settings(state) else {
            return;
        };
        TickBarFootprintEvents {
            window: Some(held.footprints.window_event(&chart, &settings)),
            closed: None,
            forming: Some(held.footprints.forming_event(&chart, &settings)),
        }
    };
    publish_footprint_events(events, footprints);
}

/// Queues one page of the chart's tick read on the indicator ticks route, under the key its pages are
/// routed by.
fn queue_page(state: &BridgeState, key: &str, page: ChartTickPage, page_bound: u32) {
    let window = page.window;
    queue_tick_page(
        state,
        key,
        page.symbol,
        window.from_ms..window.to_ms,
        window.max_ticks,
        page_bound,
        "chart tick bars",
    );
}

/// The symbol the chart shows: the tick read follows no other.
fn chart_symbol(state: &BridgeState) -> Option<String> {
    state
        .market
        .lock()
        .expect("market mutex poisoned")
        .symbol
        .clone()
}

/// The chart's ticks of one answered page, each priced on `basis` — the price the read builds its
/// bars from — and carrying the trade the tick reports, if it is one.
fn chart_priced_ticks(
    snapshot: &TickHistorySnapshot,
    weighting: TradeWeighting,
    basis: PriceBasis,
) -> Vec<PricedTick> {
    let rule = TradeRule { weighting, basis };
    priced_ticks(&snapshot.ticks, rule.basis, |tick| {
        footprint_trade(tick, rule)
    })
}

/// The weight the chart's trades take: the volume each moved while the chart's MT5 window reports
/// real volumes, and one trade each while it reports none — as a window holding no candle does, which
/// leaves only the ticks' own count to weigh them by.
fn tick_trade_weighting(state: &BridgeState) -> TradeWeighting {
    let reports_real_volume = state
        .market
        .lock()
        .expect("market mutex poisoned")
        .candles
        .last()
        .is_some_and(|candle| candle.real_volume > 0);
    TradeWeighting::of_real_volume(reports_real_volume)
}

/// The read the chart's own walk takes: the interval whose bars it shows now. Its older pages are its
/// own alone.
fn walk_read(reads: &mut ChartTickReads) -> &mut HeldChartTickRead {
    &mut reads.current
}

/// The read the live tail follows: the outgoing one while the chart still draws that one's bars, else
/// the read it shows now. Only one read at a time asks live pages, so one live key carries them.
fn live_read(reads: &mut ChartTickReads) -> &mut HeldChartTickRead {
    reads.outgoing.as_mut().unwrap_or(&mut reads.current)
}

/// The read the chart still draws while `next` opens: the one it shows now, once that one has drawn
/// its opening and reads the same symbol. Another symbol's bars are dropped at once, so its read is
/// not kept.
fn outgoing_read(
    previous: Option<ChartTickReads>,
    next: &HeldChartTickRead,
) -> Option<HeldChartTickRead> {
    let previous = previous?;
    if previous.current.symbol != next.symbol || !previous.current.read.has_drawn() {
        return None;
    }
    Some(previous.current)
}

/// Forgets the outgoing read once the read the chart shows has published its opening, whichever way:
/// from then on the bars on screen, and the live tail behind them, are that read's.
fn forget_outgoing_once_drawn(state: &BridgeState) {
    let mut slot = chart_tick_reads(state);
    let Some(reads) = slot.as_mut() else {
        return;
    };
    if reads.current.read.has_drawn() {
        reads.outgoing = None;
    }
}

/// Drops the MT5 window's footprint feed once the chart draws a tick-built series and nothing reads
/// the window's ticks any more: the series computes its footprints from its own ticks, so the feed's
/// ticks serve nobody unless an observer of the active chart's ticks needs them.
fn drop_window_feed_when_ticks_serve_nobody(state: &BridgeState) {
    if draws_tick_bars(state) && !footprint_needed(state) {
        drop_footprint_feed(state);
    }
}

/// The chart's tick reads slot: the single place naming the poisoned-mutex expectation.
fn chart_tick_reads(state: &BridgeState) -> MutexGuard<'_, Option<ChartTickReads>> {
    state
        .chart_tick_read
        .lock()
        .expect("chart tick read mutex poisoned")
}

/// The largest page a chart read asks for: what the connected EA accepts, no more than one frame
/// carries, and no more ticks than one page of a chart read costs MT5 to serve, so no page of a read
/// stalls it on weeks-old history.
fn page_bound(state: &BridgeState) -> u32 {
    let limits = state
        .transfer_limits
        .lock()
        .expect("transfer limits mutex poisoned");
    chart_read_page_bound(frame_page_bound(
        limits.max_ticks_per_page,
        limits.max_frame_bytes,
    ))
}

#[cfg(test)]
mod unit_tests {
    use super::*;
    use crate::bridge::chart_registry::ChartId;
    use std::sync::Mutex;
    use trading_core::protocol::{MarketTick, TickHistoryRequest, TickStream};

    /// The symbol the reads of these tests draw.
    const SYMBOL: &str = "NAS100";
    /// The interval the reads of these tests draw.
    const INTERVAL: &str = "tick";
    /// The newest instant the reads of these tests open at.
    const NEWEST_MS: i64 = 1_700_000_000_000;
    /// The page bound these tests read with: wider than any page of theirs.
    const PAGE_BOUND: u32 = 262_144;
    /// The bars a read of these tests shows at once.
    const PANE_BARS: usize = 8;
    /// The bars the range read of the footprint case shows at once: fewer than its opening page
    /// builds, so the pane fills and the walk still has older bars to ask for.
    const RANGE_PANE_BARS: usize = 2;
    /// The key another route reads its ticks under: neither the chart's walk nor a read that follows
    /// the feed.
    const ANOTHER_ROUTE_KEY: &str = "indicator-ticks";
    /// The oldest instant of the live ticks the walk-page case seeds the stream with.
    const SEEDED_TICK_MS: i64 = 10;
    /// The end of the span the live ticks the walk-page case seeds cover.
    const SEEDED_END_MS: i64 = 20;
    /// The tick size the range reads of these tests measure their bars in.
    const RANGE_TICK_SIZE: &str = "0.1";
    /// The ticks one bar of the ticks reads of these tests groups.
    const TICKS_PER_BAR: u32 = 100;
    /// The id the slots of these tests await their page under.
    const REQUEST_ID: &str = "rust-ticks-1";
    /// The chart a case opens beside the active one.
    const SECOND_CHART_ID: &str = "second-chart";

    /// The decimal `value` names.
    fn dec(value: &str) -> Decimal {
        value.parse().expect("a decimal")
    }

    /// The grouping of one bar per span of one symbol tick size: the range read whose trades are
    /// kept only while the chart shows a footprint.
    fn range_grouping() -> TickGrouping {
        let range = RangeSize::new(1, dec(RANGE_TICK_SIZE)).expect("a positive range spans a tick");
        TickGrouping::Range(range)
    }

    /// The grouping of one bar per [`TICKS_PER_BAR`] ticks.
    fn ticks_grouping() -> TickGrouping {
        TickGrouping::Ticks(TICKS_PER_BAR)
    }

    /// One tick of [`SYMBOL`] at `time_ms`, trading `price`.
    fn tick(time_ms: i64, price: &str) -> MarketTick {
        MarketTick {
            time_ms,
            bid: price.to_owned(),
            ask: price.to_owned(),
            last: price.to_owned(),
            volume: 1,
            volume_real: "1".to_owned(),
            flags: 0,
        }
    }

    /// The complete snapshot of `ticks` over `[from_ms, to_ms)`.
    fn snapshot(from_ms: i64, to_ms: i64, ticks: Vec<MarketTick>) -> TickHistorySnapshot {
        TickHistorySnapshot {
            request_id: REQUEST_ID.to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms,
            to_ms,
            tick_size: RANGE_TICK_SIZE.to_owned(),
            complete: true,
            synchronized: false,
            ticks,
        }
    }

    /// The ticks of `snapshot` priced and traded as a bid-built read of a feed counting whole trades
    /// does.
    fn priced_of(snapshot: &TickHistorySnapshot) -> Vec<PricedTick> {
        chart_priced_ticks(snapshot, TradeWeighting::TradeCount, PriceBasis::Bid)
    }

    /// The read `grouping` opens on `state` for [`SYMBOL`], with the step it asks its first page
    /// with.
    fn opened_read(state: &BridgeState, grouping: TickGrouping) -> (ChartTickRead, ReadStep) {
        ChartTickRead::start(
            grouping,
            cached_quote_schedule(state, SYMBOL),
            NEWEST_MS,
            PAGE_BOUND,
            PANE_BARS,
        )
    }

    /// The held read of `symbol` that draws with `read`, reading the price on `basis`.
    fn held_read(symbol: &str, read: ChartTickRead, basis: PriceBasis) -> HeldChartTickRead {
        HeldChartTickRead {
            symbol: symbol.to_owned(),
            interval: INTERVAL.to_owned(),
            basis,
            read,
            footprints: TickBarFootprints::default(),
        }
    }

    /// Makes `chart` hold a walk read of `symbol`, reading the price on `basis`, as a chart that
    /// showed the tick interval does.
    fn hold_read(chart: &BridgeState, symbol: &str, basis: PriceBasis) {
        let (read, _opening) = opened_read(chart, ticks_grouping());
        *chart_tick_reads(chart) = Some(ChartTickReads {
            current: held_read(symbol, read, basis),
            outgoing: None,
        });
    }

    /// Turns the chart footprint of `state` on, as the chart's own command does.
    fn turn_footprint_on(state: &BridgeState) {
        crate::chart_footprint::set_request(
            state,
            Some(crate::chart_footprint::ChartFootprintRequest {
                row_size: crate::chart_footprint::ChartFootprintRowSize::Manual {
                    ticks_per_row: 1,
                },
                va_percent: rust_decimal::Decimal::from(70),
                imbalance_percent: rust_decimal::Decimal::from(300),
            }),
        )
        .expect("valid footprint request");
    }

    /// A tick read of `symbol` under `key`, which either waits for the page it asks or follows the
    /// feed, and which asks either the raw ticks or the footprint's counted trades.
    fn tick_request(
        key: &str,
        symbol: &str,
        follows_feed: bool,
        footprint_counts: Option<u32>,
    ) -> IndicatorTicksRequest {
        let page = TickHistoryRequest {
            symbol: symbol.to_owned(),
            from_ms: 0,
            to_ms: NEWEST_MS,
            max_ticks: 100,
        };
        let counts =
            footprint_counts.map(|_| trading_core::protocol::TickFootprintHistoryRequest {
                history: page.clone(),
                footprint_counts: true,
                real_volume: false,
                price_basis: PriceBasis::Bid,
                carry: None,
                bar_opens: vec![0],
                first_open_ms: Some(0),
            });
        IndicatorTicksRequest {
            key: if follows_feed {
                CHART_TICK_BARS_LIVE_KEY.to_owned()
            } else {
                key.to_owned()
            },
            page,
            footprint_counts: counts,
        }
    }

    /// The slot that awaits `request` under [`REQUEST_ID`].
    fn slot_awaiting(request: IndicatorTicksRequest) -> OutboundSlot<IndicatorTicksRequest> {
        OutboundSlot {
            request_id: REQUEST_ID.to_owned(),
            request,
        }
    }

    /// Awaits `request` on `chart`'s tick route under [`REQUEST_ID`], as the claim that wrote the
    /// page does.
    fn await_tick_page(chart: &BridgeState, request: IndicatorTicksRequest) {
        ticks_slots(chart).await_request(REQUEST_ID.to_owned(), request);
    }

    /// The state with a second chart open beside its default one.
    fn state_with_two_charts() -> BridgeState {
        let state = BridgeState::default();
        let first = ChartId::default();
        let second = ChartId::parse(SECOND_CHART_ID).expect("the chart id should be valid");
        state
            .charts
            .lock()
            .expect("chart registry mutex poisoned")
            .show(vec![first.clone(), second], first)
            .expect("showing two charts should succeed");
        state
    }

    /// Whether the live stream still answers the old span these tests seed it with.
    fn live_stream_answers_seeded_span(state: &BridgeState) -> bool {
        let page = TickHistoryRequest {
            symbol: SYMBOL.to_owned(),
            from_ms: SEEDED_TICK_MS,
            to_ms: SEEDED_END_MS,
            max_ticks: 10,
        };
        state
            .live_ticks
            .lock()
            .expect("live ticks mutex poisoned")
            .answer(&page)
            .is_some()
    }

    #[test]
    fn a_range_read_keeps_no_trades_while_the_chart_shows_no_footprint() {
        let state = BridgeState::default();
        let (read, _opening) = opened_read(&state, range_grouping());
        let held = held_read(SYMBOL, read, PriceBasis::Bid);

        assert!(
            !held.stores_draw_trades(&state),
            "a range read whose chart shows no footprint keeps no trade per tick"
        );
    }

    #[test]
    fn a_range_read_keeps_its_trades_while_the_chart_shows_a_footprint() {
        let state = BridgeState::default();
        turn_footprint_on(&state);
        let (read, _opening) = opened_read(&state, range_grouping());
        let held = held_read(SYMBOL, read, PriceBasis::Bid);

        assert!(
            held.stores_draw_trades(&state),
            "a range read whose chart shows a footprint stores every draw's trades"
        );
    }

    #[test]
    fn a_ticks_read_keeps_its_trades_while_the_chart_shows_no_footprint() {
        let state = BridgeState::default();
        let (read, _opening) = opened_read(&state, ticks_grouping());
        let held = held_read(SYMBOL, read, PriceBasis::Bid);

        assert!(
            held.stores_draw_trades(&state),
            "every draw of a ticks read is stored, so turning the footprint on finds the bars drawn"
        );
    }

    #[test]
    fn a_range_read_collects_trades_again_once_the_footprint_turns_on() {
        let state = BridgeState::default();
        let (read, opening) = ChartTickRead::start(
            range_grouping(),
            cached_quote_schedule(&state, SYMBOL),
            NEWEST_MS,
            PAGE_BOUND,
            RANGE_PANE_BARS,
        );
        let window = opening.next.expect("the opening read asks its first page");
        let mut held = held_read(SYMBOL, read, PriceBasis::Bid);
        held.sync_trade_collecting(&state);

        let page = snapshot(
            window.from_ms,
            window.to_ms,
            vec![
                tick(window.to_ms - 3, "1.0"),
                tick(window.to_ms - 2, "1.2"),
                tick(window.to_ms - 1, "1.4"),
            ],
        );
        let priced = priced_of(&page);
        let opening_step = held.read.accept_page(
            page.from_ms,
            page.to_ms,
            page.complete,
            page.ticks.len(),
            &priced,
            PAGE_BOUND,
        );
        let draw = opening_step
            .draw
            .as_ref()
            .expect("the opening page draws the bars it built");
        assert!(
            draw.bar_trades.is_empty(),
            "a range read whose chart shows no footprint keeps no trade of its opening draw"
        );
        assert!(
            draw.more,
            "the opening pane is filled, so the chart may still ask for older bars"
        );
        let _ = held.take_step(&state, opening_step);
        assert!(
            held.footprints.is_empty(),
            "no draw of the range read fed the footprints while the chart showed none"
        );

        turn_footprint_on(&state);
        held.sync_trade_collecting(&state);
        let older = held.read.request_older(1, PAGE_BOUND);
        let older_window = older.next.expect("the older walk asks its page");
        let page = snapshot(
            older_window.from_ms,
            older_window.to_ms,
            vec![
                tick(older_window.to_ms - 2, "1.0"),
                tick(older_window.to_ms - 1, "1.2"),
            ],
        );
        let priced = priced_of(&page);
        let older_step = held.read.accept_page(
            page.from_ms,
            page.to_ms,
            page.complete,
            page.ticks.len(),
            &priced,
            PAGE_BOUND,
        );
        let draw = older_step
            .draw
            .as_ref()
            .expect("the older page draws the bars it built");
        assert!(
            !draw.bar_trades.is_empty(),
            "a range read whose chart shows a footprint collects its draws' trades again"
        );
    }

    #[test]
    fn a_walk_page_one_chart_awaits_reads_the_rule_that_chart_builds() {
        let state = BridgeState::default();
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None));

        let rule = stored_priced_rule(&state, &slot).expect("the walk's page comes from the store");

        assert!(
            rule == TradeRule {
                basis: PriceBasis::Bid,
                weighting: tick_trade_weighting(&state),
            },
            "the stored page is priced for the rule the chart's own read builds"
        );
    }

    #[test]
    fn a_page_a_feed_following_read_asks_for_has_no_stored_rule() {
        let state = BridgeState::default();
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, true, None));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "the feed's own ticks never come from the store"
        );
    }

    #[test]
    fn a_counted_page_has_no_stored_rule() {
        let state = BridgeState::default();
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, Some(4)));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "a page of counted trades never comes from the store"
        );
    }

    #[test]
    fn a_page_for_another_non_live_key_has_no_stored_rule() {
        let state = BridgeState::default();
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        // The chart awaits the walk's page, so only the page's own key keeps the rule away.
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(ANOTHER_ROUTE_KEY, SYMBOL, false, None));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "a page of another route never comes from the store"
        );
    }

    #[test]
    fn a_page_another_key_awaits_under_the_same_id_has_no_stored_rule() {
        let state = BridgeState::default();
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_LIVE_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "a page another key awaits too is no page of the walk alone"
        );
    }

    #[test]
    fn a_page_of_another_symbol_than_the_read_draws_has_no_stored_rule() {
        let state = BridgeState::default();
        hold_read(&state, "EURUSD", PriceBasis::Bid);
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "the chart's read draws another symbol than the page holds"
        );
    }

    #[test]
    fn two_charts_reading_the_page_under_different_rules_have_no_stored_rule() {
        let state = state_with_two_charts();
        let second = state
            .for_chart(Some(SECOND_CHART_ID))
            .expect("the second chart is open");
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        hold_read(&second, SYMBOL, PriceBasis::Last);
        for chart in [&state, &second] {
            await_tick_page(
                chart,
                tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
            );
        }
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None));

        assert!(
            stored_priced_rule(&state, &slot).is_none(),
            "two charts reading the page under different rules cannot share one decoded page"
        );
    }

    #[test]
    fn two_charts_reading_the_page_under_the_same_rule_share_that_stored_rule() {
        let state = state_with_two_charts();
        let second = state
            .for_chart(Some(SECOND_CHART_ID))
            .expect("the second chart is open");
        hold_read(&state, SYMBOL, PriceBasis::Bid);
        hold_read(&second, SYMBOL, PriceBasis::Bid);
        for chart in [&state, &second] {
            await_tick_page(
                chart,
                tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
            );
        }
        let slot = slot_awaiting(tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None));
        let rule = stored_priced_rule(&state, &slot);

        assert!(
            rule == Some(TradeRule {
                basis: PriceBasis::Bid,
                weighting: tick_trade_weighting(&state),
            }),
            "two charts reading the page under one rule share the one stored page"
        );
    }

    #[test]
    fn accepting_a_stored_priced_opening_page_publishes_bars_and_trims_live_ticks() {
        let state = BridgeState::default();
        let (read, opening) = ChartTickRead::start(
            range_grouping(),
            cached_quote_schedule(&state, SYMBOL),
            NEWEST_MS,
            PAGE_BOUND,
            RANGE_PANE_BARS,
        );
        let window = opening.next.expect("the opening read asks its first page");
        *chart_tick_reads(&state) = Some(ChartTickReads {
            current: held_read(SYMBOL, read, PriceBasis::Bid),
            outgoing: None,
        });
        {
            let mut live = state.live_ticks.lock().expect("live ticks mutex poisoned");
            live.retain_from(Some(SEEDED_TICK_MS));
            live.extend(&TickStream {
                symbol: SYMBOL.to_owned(),
                from_ms: SEEDED_TICK_MS,
                to_ms: SEEDED_END_MS,
                tick_size: RANGE_TICK_SIZE.to_owned(),
                ticks: vec![tick(SEEDED_TICK_MS, "1.0")],
            });
        }
        assert!(
            live_stream_answers_seeded_span(&state),
            "the stream answers the seeded span before the opening draw lands"
        );

        let spy = Arc::new(SpyEvents::default());
        let events: Arc<dyn BridgeEvents> = spy.clone();
        let page = snapshot(
            window.from_ms,
            window.to_ms,
            vec![
                tick(window.to_ms - 3, "1.0"),
                tick(window.to_ms - 2, "1.2"),
                tick(window.to_ms - 1, "1.4"),
            ],
        );
        let stored_page = PricedTickPage {
            request_id: REQUEST_ID.to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms: page.from_ms,
            to_ms: page.to_ms,
            complete: page.complete,
            answered_ticks: page.ticks.len(),
            priced: priced_of(&page),
        };

        accept_walk_page_priced(&state, &events, &stored_page);

        assert!(
            spy.emitted_events()
                .contains(&CHART_TICK_BARS_EVENT.to_owned()),
            "the opening draw publishes the bars the stored page built"
        );
        assert!(
            !live_stream_answers_seeded_span(&state),
            "no reader asks for the seeded span any more, so the stream dropped it"
        );
    }

    #[test]
    fn ticks_priced_snapshot_delivers_the_stored_page_to_the_awaiting_chart() {
        let state = BridgeState::default();
        let (read, opening) = ChartTickRead::start(
            range_grouping(),
            cached_quote_schedule(&state, SYMBOL),
            NEWEST_MS,
            PAGE_BOUND,
            RANGE_PANE_BARS,
        );
        let window = opening.next.expect("the opening read asks its first page");
        *chart_tick_reads(&state) = Some(ChartTickReads {
            current: held_read(SYMBOL, read, PriceBasis::Bid),
            outgoing: None,
        });
        await_tick_page(
            &state,
            tick_request(CHART_TICK_BARS_KEY, SYMBOL, false, None),
        );
        let page = snapshot(
            window.from_ms,
            window.to_ms,
            vec![
                tick(window.to_ms - 3, "1.0"),
                tick(window.to_ms - 2, "1.2"),
                tick(window.to_ms - 1, "1.4"),
            ],
        );
        let priced_page = PricedTickPage {
            request_id: REQUEST_ID.to_owned(),
            symbol: SYMBOL.to_owned(),
            from_ms: window.from_ms,
            to_ms: window.to_ms,
            complete: true,
            answered_ticks: 3,
            priced: priced_of(&page),
        };
        let spy = Arc::new(SpyEvents::default());
        let events: Arc<dyn BridgeEvents> = spy.clone();

        crate::bridge::inbound_market::ticks_priced_snapshot(&state, &events, &priced_page);

        assert!(
            !ticks_slots(&state).awaits(REQUEST_ID),
            "the stored page answers the read that awaited it"
        );
        assert!(
            spy.emitted_events()
                .contains(&CHART_TICK_BARS_EVENT.to_owned()),
            "the stored page publishes the bars of the chart's opening draw"
        );
    }

    /// The events a publish of these tests sent, split by the call that carried each of them.
    #[derive(Default)]
    struct SpyEvents {
        emitted: Mutex<Vec<String>>,
        coalesced: Mutex<Vec<String>>,
    }

    impl SpyEvents {
        /// The events published through `emit_json`, in order.
        fn emitted_events(&self) -> Vec<String> {
            match self.emitted.lock() {
                Ok(guard) => guard.clone(),
                Err(poisoned) => poisoned.into_inner().clone(),
            }
        }

        /// The events published through `emit_coalesced_json`, in order.
        fn coalesced_events(&self) -> Vec<String> {
            match self.coalesced.lock() {
                Ok(guard) => guard.clone(),
                Err(poisoned) => poisoned.into_inner().clone(),
            }
        }
    }

    impl BridgeEvents for SpyEvents {
        fn emit_json(&self, event: &str, _json: String) {
            match self.emitted.lock() {
                Ok(mut guard) => guard.push(event.to_owned()),
                Err(poisoned) => poisoned.into_inner().push(event.to_owned()),
            }
        }

        fn emit_coalesced_json(&self, event: &str, _key: &str, _json: String) {
            match self.coalesced.lock() {
                Ok(mut guard) => guard.push(event.to_owned()),
                Err(poisoned) => poisoned.into_inner().push(event.to_owned()),
            }
        }
    }

    /// One bar of a published view.
    fn bar_view() -> ChartTickBarView {
        ChartTickBarView {
            time_ms: NEWEST_MS,
            open: "1.0".to_owned(),
            high: "1.0".to_owned(),
            low: "1.0".to_owned(),
            close: "1.0".to_owned(),
            tick_volume: 1,
        }
    }

    /// The view one draw of `phase` holding `bars` bars publishes.
    fn view(phase: &'static str, bars: usize) -> ChartTickBarsView {
        ChartTickBarsView {
            chart_id: "chart-1".to_owned(),
            symbol: SYMBOL.to_owned(),
            interval: INTERVAL.to_owned(),
            phase,
            bars: (0..bars).map(|_| bar_view()).collect(),
            more: false,
        }
    }

    /// Publishes the draw `published` for the chart's walk page and answers the spy that heard it.
    fn publish(published: Option<ChartTickBarsView>) -> Arc<SpyEvents> {
        let state = BridgeState::default();
        let spy = Arc::new(SpyEvents::default());
        let events: Arc<dyn BridgeEvents> = spy.clone();
        let step = ChartTickStep {
            published,
            footprints: TickBarFootprintEvents::default(),
            next: None,
        };

        publish_step(&state, &events, CHART_TICK_BARS_KEY, step, PAGE_BOUND);

        spy
    }

    #[test]
    fn a_live_draw_of_one_bar_publishes_its_frame_coalesced() {
        let spy = publish(Some(view("live", 1)));

        assert_eq!(
            spy.coalesced_events(),
            vec![CHART_TICK_BARS_EVENT.to_owned()],
            "the bars a quote changed coalesce into one live frame"
        );
        assert!(
            spy.emitted_events().is_empty(),
            "a frame that coalesces is not sent whole as well"
        );
    }

    #[test]
    fn a_live_draw_of_two_bars_publishes_its_frame_whole() {
        let spy = publish(Some(view("live", 2)));

        assert_eq!(
            spy.emitted_events(),
            vec![CHART_TICK_BARS_EVENT.to_owned()],
            "only a draw of one live bar coalesces"
        );
        assert!(
            spy.coalesced_events().is_empty(),
            "a frame of two bars is sent whole"
        );
    }

    #[test]
    fn an_opening_draw_of_one_bar_publishes_its_frame_whole() {
        let spy = publish(Some(view("opening", 1)));

        assert_eq!(
            spy.emitted_events(),
            vec![CHART_TICK_BARS_EVENT.to_owned()],
            "an opening draw reaches the chart whole, however few its bars"
        );
        assert!(
            spy.coalesced_events().is_empty(),
            "an opening frame never coalesces"
        );
    }
}
