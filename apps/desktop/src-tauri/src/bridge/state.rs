use super::{
    AccountView, ChartSelectionMemory, HeldChartTickRead, MarketCandle, PortfolioView,
    SymbolCacheState,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex, MutexGuard, OnceLock,
    },
    time::Duration,
};
use tauri::Emitter;
use tokio::sync::watch;
use trading_core::footprint::FootprintTick;
use trading_core::protocol::{
    ChartFeedRequest, ChartFeedsRequest, OrderCheckRequest, OrderCheckResult, RiskQuoteRequest,
    SymbolSearchRequest, TickHistoryRequest, TickHistorySnapshot, WatchQuotesRequest,
    PROTOCOL_VERSION,
};
use trading_core::volume_profile::{
    FixedRangeProfileConfig, RowLayout, DEFAULT_VALUE_AREA_PERCENT,
};

pub(crate) const DEFAULT_ADDR: &str = "127.0.0.1:8765";
pub(crate) const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
pub(crate) const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(6);
pub(crate) type PendingRisk = (
    RiskQuoteRequest,
    rust_decimal::Decimal,
    rust_decimal::Decimal,
    u64,
);
pub(crate) type ExpectedRisk = (
    String,
    RiskQuoteRequest,
    rust_decimal::Decimal,
    rust_decimal::Decimal,
    u64,
);
pub(crate) type PendingOrderCheck = (OrderCheckRequest, u64);
pub(crate) type ExpectedOrderCheck = (String, OrderCheckRequest, u64);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ReconciliationStateKind {
    Pending,
    Complete,
    Incomplete,
    Error,
    Unavailable,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReconciliationStatus {
    pub(crate) state: ReconciliationStateKind,
    pub(crate) request_id: Option<String>,
    pub(crate) snapshot_id: Option<String>,
    pub(crate) account_login: Option<String>,
    pub(crate) broker_server: Option<String>,
    pub(crate) captured_at_ms: Option<i64>,
    pub(crate) history_from_ms: Option<i64>,
    pub(crate) history_to_ms: Option<i64>,
    pub(crate) sequence_before: Option<u64>,
    pub(crate) sequence_after: Option<u64>,
    pub(crate) position_count: usize,
    pub(crate) active_order_count: usize,
    pub(crate) history_order_count: usize,
    pub(crate) history_deal_count: usize,
    pub(crate) message: Option<String>,
}

impl ReconciliationStatus {
    /// The status of a state that carries no broker request: only the state
    /// kind and its message are set.
    pub(crate) fn empty(state: ReconciliationStateKind, message: impl Into<String>) -> Self {
        Self {
            state,
            request_id: None,
            snapshot_id: None,
            account_login: None,
            broker_server: None,
            captured_at_ms: None,
            history_from_ms: None,
            history_to_ms: None,
            sequence_before: None,
            sequence_after: None,
            position_count: 0,
            active_order_count: 0,
            history_order_count: 0,
            history_deal_count: 0,
            message: Some(message.into()),
        }
    }

    pub(crate) fn unavailable(message: impl Into<String>) -> Self {
        Self::empty(ReconciliationStateKind::Unavailable, message)
    }
}

/// CamelCase view of one EA market-session observation, carried inside
/// [`BridgeStatus`] and published on the existing `bridge-status` event.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct MarketSessionView {
    pub symbol: String,
    #[serde(rename = "isOpen")]
    pub is_open: bool,
    #[serde(rename = "tradeMode")]
    pub trade_mode: u32,
    #[serde(rename = "serverTimeMs")]
    pub server_time_ms: i64,
}

