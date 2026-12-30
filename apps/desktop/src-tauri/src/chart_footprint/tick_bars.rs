//! The trades of every bar a chart tick read draws, keyed by the bar's open time in milliseconds,
//! and their footprints.

use super::events::{
    ChartFootprintClosedEvent, ChartFootprintEvent, ChartFootprintFormingEvent, FootprintChart,
};
use super::{finished_bars, BarRange};
use crate::chart_tick_read::{open_ms_of, DrawPhase, TickBarsDraw};
use crate::footprint_feed::{FootprintCache, FOOTPRINT_TICK_BUDGET};
use rust_decimal::Decimal;
use std::collections::BTreeMap;
use trading_core::footprint::{bar_footprint, BarFootprint, FootprintSettings, FootprintTick};
use trading_core::tick_bars::TickBar;

/// What one draw leaves the closed bars of the chart.
#[derive(Debug, PartialEq)]
pub(crate) enum ClosedBarsChange {
    /// The closed bars stand as they were.
    Unchanged,
    /// The open times of the bars the draw finished, oldest first.
    Finished(Vec<i64>),
    /// Every bar the chart draws was replaced.
    Replaced,
}

/// The trades of every bar a chart tick read draws, and the footprints computed from them.
#[derive(Default)]
pub(crate) struct TickBarFootprints {
    /// The trades of each bar the draws hold, keyed by the bar's open time in milliseconds.
    trades_by_bar: BTreeMap<i64, Vec<FootprintTick>>,
    /// Total trades held across `trades_by_bar`, kept in sync so live eviction never walks the map.
    total_trades: usize,
    /// The finished bars of the last opening or rebuilt draw, which the automatic row width is
    /// measured over: the newest, unfinished bar, live bars and older bars never move the rows.
    row_basis: Vec<BarRange>,
    /// The footprints of the closed bars, computed once and reused while their trades and the
    /// settings they were computed with hold still.
    cache: FootprintCache,
    /// The tick size and settings the last window event was built with, and `None` until one is
    /// built: the chart drops every bar it holds on a window and merges a closed-bars event into the
    /// ones it holds, so such an event may only follow a window rowed with the same tick size and
    /// settings.
    window_event_basis: Option<(Decimal, FootprintSettings)>,
}

/// The footprint events one batch of tick-built bars publishes: the closed bars' window when the whole
/// window must go out, the footprints of the bars a draw finished when the chart can merge them into
/// the window it holds, and the newest bar's forming footprint.
#[derive(Debug, Default)]
pub(crate) struct TickBarFootprintEvents {
    pub(crate) window: Option<ChartFootprintEvent>,
    pub(crate) closed: Option<ChartFootprintClosedEvent>,
    pub(crate) forming: Option<ChartFootprintFormingEvent>,
}

/// The change a draw leaves when every bar it finished is now closed: the open times of them, oldest
/// first, or [`ClosedBarsChange::Unchanged`] while it finished none.
fn finished_change(open_times: Vec<i64>) -> ClosedBarsChange {
    if open_times.is_empty() {
        return ClosedBarsChange::Unchanged;
    }
    ClosedBarsChange::Finished(open_times)
}

/// Every bar of `bars` but the newest, the one the draw is still forming, so the bars a live draw
/// finished: an empty slice while the draw carries no bar.
fn bars_before_newest(bars: &[TickBar]) -> &[TickBar] {
    bars.split_last().map_or(&[], |(_, older)| older)
}

