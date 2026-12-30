//! The trades of every bar a chart tick read draws, keyed by the bar's open time in milliseconds,
//! and their footprints: the closed bars' trades kept encoded, the forming bar's kept raw.

use super::events::{
    ChartFootprintClosedEvent, ChartFootprintEvent, ChartFootprintFormingEvent, FootprintChart,
};
use super::{finished_bars, BarRange};
use crate::chart_tick_read::{open_ms_of, BarTrades, DrawPhase, TickBarsDraw};
use rust_decimal::Decimal;
use std::cmp::Ordering;
use std::collections::{btree_map::Entry, BTreeMap};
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

/// The trades of the forming bar, the newest bar a store holds: kept raw because its footprint is
/// computed after every live draw, so encoding and decoding it again would cost every draw.
struct FormingBarTrades {
    open_ms: i64,
    trades: Vec<FootprintTick>,
}

impl FormingBarTrades {
    /// Keeps the trades `added` after the bar's own, decoded out of the bar the draw carried.
    fn extend(&mut self, added: &BarTrades) {
        let mut added_trades = trades_of(added);
        self.trades.append(&mut added_trades);
    }
}

/// The trades of every bar a chart tick read draws, and the footprints computed from them.
#[derive(Default)]
pub(crate) struct TickBarFootprints {
    /// The trades of each closed bar, keyed by the bar's open time in milliseconds and kept
    /// encoded: a bar's trades cost about six bytes a trade instead of the forty-eight a
    /// [`FootprintTick`] takes, and a closed bar is decoded only when its footprint is computed.
    closed_trades: BTreeMap<i64, BarTrades>,
    /// The newest bar held, the one still forming, whose raw trades every live draw extends.
    forming: Option<FormingBarTrades>,
    /// The finished bars of the last opening or rebuilt draw, which the automatic row width is
    /// measured over: the newest, unfinished bar, live bars and older bars never move the rows.
    row_basis: Vec<BarRange>,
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

/// The trades `bar_trades` holds, decoded oldest first into a fresh vector.
fn trades_of(bar_trades: &BarTrades) -> Vec<FootprintTick> {
    let mut trades = Vec::with_capacity(bar_trades.len());
    bar_trades.read_into(&mut trades);
    trades
}

/// The footprints of `bars`, oldest first, each bar decoded into the one buffer every bar reuses and
/// computed straight from its trades; a bar without a footprint is left out.
fn footprints_of<'a>(
    bars: impl Iterator<Item = (i64, &'a BarTrades)>,
    mintick: Decimal,
    settings: &FootprintSettings,
) -> Vec<BarFootprint> {
    let mut trades = Vec::new();
    bars.filter_map(|(open_ms, bar_trades)| {
        bar_trades.read_into(&mut trades);
        bar_footprint(open_ms, trades.as_slice(), mintick, settings)
    })
    .collect()
}

impl TickBarFootprints {
    /// Folds one draw the tick read published in, and answers what it left the closed bars of the
    /// chart: an opening or rebuilt draw replaces every bar the chart draws, an older one adds bars in
    /// front, and a live one extends the newest bar and, when it closes bars, the closed bars after
    /// it.
    ///
    /// The trades of the closed bars are moved out of `draw` already encoded, so a draw of a pane's
    /// bars costs no decode of every trade the read built.
    pub(crate) fn apply_draw(&mut self, draw: &mut TickBarsDraw) -> ClosedBarsChange {
        match draw.phase {
            DrawPhase::Opening | DrawPhase::Rebuilt => {
                self.replace_with_drawn_bars(draw);
                self.window_event_basis = None;
                self.row_basis = finished_bars(&draw.bars)
                    .iter()
                    .map(BarRange::from)
                    .collect();
                ClosedBarsChange::Replaced
            }
            DrawPhase::Older => {
                self.add_older_bars(draw);
                finished_change(draw.bars.iter().map(open_ms_of).collect())
            }
            DrawPhase::Live => {
                self.extend_live_bars(draw);
                let finished = bars_before_newest(&draw.bars);
                finished_change(finished.iter().map(open_ms_of).collect())
            }
        }
    }

    /// Replaces every bar with the ones `draw` carries: every bar but the newest, the one the draw
    /// is still forming, is kept encoded as a closed bar, and the newest is kept raw as the forming
    /// bar.
    fn replace_with_drawn_bars(&mut self, draw: &mut TickBarsDraw) {
        self.closed_trades.clear();
        self.forming = None;
        let bar_trades = std::mem::take(&mut draw.bar_trades);
        let mut drawn = draw.bars.iter().zip(bar_trades).peekable();
        while let Some((bar, trades)) = drawn.next() {
            let open_ms = open_ms_of(bar);
            if drawn.peek().is_some() {
                self.closed_trades.insert(open_ms, trades);
            } else {
                self.forming = Some(FormingBarTrades {
                    open_ms,
                    trades: trades_of(&trades),
                });
            }
        }
    }

    /// Adds the bars `draw` carries in front of the bars held: every bar is kept encoded as a closed
    /// bar, and while the store held no bar yet its newest becomes the forming bar.
    fn add_older_bars(&mut self, draw: &mut TickBarsDraw) {
        if self.is_empty() {
            self.replace_with_drawn_bars(draw);
            return;
        }
        let bar_trades = std::mem::take(&mut draw.bar_trades);
        for (bar, trades) in draw.bars.iter().zip(bar_trades) {
            self.closed_trades.insert(open_ms_of(bar), trades);
        }
    }

