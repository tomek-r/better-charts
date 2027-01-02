use serde::{Deserialize, Serialize};

use super::{MessageType, TransferLimits};

/// Identity fields are bounded in UTF-8 **bytes**, as the contract specifies.
const IDENTITY_MAX_BYTES: usize = 128;

const INVALID_HISTORY_HELLO: &str = "invalid history hello";

/// The error of a permission report that names no account the session serves.
const INVALID_TRADING_PERMISSION: &str = "invalid trading permission";

/// A well-formed identity field: nonempty, trimmed, inside the byte bound.
fn valid_identity(value: &str) -> bool {
    super::bounded_id(value, IDENTITY_MAX_BYTES)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Envelope {
    pub v: u16,
    #[serde(rename = "type")]
    pub message_type: MessageType,
    pub id: String,
    pub session_id: Option<String>,
    pub sent_at_ms: i64,
    pub payload: serde_json::Value,
}

/// Wire envelope keeping `payload` as raw JSON text so high-volume market
/// frames deserialize directly into their typed struct without building an
/// intermediate `serde_json::Value` tree.
#[derive(Debug, Clone, Deserialize)]
pub struct RawEnvelope {
    pub v: u16,
    #[serde(rename = "type")]
    pub message_type: MessageType,
    pub id: String,
    #[serde(default)]
    pub session_id: Option<String>,
    pub sent_at_ms: i64,
    pub payload: Box<serde_json::value::RawValue>,
}

impl RawEnvelope {
    /// Deserializes the raw JSON payload directly into `T`.
    pub fn deserialize_payload<T: serde::de::DeserializeOwned>(
        &self,
    ) -> Result<T, serde_json::Error> {
        serde_json::from_str(self.payload.get())
    }

    /// Converts this raw envelope into an owned [`Envelope`] for handlers
    /// that inspect `serde_json::Value` directly.
    pub fn into_envelope(self) -> Result<Envelope, serde_json::Error> {
        Ok(Envelope {
            v: self.v,
            message_type: self.message_type,
            id: self.id,
            session_id: self.session_id,
            sent_at_ms: self.sent_at_ms,
            payload: serde_json::from_str(self.payload.get())?,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HelloPayload {
    pub token: String,
    pub terminal_id: String,
    pub terminal_build: u32,
    pub account_login: String,
    pub broker_server: String,
    pub chart_symbol: String,
    pub expert_version: String,
    pub trading_enabled: bool,
    #[serde(default)]
    pub transfer_limits: TransferLimits,
    /// Accepted for wire compatibility; ignored: the history capabilities are
    /// negotiated on the history connection and acked `false`.
    #[serde(default)]
    pub tick_price_counts: bool,
    /// Accepted for wire compatibility; ignored, see `tick_price_counts`.
    #[serde(default)]
    pub tick_footprint_counts: bool,
    /// The EA honors `order_close_request.volume` as a partial close.
    #[serde(default)]
    pub partial_close: bool,
    /// Accepted for wire compatibility; ignored: the history capabilities are
    /// negotiated on the history connection.
    #[serde(default)]
    pub other_symbol_series: bool,
    /// The EA pushes the chart symbol's ticks as `tick_stream` frames; used
    /// only when both peers advertise it.
    #[serde(default)]
    pub tick_stream: bool,
    /// The EA follows the feed of every open chart, listed by
    /// `chart_feeds_request`; used only when both peers advertise it.
    #[serde(default)]
    pub chart_feeds: bool,
    /// The EA sends the prices of the symbols a watchlist shows, listed by
    /// `watch_quotes_request`; used only when both peers advertise it.
    #[serde(default)]
    pub watch_quotes: bool,
    /// Standard MT5 periods supported by this EA.
    pub supported_timeframes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HelloAckPayload {
    pub heartbeat_interval_ms: u64,
    pub heartbeat_timeout_ms: u64,
    pub trading_enabled: bool,
    #[serde(default)]
    pub transfer_limits: TransferLimits,
    /// Always `false`: the EA serves no history; the history capability is
    /// negotiated on the history connection.
    #[serde(default)]
    pub tick_price_counts: bool,
    /// Always `false`, see `tick_price_counts`.
    #[serde(default)]
    pub tick_footprint_counts: bool,
    #[serde(default)]
    pub partial_close: bool,
    /// Always `false`, see `tick_price_counts`.
    #[serde(default)]
    pub other_symbol_series: bool,
    /// The EA pushes the chart symbol's ticks as `tick_stream` frames; used
    /// only when both peers advertise it.
    #[serde(default)]
    pub tick_stream: bool,
    /// The EA follows the feed of every open chart, listed by
    /// `chart_feeds_request`; used only when both peers advertise it.
    #[serde(default)]
    pub chart_feeds: bool,
    /// The EA sends the prices of the symbols a watchlist shows, listed by
    /// `watch_quotes_request`; used only when both peers advertise it.
    #[serde(default)]
    pub watch_quotes: bool,
}

/// The history reader's handshake on its own connection: it names the EA
/// session it serves and the history traffic it can carry. It never trades, so
/// it has no chart, permissions or execution capabilities.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryHelloPayload {
    /// Shared secret of this installation; must equal the EA's expected token.
    pub token: String,
    /// MT5 terminal installation the service runs in.
    pub terminal_id: String,
    /// Build number of that MT5 terminal.
    pub terminal_build: u32,
    /// Broker account login the service serves.
    pub account_login: String,
    /// Broker server of that account.
    pub broker_server: String,
    /// The history reader's own module version, MT5's `X.YYY` format.
    pub history_reader_version: String,
    /// Byte and tick limits the service offers; negotiated like the EA's.
    #[serde(default)]
    pub transfer_limits: TransferLimits,
    /// The service serves exact price summaries for tick pages.
    #[serde(default)]
    pub tick_price_counts: bool,
    /// The service sums footprint volumes per price and side; a footprint page
    /// is requested only when both peers advertise this.
    #[serde(default)]
    pub tick_footprint_counts: bool,
    /// The service serves older-history pages for a symbol other than the
    /// chart's, which the desktop's indicator series route needs.
    #[serde(default)]
    pub other_symbol_series: bool,
}

impl HistoryHelloPayload {
    /// True only when the service names the live EA session's terminal,
    /// account and broker — the rule that keeps a service of another terminal
    /// or account off that session.
    pub fn binds_to(&self, terminal_id: &str, account_login: &str, broker_server: &str) -> bool {
        self.terminal_id == terminal_id
            && self.account_login == account_login
            && self.broker_server == broker_server
    }

    /// Refuses a blank token, a malformed identity or transfer limits the
    /// session cannot honour.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.token.trim().is_empty()
            || !valid_identity(&self.terminal_id)
            || !valid_identity(&self.account_login)
            || !valid_identity(&self.broker_server)
        {
            return Err(INVALID_HISTORY_HELLO);
        }
        self.transfer_limits.validate()
    }
}

/// The host's answer to `history_hello`: the negotiated limits, capabilities
/// and heartbeat cadence of the history connection. Its envelope `session_id`
/// is the live EA session the connection is bound to.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryHelloAckPayload {
    /// How often the service sends a `heartbeat` on this connection.
    pub heartbeat_interval_ms: u64,
    /// Silence on this connection after which the host drops it.
    pub heartbeat_timeout_ms: u64,
    /// Negotiated byte and tick limits of this connection.
    pub transfer_limits: TransferLimits,
    /// Both peers serve exact price summaries for tick pages.
    pub tick_price_counts: bool,
    /// Both peers serve footprint pages summed per price and side.
    pub tick_footprint_counts: bool,
    /// Both peers serve older-history pages for any symbol.
    pub other_symbol_series: bool,
}

/// One EA observation of the **active symbol's** trading session, carried on
/// the 2-second heartbeat. The EA derives `is_open` from
/// `SymbolInfoSessionTrade` evaluated at `server_time_ms` (broker server time),
/// combined with the symbol's `SYMBOL_TRADE_MODE`. Rust treats an absent or
/// symbol-mismatched observation as unknown and fails closed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MarketSessionStatus {
    pub symbol: String,
    /// True only while the broker's trade session for `symbol` is open.
    pub is_open: bool,
    /// Raw `ENUM_SYMBOL_TRADE_MODE` (`SYMBOL_TRADE_MODE_DISABLED = 0`).
    pub trade_mode: u32,
    /// Broker server time at which `is_open` was evaluated (Unix milliseconds).
    pub server_time_ms: i64,
}

impl MarketSessionStatus {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.symbol.trim().is_empty() || self.symbol.len() > 128 {
            return Err("invalid market session symbol");
        }
        if self.server_time_ms < 0 {
            return Err("invalid market session server time");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeartbeatPayload {
    pub sequence: u64,
    pub terminal_connected: bool,
    pub account_connected: bool,
    pub broker_server: String,
    /// Optional EA observation of the active symbol's trade session. Absent on
    /// older EAs, which Rust treats as unknown and fails closed.
    #[serde(default)]
    pub market_session: Option<MarketSessionStatus>,
    /// The trade session of every symbol the EA follows, the active symbol's
    /// included; absent on EAs that follow one feed. The order gate reads
    /// `market_session` alone.
    #[serde(default)]
    pub market_sessions: Option<Vec<MarketSessionStatus>>,
    /// The broker server's UTC offset in minutes, reported by the EA itself
    /// (`TimeTradeServer() - TimeGMT()` rounded to 15 minutes). Absent on older
    /// EAs; it is a heartbeat field because DST can change it mid-session.
    #[serde(default)]
    pub broker_utc_offset_minutes: Option<i32>,
}

const INVALID_MARKET_SESSIONS: &str = "invalid market sessions";

/// At most one session per followed feed, each valid and named once.
fn validate_market_sessions(sessions: &[MarketSessionStatus]) -> Result<(), &'static str> {
    if sessions.len() > super::MAX_CHART_FEEDS {
        return Err(INVALID_MARKET_SESSIONS);
    }
    let mut symbols = std::collections::HashSet::new();
    for session in sessions {
        session.validate().map_err(|_| INVALID_MARKET_SESSIONS)?;
        if !symbols.insert(session.symbol.as_str()) {
            return Err(INVALID_MARKET_SESSIONS);
        }
    }
    Ok(())
}

impl HeartbeatPayload {
    pub fn validate(&self) -> Result<(), &'static str> {
        if let Some(session) = self.market_session.as_ref() {
            session.validate()?;
        }
        if let Some(sessions) = self.market_sessions.as_deref() {
            validate_market_sessions(sessions)?;
        }
        if let Some(offset) = self.broker_utc_offset_minutes {
            if offset % 15 != 0 || offset.abs() > 14 * 60 {
                return Err("invalid broker utc offset");
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeartbeatAckPayload {
    pub sequence: u64,
}

/// The EA's report of the account's MT5 trading permission. It travels the
/// open connection whenever the permission flips, so the host re-evaluates its
/// dispatch gate without the EA reconnecting — a reconnect reloads the chart.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TradingPermissionPayload {
    /// True while MT5 lets this account's EA send trade requests.
    pub trading_enabled: bool,
    /// Broker account login the permission was read from; it must name the
    /// live session's account, or the session ends.
    pub account_login: String,
    /// Broker server of that account.
    pub broker_server: String,
}

impl TradingPermissionPayload {
    /// Refuses a malformed identity: a permission that names no account never
    /// reaches the dispatch gate.
    pub fn validate(&self) -> Result<(), &'static str> {
        if !valid_identity(&self.account_login) || !valid_identity(&self.broker_server) {
            return Err(INVALID_TRADING_PERMISSION);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorPayload {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    MalformedFrame,
    FrameTooLarge,
    InvalidMessage,
    UnsupportedVersion,
    AuthFailed,
    HandshakeRequired,
    SessionMismatch,
    InternalError,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{decode_json, MarketTick, TickHistorySnapshot, PROTOCOL_VERSION};

    /// A `tick_history_snapshot` frame as the bridge frames it: an envelope
    /// whose payload is one page of ticks.
    fn tick_snapshot_wire() -> String {
        let snapshot = TickHistorySnapshot {
            request_id: "rust-ticks-1".to_owned(),
            symbol: "EURUSD".to_owned(),
            from_ms: 1_700_000_000_000,
            to_ms: 1_700_000_001_000,
            tick_size: "0.00001".to_owned(),
            complete: true,
            synchronized: true,
            ticks: vec![MarketTick {
                time_ms: 1_700_000_000_500,
                bid: "1.10000".to_owned(),
                ask: "1.10010".to_owned(),
                last: "1.10005".to_owned(),
                volume: 1,
                volume_real: "1".to_owned(),
                flags: 0,
            }],
        };
        serde_json::to_string(&Envelope {
            v: PROTOCOL_VERSION,
            message_type: MessageType::TickHistorySnapshot,
            id: "rust-ticks-1".to_owned(),
            session_id: Some("session-1".to_owned()),
            sent_at_ms: 1_700_000_001_000,
            payload: serde_json::to_value(snapshot).expect("snapshot encodes"),
        })
        .expect("envelope encodes")
    }

    /// A permission reported for the test account.
    fn permission(trading_enabled: bool) -> TradingPermissionPayload {
        TradingPermissionPayload {
            trading_enabled,
            account_login: "001234".to_owned(),
            broker_server: "Broker-Demo".to_owned(),
        }
    }

    #[test]
    fn trading_permission_round_trips_over_the_wire() {
        let wire = serde_json::to_value(permission(false)).expect("serialize permission");
        let decoded: TradingPermissionPayload =
            serde_json::from_value(wire).expect("deserialize permission");
        assert!(!decoded.trading_enabled);
        assert_eq!(decoded.account_login, "001234");
        assert_eq!(decoded.broker_server, "Broker-Demo");
        assert_eq!(decoded.validate(), Ok(()));
    }

    #[test]
    fn trading_permission_refuses_a_malformed_identity() {
        let blank = TradingPermissionPayload {
            account_login: " ".to_owned(),
            ..permission(true)
        };
        assert_eq!(blank.validate(), Err(INVALID_TRADING_PERMISSION));
        let oversized = TradingPermissionPayload {
            broker_server: "x".repeat(129),
            ..permission(true)
        };
        assert_eq!(oversized.validate(), Err(INVALID_TRADING_PERMISSION));
    }

    #[test]
    fn raw_envelope_payload_decodes_like_the_value_payload() {
        let wire = tick_snapshot_wire();
        let raw: RawEnvelope = decode_json(wire.as_bytes()).expect("raw envelope decodes");
        let envelope: Envelope = decode_json(wire.as_bytes()).expect("envelope decodes");
        assert_eq!(raw.v, envelope.v);
        assert_eq!(raw.message_type, envelope.message_type);
        assert_eq!(raw.id, envelope.id);
        assert_eq!(raw.session_id, envelope.session_id);
        assert_eq!(raw.sent_at_ms, envelope.sent_at_ms);

        let from_raw = raw
            .deserialize_payload::<TickHistorySnapshot>()
            .expect("raw payload decodes");
        let from_value =
            serde_json::from_value::<TickHistorySnapshot>(envelope.payload).expect("decodes");
        assert_eq!(from_raw, from_value);
        assert_eq!(from_raw.ticks.len(), 1);
        assert_eq!(from_raw.symbol, "EURUSD");
    }

    #[test]
    fn into_envelope_matches_the_whole_frame_decode() {
        let wire = tick_snapshot_wire();
        let raw: RawEnvelope = decode_json(wire.as_bytes()).expect("raw envelope decodes");
        let expected: Envelope = decode_json(wire.as_bytes()).expect("envelope decodes");
        let converted = raw.into_envelope().expect("raw envelope converts");
        assert_eq!(converted.v, expected.v);
        assert_eq!(converted.message_type, expected.message_type);
        assert_eq!(converted.id, expected.id);
        assert_eq!(converted.session_id, expected.session_id);
        assert_eq!(converted.sent_at_ms, expected.sent_at_ms);
        assert_eq!(converted.payload, expected.payload);
    }
}

#[cfg(test)]
#[path = "control_tests.rs"]
mod control_tests;