impl TickBarFootprints {
    /// Folds one draw the tick read published in, and answers what it left the closed bars of the
    /// chart: an opening or rebuilt draw replaces every bar the chart draws, an older one adds bars in
    /// front, and a live one extends the newest bar and, when it closes bars, the closed bars after
    /// it.
    ///
    /// The trades of the bars are moved out of `draw`, so a draw of a pane's bars costs no copy of
    /// every trade the read built.
    pub(crate) fn apply_draw(&mut self, draw: &mut TickBarsDraw) -> ClosedBarsChange {
        match draw.phase {
            DrawPhase::Opening | DrawPhase::Rebuilt => {
                self.trades_by_bar.clear();
                self.cache = FootprintCache::default();
                self.total_trades = 0;
                self.window_event_basis = None;
                self.store_drawn_bars(draw);
                self.row_basis = finished_bars(&draw.bars)
                    .iter()
                    .map(BarRange::from)
                    .collect();
                ClosedBarsChange::Replaced
            }
            DrawPhase::Older => {
                self.store_drawn_bars(draw);
                finished_change(draw.bars.iter().map(open_ms_of).collect())
            }
            DrawPhase::Live => {
                self.store_live_bars(draw);
                self.trim_to_budget(FOOTPRINT_TICK_BUDGET);
                let finished = bars_before_newest(&draw.bars);
                finished_change(finished.iter().map(open_ms_of).collect())
            }
        }
    }

    /// Stores every bar of `draw` under its open time, taking the trades the draw carries for them,
    /// and forgets each changed bar's cached footprint.
    fn store_drawn_bars(&mut self, draw: &mut TickBarsDraw) {
        let trades = std::mem::take(&mut draw.bar_trades);
        for (bar, trades) in draw.bars.iter().zip(trades) {
            let open_ms = open_ms_of(bar);
            let added = trades.len();
            if let Some(previous) = self.trades_by_bar.insert(open_ms, trades) {
                self.total_trades = self.total_trades.saturating_sub(previous.len());
            }
            self.total_trades = self.total_trades.saturating_add(added);
            self.cache.forget(open_ms);
        }
    }

    /// Stores a live draw: the first bar is the chart's former newest bar, so its trades are only the
    /// ones the live ticks added and extend the trades stored under its key; every bar after it is new
    /// and takes the trades the draw carries for it under its key.
    fn store_live_bars(&mut self, draw: &mut TickBarsDraw) {
        let trades = std::mem::take(&mut draw.bar_trades);
        for (index, (bar, trades)) in draw.bars.iter().zip(trades).enumerate() {
            let open_ms = open_ms_of(bar);
            let added = trades.len();
            if index == 0 {
                self.trades_by_bar
                    .entry(open_ms)
                    .or_default()
                    .extend(trades);
            } else if let Some(previous) = self.trades_by_bar.insert(open_ms, trades) {
                self.total_trades = self.total_trades.saturating_sub(previous.len());
            }
            self.total_trades = self.total_trades.saturating_add(added);
            self.cache.forget(open_ms);
        }
    }

    /// Evicts the oldest closed bars while total held trades exceed `budget`, always keeping the
    /// newest (forming) bar.
    fn trim_to_budget(&mut self, budget: usize) {
        while self.total_trades > budget && self.trades_by_bar.len() > 1 {
            let Some((oldest_open_ms, trades)) = self.trades_by_bar.pop_first() else {
                break;
            };
            self.total_trades = self.total_trades.saturating_sub(trades.len());
            self.cache.forget(oldest_open_ms);
        }
    }

    /// Total trades currently held across all bars.
    #[cfg(test)]
    pub(crate) fn total_trades(&self) -> usize {
        self.total_trades
    }