    /// Stores a live draw: the first bar is the chart's former newest bar, so its trades are only
    /// the ones the live ticks added to the bar the store holds at its open time, while every bar
    /// after it is new and starts a bar of its own.
    fn extend_live_bars(&mut self, draw: &mut TickBarsDraw) {
        let bar_trades = std::mem::take(&mut draw.bar_trades);
        for (bar, trades) in draw.bars.iter().zip(bar_trades) {
            self.add_live_trades(open_ms_of(bar), &trades);
        }
    }

    /// Adds the trades a live draw carries for the bar at `open_ms`: they extend the forming bar
    /// while it is that bar, start a new forming bar while `open_ms` is newer or no bar is held,
    /// sealing the forming bar it replaces into the closed bars, and otherwise extend or open the
    /// closed bar at `open_ms`.
    fn add_live_trades(&mut self, open_ms: i64, added: &BarTrades) {
        let Some(forming_open_ms) = self.forming.as_ref().map(|forming| forming.open_ms) else {
            self.start_forming_bar(open_ms, trades_of(added));
            return;
        };
        match open_ms.cmp(&forming_open_ms) {
            Ordering::Equal => self.extend_forming(added),
            Ordering::Less => self.append_closed_trades(open_ms, added),
            Ordering::Greater => self.start_forming_bar(open_ms, trades_of(added)),
        }
    }

    /// Keeps the trades a live draw added after the forming bar's own.
    fn extend_forming(&mut self, added: &BarTrades) {
        if let Some(forming) = self.forming.as_mut() {
            forming.extend(added);
        }
    }

    /// Adds `added` to the closed bar at `open_ms`, decoding its trades and encoding them again, or
    /// keeps the added trades as a new closed bar while the store holds none there.
    fn append_closed_trades(&mut self, open_ms: i64, added: &BarTrades) {
        match self.closed_trades.entry(open_ms) {
            Entry::Vacant(vacant) => {
                vacant.insert(added.clone());
            }
            Entry::Occupied(mut occupied) => {
                let mut trades = trades_of(occupied.get());
                trades.extend(trades_of(added));
                occupied.insert(BarTrades::from(trades.as_slice()));
            }
        }
    }

    /// Starts a new forming bar at `open_ms` with `trades`, sealing the forming bar it replaces into
    /// the closed bars.
    fn start_forming_bar(&mut self, open_ms: i64, trades: Vec<FootprintTick>) {
        if let Some(previous) = self.forming.take() {
            self.closed_trades.insert(
                previous.open_ms,
                BarTrades::from(previous.trades.as_slice()),
            );
        }
        self.forming = Some(FormingBarTrades { open_ms, trades });
    }

    /// Total trades currently held across all bars.
    #[cfg(test)]
    pub(crate) fn total_trades(&self) -> usize {
        let closed: usize = self.closed_trades.values().map(BarTrades::len).sum();
        let forming = self
            .forming
            .as_ref()
            .map_or(0, |forming| forming.trades.len());
        closed + forming
    }

    /// The bytes the held trades are allocated in: the encoded closed bars and the forming bar's
    /// raw vector.
    #[cfg(test)]
    pub(crate) fn held_trade_bytes(&self) -> usize {
        let closed: usize = self
            .closed_trades
            .values()
            .map(BarTrades::allocated_bytes)
            .sum();
        let forming = self.forming.as_ref().map_or(0, |forming| {
            forming.trades.capacity() * std::mem::size_of::<FootprintTick>()
        });
        closed + forming
    }

    /// The footprints of the closed bars, oldest first, each decoded and computed on demand; the
    /// forming bar is not one of them, since its footprint changes with every live draw, and
    /// [`Self::forming_footprint`] computes it instead. A bar without a footprint is left out.
    pub(crate) fn closed_footprints(
        &self,
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Vec<BarFootprint> {
        let bars = self
            .closed_trades
            .iter()
            .map(|(open_ms, bar_trades)| (*open_ms, bar_trades));
        footprints_of(bars, mintick, settings)
    }

    /// The footprints of the closed bars whose open time `open_times` names, oldest first; an open
    /// time the store holds no closed bar at is left out, and so is a bar without a footprint.
    fn finished_footprints(
        &self,
        open_times: &[i64],
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Vec<BarFootprint> {
        let bars = open_times.iter().filter_map(|open_ms| {
            self.closed_trades
                .get(open_ms)
                .map(|bar_trades| (*open_ms, bar_trades))
        });
        footprints_of(bars, mintick, settings)
    }

    /// The footprint of the forming bar, the newest bar held, computed from its raw trades; `None`
    /// while no bar is held or the forming bar holds no trades.
    pub(crate) fn forming_footprint(
        &self,
        mintick: Decimal,
        settings: &FootprintSettings,
    ) -> Option<BarFootprint> {
        let forming = self.forming.as_ref()?;
        bar_footprint(forming.open_ms, &forming.trades, mintick, settings)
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
        let bars = self.finished_footprints(finished_open_ms, chart.mintick, settings);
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
        self.closed_trades.is_empty() && self.forming.is_none()
    }
}

#[cfg(test)]
#[path = "tick_bars_tests.rs"]
mod tests;
