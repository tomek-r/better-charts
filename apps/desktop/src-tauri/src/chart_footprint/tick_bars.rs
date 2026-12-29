//! The trades of every bar a chart tick read draws, keyed by the bar's open time in milliseconds,
//! and their footprints.

use super::events::{ChartFootprintEvent, ChartFootprintFormingEvent, FootprintChart};
use super::{finished_bars, BarRange};
use crate::chart_tick_read::{open_ms_of, DrawPhase, TickBarsDraw};
use crate::footprint_feed::{FootprintCache, FOOTPRINT_TICK_BUDGET};
use rust_decimal::Decimal;
use std::collections::BTreeMap;
use trading_core::footprint::{bar_footprint, BarFootprint, FootprintSettings, FootprintTick};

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
}

/// The footprint events one batch of tick-built bars publishes: the closed bars' window, when a batch
/// leaves it changed, and the newest bar's forming footprint.
#[derive(Debug, Default)]
pub(crate) struct TickBarFootprintEvents {
    pub(crate) window: Option<ChartFootprintEvent>,
    pub(crate) forming: Option<ChartFootprintFormingEvent>,
}

impl TickBarFootprints {
    /// Folds one draw the tick read published in, and answers whether the closed bars changed, so a
    /// footprint window must be published. An opening or rebuilt draw replaces every bar the chart
    /// draws, an older one adds bars in front, and a live one extends the newest bar and, when it
    /// closes one, the closed bars after it.
    ///
    /// The trades of the bars are moved out of `draw`, so a draw of a pane's bars costs no copy of
    /// every trade the read built.
    pub(crate) fn apply_draw(&mut self, draw: &mut TickBarsDraw) -> bool {
        match draw.phase {
            DrawPhase::Opening | DrawPhase::Rebuilt => {
                self.trades_by_bar.clear();
                self.cache = FootprintCache::default();
                self.total_trades = 0;
                self.store_drawn_bars(draw);
                self.row_basis = finished_bars(&draw.bars)
                    .iter()
                    .map(BarRange::from)
                    .collect();
                true
            }
            DrawPhase::Older => {
                self.store_drawn_bars(draw);
                !draw.bars.is_empty()
            }
            DrawPhase::Live => {
                self.store_live_bars(draw);
                self.trim_to_budget(FOOTPRINT_TICK_BUDGET);
                draw.bars.len() > 1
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
        let mut cache = std::mem::take(&mut self.cache);
        let footprints = cache.footprints(self.closed_bars(), mintick, settings);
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
    /// its timeframe with the read's interval.
    pub(crate) fn window_event(
        &mut self,
        chart: &FootprintChart,
        settings: &FootprintSettings,
    ) -> ChartFootprintEvent {
        let bars = self.closed_footprints(chart.mintick, settings);
        ChartFootprintEvent::new(chart, settings, bars, Vec::new())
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