    /// The footprints of every bar but the newest, oldest first. The newest is the bar still forming:
    /// its footprint changes with every live draw, so [`Self::forming_footprint`] computes it fresh
    /// instead of reading the cache. A bar without a footprint is left out.
    pub(crate) fn closed_footprints(
        &mut self,
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Vec<BarFootprint> {
        self.closed_footprints_of(|_| true, mintick, settings)
    }

    /// The footprints of the closed bars whose open time `keep` names, oldest first, computed through
    /// the cache every closed footprint comes from; a bar without a footprint is left out.
    fn closed_footprints_of(
        &mut self,
        keep: impl Fn(i64) -> bool,
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Vec<BarFootprint> {
        let mut cache = std::mem::take(&mut self.cache);
        let bars = self.closed_bars().filter(|(open_ms, _)| keep(*open_ms));
        let footprints = cache.footprints(bars, mintick, settings);
        self.cache = cache;
        footprints
    }

    /// Every bar but the newest, oldest first, with the trades stored under its open time.
    fn closed_bars(&self) -> impl Iterator<Item = (i64, &[FootprintTick])> + '_ {
        let closed_count = self.trades_by_bar.len().saturating_sub(1);
        self.trades_by_bar
            .iter()
            .take(closed_count)
            .map(|(open_ms, trades)| (*open_ms, trades.as_slice()))
    }

    /// The footprint of the newest bar, the one still forming, computed fresh from the trades stored
    /// under its open time; `None` while no bar is held or the newest bar holds no trades.
    pub(crate) fn forming_footprint(
        &self,
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Option<BarFootprint> {
        let (open_ms, trades) = self.trades_by_bar.last_key_value()?;
        bar_footprint(*open_ms, trades, mintick, settings)
    }

    /// The finished bars of the last opening or rebuilt draw, which the automatic row width is
    /// measured over, so the newest, unfinished bar, live bars and older bars never move the rows.
    pub(crate) fn row_basis(&self) -> &[BarRange] {
        &self.row_basis
    }

    /// The loaded window's event for the closed bars a draw published: every bar of it was built of the
    /// ticks fed here whole, so nothing stands incomplete. `chart` names the event, the caller filling
    /// its timeframe with the read's interval. The tick size and settings it is built with are
    /// remembered, so a later draw's finished bars know whether the chart can merge them into it.
    pub(crate) fn window_event(
        &mut self,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> ChartFootprintEvent {
        let bars = self.closed_footprints(chart.mintick, settings);
        self.window_event_basis = Some((chart.mintick, *settings));
        ChartFootprintEvent::new(chart, settings, bars, Vec::new())
    }

    /// The events `change` publishes: nothing while it left the closed bars as they were, the whole
    /// window while it replaced every bar or while the chart holds no window of the same tick size and
    /// settings, and otherwise only the footprints of the bars it finished. No forming footprint here:
    /// the read publishes that with the bars of its draw.
    pub(crate) fn closed_bars_events(
        &mut self,
        change: &ClosedBarsChange,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> TickBarFootprintEvents {
        let finished_open_ms = match change {
            ClosedBarsChange::Unchanged => return TickBarFootprintEvents::default(),
            ClosedBarsChange::Replaced => return self.window_events(chart, settings),
            ClosedBarsChange::Finished(open_times) => open_times.as_slice(),
        };
        if !self.window_event_basis_matches(chart, settings) {
            return self.window_events(chart, settings);
        }
        let bars = self.closed_footprints_of(
            |open_ms| finished_open_ms.contains(&open_ms),
            chart.mintick,
            settings,
        );
        TickBarFootprintEvents {
            window: None,
            closed: Some(ChartFootprintClosedEvent::new(chart, settings, bars)),
            forming: None,
        }
    }

    /// The events of a batch that publishes the whole window and no finished bars.
    fn window_events(
        &mut self,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> TickBarFootprintEvents {
        TickBarFootprintEvents {
            window: Some(self.window_event(chart, settings)),
            closed: None,
            forming: None,
        }
    }

    /// Whether the last window event was built with `chart`'s tick size and `settings`, so the bars a
    /// draw finished can be merged into the window the chart holds.
    fn window_event_basis_matches(
        &self,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> bool {
        let Some((mintick, windowed_settings)) = &self.window_event_basis else {
            return false;
        };
        *mintick == chart.mintick && windowed_settings == settings
    }

    /// The forming bar's event for the newest bar a draw published.
    pub(crate) fn forming_event(
        &self,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> ChartFootprintFormingEvent {
        let bar = self.forming_footprint(chart.mintick, settings);
        ChartFootprintFormingEvent::new(chart, settings, bar)
    }

    /// Whether no draw has stored a bar yet.
    pub(crate) fn is_empty(&self) -> bool {
        self.trades_by_bar.is_empty()
    }
}

#[cfg(test)]
#[path = "tick_bars_tests.rs"]
mod tests;
