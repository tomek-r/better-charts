//! The state one chart owns inside the bridge: its market snapshot, the
//! history window it asked for, the older-history page it paged back, the
//! indicator series it awaits, the indicator ticks it reads, the tick bars
//! read it draws, the trades its bars hold and the footprint it publishes.
//! A bridge function works on one chart at a time and reads these slots
//! through [`super::state::BridgeState`]'s deref.

use super::indicator_series::IndicatorSeriesState;
use super::indicator_ticks::IndicatorTicksState;
use super::state::{ChartTickReads, MarketSnapshot};
use crate::chart_footprint::ChartFootprintState;
use crate::footprint_feed::FootprintFeed;
use std::sync::{Arc, Mutex};
use trading_core::protocol::HistoryRequest;

#[derive(Clone, Default)]
pub(crate) struct ChartSlots {
    pub(crate) market: Arc<Mutex<MarketSnapshot>>,
    pub(crate) pending_history: Arc<Mutex<Option<HistoryRequest>>>,
    pub(crate) expected_history: Arc<Mutex<Option<(String, HistoryRequest)>>>,
    /// One older-history page, kept apart from [`Self::pending_history`] so lazy
    /// loading can never displace the in-flight window request (and vice versa).
    pub(crate) pending_history_page: Arc<Mutex<Option<HistoryRequest>>>,
    pub(crate) expected_history_page: Arc<Mutex<Option<(String, HistoryRequest)>>>,
    /// The desktop's indicator series route: queued and awaited pages, one per
    /// caller key, apart from every chart slot so a series read can neither
    /// displace a page nor be consumed as one.
    pub(crate) indicator_series: Arc<Mutex<IndicatorSeriesState>>,
    /// The desktop's indicator ticks route: queued and awaited raw tick pages,
    /// one per caller key, apart from the tick profile's own request, cache and
    /// events, so a read can neither displace a profile page nor be consumed as
    /// one.
    pub(crate) indicator_ticks: Arc<Mutex<IndicatorTicksState>>,
    /// The chart's tick bars reads: the read of the tick interval it shows,
    /// plus the read of the interval it showed before while those bars stay on
    /// screen.
    pub(crate) chart_tick_read: Arc<Mutex<Option<ChartTickReads>>>,
    /// The trades the chart's bars hold: the chart symbol's raw ticks, read over the indicator ticks
    /// route under reserved keys, plus the forming bar's live ticks.
    pub(crate) footprint_feed: Arc<Mutex<FootprintFeed>>,
    /// What the chart asked the host to publish a footprint for, with the row width resolved for it.
    /// Off unless the chart turned it on.
    pub(crate) chart_footprint: Arc<Mutex<ChartFootprintState>>,
}
