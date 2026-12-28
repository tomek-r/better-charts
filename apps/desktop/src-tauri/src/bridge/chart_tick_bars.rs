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

use super::footprint_ticks::quote_read_end_ms;
use super::indicator_slots::KeyedRoute;
use super::state::ChartTickReads;
use super::{
    bridge_emit, cached_price_basis, cached_quote_schedule, cached_tick_size, log_warn,
    queue_tick_page, session_gate, tauri_events, ticks_slots, BridgeEvents, BridgeState,
    IndicatorTicksRequest, OutboundSlot, TickHistorySnapshot,
};
use crate::chart_footprint::events::{
    FootprintChart, CHART_FOOTPRINT_EVENT, CHART_FOOTPRINT_FORMING_EVENT,
};
use crate::chart_footprint::tick_bars::{TickBarFootprintEvents, TickBarFootprints};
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
    /// window when the draw changed them, and the forming bar when the draw holds bars. Nothing while
    /// the footprint is off, the symbol has no tick size, or no settings stand.
    fn footprint_events(
        &mut self,
        state: &BridgeState,
        draw: &mut TickBarsDraw,
    ) -> TickBarFootprintEvents {
        let closed_changed = if self.stores_draw_trades(state) {
            self.footprints.apply_draw(draw)
        } else {
            // A range read whose footprint is off carries no trade to store, so nothing of this draw
            // is kept: the ticks the read holds rebuild the series' footprints when the footprint
            // turns on.
            self.footprints = TickBarFootprints::default();
            false
        };
        let Some((chart, settings)) = self.footprint_chart_settings(state) else {
            return TickBarFootprintEvents::default();
        };
        TickBarFootprintEvents {
            window: closed_changed.then(|| self.footprints.window_event(&chart, &settings)),
            forming: (!draw.bars.is_empty())
                .then(|| self.footprints.forming_event(&chart, &settings)),
        }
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

/// The body of [`stop_chart_tick_bars`].
pub(crate) fn stop_chart_tick_bars_inner(state: &BridgeState) -> Result<(), String> {
    let _gate = session_gate(state)?;
    drop_chart_tick_read(state);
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

/// Publishes the bars one step draws and queues the page it asks next, with no read locked: the
/// chart hears its bars before the wire hears the next window. The footprint events of the step go
/// out with its bars, the closed window before the forming bar.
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
/// the newest bar forming.
fn publish_footprint_events(events: &Arc<dyn BridgeEvents>, footprints: TickBarFootprintEvents) {
    if let Some(window) = footprints.window {
        bridge_emit(events, CHART_FOOTPRINT_EVENT, window);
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