impl From<trading_core::protocol::MarketSessionStatus> for MarketSessionView {
    fn from(value: trading_core::protocol::MarketSessionStatus) -> Self {
        Self {
            symbol: value.symbol,
            is_open: value.is_open,
            trade_mode: value.trade_mode,
            server_time_ms: value.server_time_ms,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct BridgeStatus {
    pub state: BridgeConnectionState,
    #[serde(rename = "protocolVersion")]
    pub protocol_version: String,
    pub terminal: Option<String>,
    pub account: Option<String>,
    pub server: Option<String>,
    #[serde(rename = "lastHeartbeat")]
    pub last_heartbeat: Option<i64>,
    pub message: Option<String>,
    /// Most recent EA market-session observation for the active symbol; `None`
    /// until the first heartbeat that carries one (fail closed).
    #[serde(rename = "marketSession", default)]
    pub market_session: Option<MarketSessionView>,
    /// The trade session of every symbol the EA follows, the heartbeat's list
    /// or its single active-symbol observation; empty whenever no session is
    /// live. The order gate reads `market_session` alone.
    #[serde(rename = "marketSessions", default)]
    pub market_sessions: Vec<MarketSessionView>,
    /// Broker UTC offset in minutes the EA reported on its latest heartbeat
    /// (cleared with `market_session`); `None` while unknown. Display only.
    #[serde(rename = "brokerUtcOffsetMinutes", default)]
    pub broker_utc_offset_minutes: Option<i32>,
    #[serde(rename = "supportedTimeframes")]
    pub supported_timeframes: Vec<String>,
    /// Whether the connected EA negotiated partial close for this session;
    /// the single source the close gate reads. False whenever no session is live.
    #[serde(rename = "partialClose", default)]
    pub partial_close: bool,
    /// Whether the bound history reader serves older-history pages for a
    /// symbol other than the chart's; the indicator series route reads another
    /// symbol only when it is true. False whenever no service is bound.
    #[serde(rename = "otherSymbolSeries", default)]
    pub other_symbol_series: bool,
    /// Whether the history reader's own connection is bound to the live EA
    /// session; a service attaches to a session, so it is false whenever no
    /// session is live or no service is bound.
    #[serde(rename = "historyReaderConnected", default)]
    pub history_reader_connected: bool,
    /// Algo-trading permission the EA advertised in this session's hello.
    /// Display only: the dispatch gate keeps its own copy. False whenever no
    /// session is live.
    #[serde(rename = "tradingEnabled", default)]
    pub trading_enabled: bool,
    /// True only for a refusal the bundled MT5 files fix (an outdated EA, tick
    /// reader or history reader), so the UI can offer to install them again
    /// instead of reading the message. The history reader's version refusal
    /// sets it on a live session whose state stays connected; false for every
    /// other error, and cleared wherever `message` is, and when a history
    /// reader binds to that session.
    #[serde(rename = "componentOutdated", default)]
    pub component_outdated: bool,
    /// True only when the EA presented a token other than the one in App
    /// settings, so the UI can point at the setup guide instead of the message.
    /// False for every other error, and cleared wherever `message` is.
    #[serde(rename = "tokenMismatch", default)]
    pub token_mismatch: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum BridgeConnectionState {
    Disconnected,
    Connecting,
    Connected,
    ProtocolError,
}

impl BridgeStatus {
    /// Clears both refusal flags: the status no longer reports that the installed
    /// MT5 files or the presented token have to be fixed.
    pub(crate) fn clear_refusal_flags(&mut self) {
        self.component_outdated = false;
        self.token_mismatch = false;
    }

    /// Clears everything that is only true while a session is live: the
    /// market-session observations, the broker offset, the three negotiated
    /// permissions and the attached history reader connection.
    pub(crate) fn clear_session_fields(&mut self) {
        self.market_session = None;
        self.market_sessions.clear();
        self.broker_utc_offset_minutes = None;
        self.partial_close = false;
        self.other_symbol_series = false;
        self.history_reader_connected = false;
        self.trading_enabled = false;
    }
}

impl Default for BridgeStatus {
    fn default() -> Self {
        Self {
            state: BridgeConnectionState::Connecting,
            protocol_version: PROTOCOL_VERSION.to_string(),
            terminal: None,
            account: None,
            server: None,
            last_heartbeat: None,
            message: None,
            market_session: None,
            market_sessions: Vec::new(),
            broker_utc_offset_minutes: None,
            supported_timeframes: Vec::new(),
            partial_close: false,
            other_symbol_series: false,
            history_reader_connected: false,
            trading_enabled: false,
            component_outdated: false,
            token_mismatch: false,
        }
    }
}

/// Seam over outbound app events. Production uses [`TauriBridgeEvents`]; the
/// protocol tests substitute a recording double so the full
/// `handle_connection` loop can run without a live Tauri app. Sent without waiting:
/// emit failures are ignored, exactly like the raw `AppHandle::emit` calls
/// this replaces.
pub(crate) trait BridgeEvents: Send + Sync {
    /// Emits `json`, the payload [`bridge_emit`] already serialised: a sink never
    /// re-serialises a payload tree, which keeps hot events cheap to publish.
    fn emit_json(&self, event: &str, json: String);

    /// Emits `json`, coalescing repeated bursts for `(event, key)` inside one frame window when
    /// backed by a coalescing sink; non-coalescing sinks emit immediately.
    fn emit_coalesced_json(&self, event: &str, _key: &str, json: String) {
        self.emit_json(event, json);
    }
}

pub(crate) struct TauriBridgeEvents<R: tauri::Runtime>(pub tauri::AppHandle<R>);

impl<R: tauri::Runtime> BridgeEvents for TauriBridgeEvents<R> {
    fn emit_json(&self, event: &str, json: String) {
        let _ = self.0.emit_str(event, json);
    }
}

/// The production event sink for `app`: the app's own emitter behind the
/// [`BridgeEvents`] seam. Commands outside the bridge server reuse it, so a status
/// they publish reaches the frontend through the same `bridge-status` event.
pub(crate) fn tauri_events<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Arc<dyn BridgeEvents> {
    Arc::new(TauriBridgeEvents(app.clone()))
}

/// Seam over the trades the chart's bars hold. This build publishes the chart footprint itself; a
/// build that adds another consumer of the same ticks — the host of a script engine, say — installs
/// one in [`BridgeState::footprint_observer`], and the bridge then reads the chart's ticks for it and
/// hands it every bar a read took whole. No observer is installed here.
pub(crate) trait FootprintObserver: Send + Sync {
    /// Whether the consumer needs the chart symbol's ticks at all: only then does the bridge read a
    /// chart whose footprint is off.
    fn needs_ticks(&self) -> bool;
    /// The ticks read whole so far, keyed by the opening time of the bar they traded in. A bar no
    /// read took whole is absent, so a consumer rows no footprint for it.
    fn ticks_changed(&self, ticks: &BTreeMap<i64, Vec<FootprintTick>>);
}

/// Typed event emission that does not wait for delivery. Serialization or emit failures are
/// ignored — exactly what the raw `AppHandle::emit` calls this replaces did.
pub(crate) fn bridge_emit<T: serde::Serialize + Clone>(
    events: &Arc<dyn BridgeEvents>,
    event: &str,
    payload: T,
) {
    if let Ok(json) = serde_json::to_string(&payload) {
        events.emit_json(event, json);
    }
}

/// Typed event emission that coalesces bursts for `(event, key)` inside one frame window on a
/// coalescing sink, keeping leading-edge delivery and falling back to immediate emission otherwise.
pub(crate) fn bridge_emit_coalesced<T: serde::Serialize + Clone>(
    events: &Arc<dyn BridgeEvents>,
    event: &str,
    key: &str,
    payload: T,
) {
    if let Ok(json) = serde_json::to_string(&payload) {
        events.emit_coalesced_json(event, key, json);
    }
}

/// Emits `payload` as an event of the open chart `chart` works on, wrapped in a
/// `ChartEvent` so the frontend reads the chart the event belongs to beside the
/// payload's own fields. Failures are ignored like in [`bridge_emit`].
pub(crate) fn bridge_emit_for_chart<T: serde::Serialize + Clone>(
    events: &Arc<dyn BridgeEvents>,
    chart: &BridgeState,
    event: &str,
    payload: T,
) {
    bridge_emit(events, event, super::views::ChartEvent::new(chart, payload));
}

/// The tick reads of the chart's tick-built intervals: the read of the interval it shows now, and the
/// read of the interval it showed before, whose bars it still draws until the current read's opening
/// lands. The read whose bars are the ones on screen owns the live tail.
pub(crate) struct ChartTickReads {
    pub(crate) current: HeldChartTickRead,
    pub(crate) outgoing: Option<HeldChartTickRead>,
}

#[derive(Clone)]
pub(crate) struct BridgeState {
    pub(crate) status: Arc<Mutex<BridgeStatus>>,
    pub(crate) current_session: Arc<Mutex<Option<String>>>,
    /// The history reader connection bound to the live EA session; `None`
    /// while no service is attached.
    pub(crate) history_link: Arc<Mutex<Option<super::history_link::HistoryLink>>>,
    /// Serializes synchronous session replacement/reset with session-bound
    /// command producers, outbound claims, and inbound state application.
    /// Lock order is session_work → bridge state / adapter → journal; adapter
    /// code never acquires this lock. Never hold it across an `.await`.
    pub(crate) session_work: Arc<Mutex<()>>,
    pub(crate) transfer_limits: Arc<Mutex<trading_core::protocol::TransferLimits>>,
    /// Whether the bound history reader serves exact price summaries for tick pages; negotiated on
    /// the history connection, so it is off until a service binds.
    pub(crate) tick_price_counts: Arc<Mutex<bool>>,
    /// Whether the bound history reader answers footprint reads with MT5's counted pages instead of
    /// the raw ticks; negotiated on the history connection, so it is off until a service binds.
    pub(crate) tick_footprint_counts: Arc<Mutex<bool>>,
    /// Whether the EA pushes the chart symbol's ticks as `tick_stream` frames. Both peers negotiate
    /// it in the handshake, so it is off until the connected EA reports it.
    pub(crate) tick_stream: Arc<Mutex<bool>>,
    /// Whether the EA follows the feed of every open chart listed by `chart_feeds_request`. Both
    /// peers negotiate it in the handshake, so it is off until the connected EA reports it.
    pub(crate) chart_feeds: Arc<Mutex<bool>>,
    /// Whether the EA sends the prices of the watched symbols as `watch_quotes` frames. Both
    /// peers negotiate it in the handshake, so it is off until the connected EA reports it.
    pub(crate) watch_quotes: Arc<Mutex<bool>>,
    /// Every open chart and the active one, shared by all handles.
    pub(crate) charts: Arc<Mutex<super::chart_registry::ChartRegistry>>,
    /// The turn order of the tick reads, shared by every open chart: which one
    /// puts its read on the wire next.
    pub(crate) tick_turns: Arc<Mutex<super::tick_turns::TickTurns>>,
    /// The id of the chart this handle works on.
    pub(crate) chart_id: super::chart_registry::ChartId,
    /// The state of the chart this handle works on.
    pub(crate) chart: super::chart_slots::ChartSlots,
    /// Another build's consumer of the same ticks; unset here while the chart footprint publishes
    /// them. See [`FootprintObserver`].
    pub(crate) footprint_observer: Arc<OnceLock<Arc<dyn FootprintObserver>>>,
    /// Outlives every session: what a reconnect of the same account reopens.
    pub(crate) chart_selection: Arc<Mutex<ChartSelectionMemory>>,
    /// The feed the EA is asked to follow: the chart window the history
    /// connection delivered, queued when that snapshot is accepted and written
    /// once on the EA's socket.
    pub(crate) pending_chart_feed: Arc<Mutex<Option<ChartFeedRequest>>>,
    /// The full list of feeds every open chart follows, queued when the EA
    /// negotiated following several and written once on the EA's socket.
    pub(crate) pending_chart_feeds: Arc<Mutex<Option<ChartFeedsRequest>>>,
    /// The latest watchlist the frontend asked the EA to follow, written once on
    /// the EA's socket; an empty list stops the feed.
    pub(crate) pending_watch_quotes: Arc<Mutex<Option<WatchQuotesRequest>>>,
    /// The watched symbols the latest request sent, so a `watch_quotes` frame
    /// naming any other symbol belongs to an older list. Cleared with the session.
    pub(crate) watched_symbols: Arc<Mutex<Vec<String>>>,
    /// Daily closes of the watched symbols and the one read the history
    /// connection awaits for them. Cleared with the session.
    pub(crate) watch_daily: Arc<Mutex<super::watch_daily::WatchDailyCloses>>,
    /// Other symbols this session's broker already answered with no history: the
    /// series route stops asking for them until the session ends, because a
    /// broker that does not list a symbol keeps answering every request for it
    /// with no candle. Bounded to `indicator_series::MAX_UNAVAILABLE_OTHER_SYMBOLS`
    /// entries; a new session clears it, another chart symbol does not.
    pub(crate) unavailable_other_symbols: Arc<Mutex<HashSet<String>>>,
    pub(crate) pending_symbol_search: Arc<Mutex<Option<SymbolSearchRequest>>>,
    pub(crate) expected_symbol_search: Arc<Mutex<Option<(String, SymbolSearchRequest)>>>,
    pub(crate) symbol_cache: Arc<Mutex<SymbolCacheState>>,
    /// Ticks of ended broker days kept on disk; unset in tests unless one sets it.
    pub(crate) tick_store: crate::tick_store::TickStoreState,
    pub(crate) account: Arc<Mutex<Option<AccountView>>>,
    pub(crate) portfolio: Arc<Mutex<Option<PortfolioView>>>,
    /// Latest broker quote, bound to its originating session; display projection only.
    pub(crate) last_risk_quote:
        Arc<Mutex<Option<(String, trading_core::protocol::RiskQuoteResult)>>>,
    pub(crate) pending_risk: Arc<Mutex<Option<PendingRisk>>>,
    pub(crate) expected_risk: Arc<Mutex<Option<ExpectedRisk>>>,
    pub(crate) pending_order_check: Arc<Mutex<Option<PendingOrderCheck>>>,
    pub(crate) expected_order_check: Arc<Mutex<Option<ExpectedOrderCheck>>>,
    pub(crate) validated_order_check: Arc<Mutex<Option<ValidatedOrderCheck>>>,
    pub(crate) pending_reconciliation: Arc<Mutex<Option<PendingReconciliation>>>,
    pub(crate) expected_reconciliation: Arc<Mutex<Option<ExpectedReconciliation>>>,
    pub(crate) reconciliation_status: Arc<Mutex<ReconciliationStatus>>,
    pub(crate) next_request_id: Arc<AtomicU64>,
    /// Broadcasts a generation change whenever a Tauri command queues work.
    /// `watch` wakes every overlapping connection task, so a superseded
    /// session cannot consume the only notification intended for the current
    /// session.
    pub(crate) outbound_signal: watch::Sender<u64>,
    /// Broadcasts a generation change whenever the history connection is queued
    /// work: the history loop subscribes to this signal alone, so a history read
    /// never wakes the EA's own connection task.
    pub(crate) history_signal: watch::Sender<u64>,
}

impl BridgeState {
    /// Whether `session_id` is the live session. Every writer of the session
    /// slot holds `session_work`, so a caller inside a session critical
    /// section can act on the answer.
    pub(crate) fn is_current_session(&self, session_id: &str) -> bool {
        self.current_session
            .lock()
            .expect("session mutex poisoned")
            .as_deref()
            == Some(session_id)
    }

    /// Whether any session is live.
    pub(crate) fn has_session(&self) -> bool {
        self.current_session
            .lock()
            .expect("session mutex poisoned")
            .is_some()
    }

    /// The next request id number. Callers keep their own `rust-<kind>-` prefix,
    /// so the wire ids stay the same and keep their order.
    pub(crate) fn next_id(&self) -> u64 {
        self.next_request_id.fetch_add(1, Ordering::Relaxed)
    }

    /// One handle per open chart, the active chart's first and the rest in the
    /// order they are shown, so the active chart's history goes out first.
    pub(crate) fn open_charts(&self) -> Vec<Self> {
        let (active, open) = self.read_charts(|charts| (charts.active().clone(), charts.charts()));
        let mut handles: Vec<Self> = open
            .into_iter()
            .map(|(chart_id, chart)| self.on_chart(chart_id, chart))
            .collect();
        handles.sort_by_key(|handle| handle.chart_id != active);
        handles
    }

    /// The handle of the active chart: the registry always holds one, so
    /// unlike `for_chart` this cannot fail.
    pub(crate) fn active_chart(&self) -> Self {
        let (chart_id, chart) = self.read_charts(|charts| charts.active_chart());
        self.on_chart(chart_id, chart)
    }

    /// The market slot the shared live reads and the order ticket follow: the
    /// active chart's market, whichever chart this handle works on.
    pub(crate) fn active_market(&self) -> Arc<Mutex<MarketSnapshot>> {
        self.read_charts(|charts| {
            let (_, chart) = charts.active_chart();
            chart.market.clone()
        })
    }

    /// The handle of an open chart: `None` asks for the active chart, and an id
    /// no open chart carries is refused.
    pub(crate) fn for_chart(&self, chart_id: Option<&str>) -> Result<Self, String> {
        let Some(text) = chart_id else {
            return Ok(self.active_chart());
        };
        let wanted = super::chart_registry::ChartId::parse(text)?;
        let Some(chart) = self.read_charts(|charts| charts.slots_of(&wanted)) else {
            return Err("chart is not open".to_string());
        };
        Ok(self.on_chart(wanted, chart))
    }

    /// Whether this handle works on the active chart.
    pub(crate) fn is_active_chart(&self) -> bool {
        self.read_charts(|charts| charts.active().eq(&self.chart_id))
    }

    /// Drops the page this chart has not sent yet and the page it awaits: a
    /// page arriving for either afterwards answers nothing.
    pub(crate) fn clear_history_page_slots(&self) {
        *self
            .pending_history_page
            .lock()
            .expect("history page mutex poisoned") = None;
        *self
            .expected_history_page
            .lock()
            .expect("history page mutex poisoned") = None;
    }

    /// This handle's state on one chart: every shared slot and the registry stay
    /// the same, only the chart worked on changes.
    fn on_chart(
        &self,
        chart_id: super::chart_registry::ChartId,
        chart: super::chart_slots::ChartSlots,
    ) -> Self {
        Self {
            chart_id,
            chart,
            ..self.clone()
        }
    }

    /// Reads the chart registry and releases it before returning: the registry
    /// lock is a leaf, so it is never held while another lock is taken.
    fn read_charts<T>(&self, read: impl FnOnce(&super::chart_registry::ChartRegistry) -> T) -> T {
        let charts = self.charts.lock().expect("chart registry mutex poisoned");
        read(&charts)
    }
}

/// A bridge function works on one chart at a time, so it reads that chart's
/// slots as its own.
impl std::ops::Deref for BridgeState {
    type Target = super::chart_slots::ChartSlots;

    fn deref(&self) -> &Self::Target {
        &self.chart
    }
}

/// Takes the session gate for a command that reads or writes session-bound state:
/// the caller holds `session_work` for the rest of its critical section, so the
/// lock order (session_work → bridge state / adapter → journal) is unchanged.
pub(crate) fn session_gate(state: &BridgeState) -> Result<MutexGuard<'_, ()>, String> {
    state
        .session_work
        .lock()
        .map_err(|_| "bridge session unavailable".to_string())
}

/// A reconciliation request the session queued or awaits: the same shape in
/// both slots, kept apart only by which one holds it.
#[derive(Debug, Clone)]
pub(crate) struct PendingReconciliation {
    pub(crate) session_id: String,
    pub(crate) request: trading_core::protocol::ReconcileRequest,
}

pub(crate) type ExpectedReconciliation = PendingReconciliation;

// The fields are written on acceptance and read by unit tests only; production
// code treats the slot as a presence marker. Kept for the pending UI readout.
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub(crate) struct ValidatedOrderCheck {
    pub(crate) result: OrderCheckResult,
    pub(crate) draft_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub(crate) struct MarketSnapshot {
    pub symbol: Option<String>,
    pub timeframe: Option<String>,
    pub complete: bool,
    pub candles: Vec<MarketCandle>,
}

#[derive(Debug, Clone)]
pub(crate) struct TickProfileRequest {
    pub(crate) wire: TickHistoryRequest,
    pub(crate) settings: ProfileSettings,
}

/// What the user chose for the histogram. Part of the request, so every
/// retry, queue slot and cached completion carries the settings it was asked
/// with (the tick and bar caches hold raw data and never a built profile).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ProfileSettings {
    pub(crate) layout: RowLayout,
    /// Fraction of the total weight the value area covers, from the validated
    /// integer percent of the command.
    pub(crate) value_area: rust_decimal::Decimal,
}

impl Default for ProfileSettings {
    fn default() -> Self {
        Self {
            layout: RowLayout::default(),
            value_area: rust_decimal::Decimal::new(i64::from(DEFAULT_VALUE_AREA_PERCENT), 2),
        }
    }
}

impl TickProfileRequest {
    /// The profile configuration this request asks for on a `tick_size` grid.
    pub(crate) fn config(&self, tick_size: rust_decimal::Decimal) -> FixedRangeProfileConfig {
        FixedRangeProfileConfig {
            layout: self.settings.layout,
            tick_size,
            value_area_percent: self.settings.value_area,
        }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct CachedTickRange {
    pub(crate) range: trading_core::volume_profile::TickRange,
    pub(crate) snapshot: TickHistorySnapshot,
}

#[derive(Debug)]
pub(crate) struct ActiveTickProfile {
    pub(crate) generation: u64,
    pub(crate) request: TickProfileRequest,
    pub(crate) gaps: Vec<trading_core::volume_profile::TickRange>,
    pub(crate) parts: Vec<TickHistorySnapshot>,
    pub(crate) compact: Option<CompactTickProfile>,
    pub(crate) incomplete: bool,
    pub(crate) completed_pages: usize,
    pub(crate) loaded_ticks: usize,
}

#[derive(Debug)]
pub(crate) struct CompactTickProfile {
    pub(crate) tick_size: String,
    pub(crate) complete: bool,
    pub(crate) counts: trading_core::volume_profile::FixedRangeProfileAccumulator,
}

/// Why a full-range profile stopped. Every variant ends the profile without
/// painting a partial histogram; the distinction only informs the user which
/// constraint to relax.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TickProfileLimit {
    Pages,
    DistinctPrices,
    CountOverflow,
    TickSizeChanged,
    InvalidTick,
    UncertifiableMillisecond,
}

impl TickProfileLimit {
    /// Maps the accumulator's static error strings; unknown text is treated
    /// as an overflow-class failure rather than blamed on the price limit.
    pub(crate) fn from_accumulator_error(error: &str) -> Self {
        match error {
            "too many distinct profile prices" => Self::DistinctPrices,
            _ => Self::CountOverflow,
        }
    }

    pub(crate) fn message(self) -> String {
        match self {
            Self::Pages => format!(
                "Profile range needs more than {MAX_ACTIVE_TICK_PAGES} tick pages; select a shorter range"
            ),
            Self::DistinctPrices => format!(
                "Profile range has more than {} distinct prices; select a shorter range",
                group_thousands(MAX_PROFILE_PRICES)
            ),
            Self::CountOverflow => {
                "Profile tick counts overflowed; select a shorter range".to_owned()
            }
            Self::TickSizeChanged => {
                "Symbol tick size changed during the profile; select a shorter range".to_owned()
            }
            Self::InvalidTick => {
                "Profile range contains an unreadable tick price; select a shorter range"
                    .to_owned()
            }
            Self::UncertifiableMillisecond => {
                "A single millisecond holds more ticks than one page; select a shorter range"
                    .to_owned()
            }
        }
    }
}

fn group_thousands(value: usize) -> String {
    let digits = value.to_string();
    let mut grouped = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    grouped
}

#[derive(Debug)]
pub(crate) enum TickPageResult {
    Stale,
    Next(TickProfileRequest),
    Final(TickHistorySnapshot, TickProfileRequest),
    Streamed(CompactTickProfile, TickProfileRequest),
    Limit(TickProfileRequest, TickProfileLimit),
    Error(&'static str),
}

pub(crate) const MAX_ACTIVE_TICK_PAGES: usize = 2048;
pub(crate) const MAX_RETAINED_PROFILE_TICKS: usize = 250_000;
// Cached pages stay resident after a profile ends, so the cache is bounded tighter than
// the accumulator.
pub(crate) const MAX_CACHED_SUMMARY_PRICES: usize = 250_000;
// Exact per-price aggregation; 1M prices is a ~10,000-point span at a 0.01 tick.
pub(crate) const MAX_PROFILE_PRICES: usize = 1_000_000;

/// Longest bar series the approximate profile will page in; the bar timeframe
/// is the smallest one that keeps the range under it.
pub(crate) const MAX_PROFILE_BARS: u64 = 200_000;
/// Bar pages one approximate profile may request: the bar bound over the
/// 1000-bar page plus slack for the partial edge pages and calendar months.
pub(crate) const MAX_PROFILE_BAR_PAGES: usize = 220;
/// Bar series kept between profile requests (one per symbol and timeframe),
/// each trimmed to `MAX_PROFILE_BARS`: about 45 MB per full series.
pub(crate) const MAX_CACHED_BAR_SERIES: usize = 3;
/// Pages a refresh may page back looking for the cached series before it
/// gives up on the cache (a long pause) and fetches the range fresh.
pub(crate) const MAX_CACHE_BRIDGE_PAGES: usize = 8;
/// Coarser timeframes one approximate profile may try after the history of a
/// finer one ends inside the range. Each retry walks the whole range again,
/// but coarser timeframes need fewer pages, so the total stays near twice the
/// first walk.
pub(crate) const MAX_HISTORY_RETRIES: usize = 10;
/// The coarsest timeframe a history retry goes to: beyond a day a bar is too
/// coarse to say anything about where volume traded.
pub(crate) const COARSEST_RETRY_TIMEFRAME: &str = "D1";
/// History starts remembered between profile requests (symbol and timeframe
/// each): a few bytes apiece, so many more than series are kept.
pub(crate) const MAX_REMEMBERED_HISTORY_STARTS: usize = 64;

#[cfg(test)]
mod tests {
    use super::super::chart_registry::ChartId;
    use super::BridgeState;

    const SECOND_CHART_ID: &str = "second-chart";

    fn chart_id(text: &str) -> ChartId {
        ChartId::parse(text).expect("chart id should be valid")
    }

    /// The state with the default chart and a second one open, the second one
    /// active.
    fn state_with_second_chart_active() -> BridgeState {
        let state = BridgeState::default();
        let second = chart_id(SECOND_CHART_ID);
        state
            .charts
            .lock()
            .expect("chart registry mutex poisoned")
            .show(vec![ChartId::default(), second.clone()], second)
            .expect("showing two charts should succeed");
        state
    }

    #[test]
    fn for_chart_with_no_id_is_the_active_chart() {
        let state = state_with_second_chart_active();

        let chart = state
            .for_chart(None)
            .expect("the active chart should be open");

        assert_eq!(chart.chart_id, chart_id(SECOND_CHART_ID));
    }

    #[test]
    fn for_chart_refuses_an_id_that_is_not_open() {
        let state = state_with_second_chart_active();

        let chart = state.for_chart(Some("closed-chart"));

        assert_eq!(chart.err(), Some("chart is not open".to_string()));
    }

    #[test]
    fn the_default_handle_shares_the_slots_of_the_active_chart() {
        let state = BridgeState::default();

        let chart = state
            .for_chart(None)
            .expect("the active chart should be open");
        chart.market.lock().unwrap().symbol = Some("EURUSD".to_string());

        assert_eq!(
            state.market.lock().unwrap().symbol.as_deref(),
            Some("EURUSD")
        );
    }
}
