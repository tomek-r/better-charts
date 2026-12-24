//! The state one chart owns inside the bridge: its market snapshot, the latest
//! quote of its symbol, the ticks the EA streamed for it, the history window it
//! asked for, the older-history page it paged back, the indicator series it
//! awaits, the indicator ticks it reads, the tick bars read it draws, the trades
//! its bars hold, the footprint it publishes and the tick profile it loads and
//! keeps live. A bridge function works on one chart at a time and reads these
//! slots through [`super::state::BridgeState`]'s deref.

use super::indicator_series::IndicatorSeriesState;
use super::indicator_ticks::IndicatorTicksState;
use super::state::{ChartTickReads, MarketSnapshot, TickProfileRequest};
use super::{QuoteView, TickCacheController};
use crate::chart_footprint::ChartFootprintState;
use crate::footprint_feed::FootprintFeed;
use std::sync::{Arc, Mutex};
use trading_core::protocol::{HistoryRequest, SymbolInfoRequest};

#[derive(Clone, Default)]
pub(crate) struct ChartSlots {
    pub(crate) market: Arc<Mutex<MarketSnapshot>>,
    /// The latest quote of the chart's symbol.
    pub(crate) quote: Arc<Mutex<Option<QuoteView>>>,
    /// The chart symbol's ticks the EA pushed as `tick_stream` frames, as far back as this chart's
    /// live reads may ask; see `live_ticks`.
    pub(crate) live_ticks: Arc<Mutex<super::live_ticks::LiveTickStream>>,
    pub(crate) pending_history: Arc<Mutex<Option<HistoryRequest>>>,
    pub(crate) expected_history: Arc<Mutex<Option<(String, HistoryRequest)>>>,
    /// The symbol metadata lookup this chart queued for the wire.
    pub(crate) pending_symbol_info: Arc<Mutex<Option<SymbolInfoRequest>>>,
    /// The symbol metadata lookup this chart awaits, with the request id it went out under.
    pub(crate) expected_symbol_info: Arc<Mutex<Option<(String, SymbolInfoRequest)>>>,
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
    /// The tick-profile request this chart has queued for the wire.
    pub(crate) pending_tick_profile: Arc<Mutex<Option<TickProfileRequest>>>,
    /// The tick-profile page this chart awaits, with the generation of the controller that asked
    /// for it.
    pub(crate) expected_tick_profile: Arc<Mutex<Option<(u64, String, TickProfileRequest)>>>,
    /// This chart's tick profile: the pages it collected and the bar job of its estimate.
    pub(crate) tick_controller: Arc<Mutex<TickCacheController>>,
    /// The profile this chart keeps live between full loads; see `profile_live`.
    pub(crate) profile_live: Arc<Mutex<super::live_windows::LiveProfileSlot>>,
    /// The live bar profile windows of this chart's profile; see `profile_live`.
    pub(crate) profile_live_bars: Arc<Mutex<super::live_bars::LiveBarSlot>>,
    /// The tick profile's own bar-history request (load estimate or bar pages),
    /// kept apart from the chart's `*_history_page` slots so neither pipeline
    /// can displace or consume the other's request. The `u64` is the
    /// controller generation the request belongs to.
    pub(crate) pending_profile_bars: Arc<Mutex<Option<(u64, HistoryRequest)>>>,
    pub(crate) expected_profile_bars: Arc<Mutex<Option<(u64, String, HistoryRequest)>>>,
}

impl ChartSlots {
    /// Queues this chart's symbol metadata lookup and drops the answer it still
    /// awaited for the previous selection.
    pub(crate) fn queue_symbol_info(&self, request: SymbolInfoRequest) {
        *self
            .pending_symbol_info
            .lock()
            .expect("symbol info mutex poisoned") = Some(request);
        *self
            .expected_symbol_info
            .lock()
            .expect("symbol info mutex poisoned") = None;
    }
}
