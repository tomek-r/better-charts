# Bridge Protocol v1

The local TCP contract between `BetterChartsBridge` (MT5 EA/client) and the
Rust desktop backend (server). This reference describes current wire behavior;
all examples below the envelope show **payloads only**. Rust models and
validation live in [`protocol`](../../crates/trading-core/src/protocol/mod.rs).

## Transport and envelope

- Default endpoint: `127.0.0.1:8765`; the server accepts loopback addresses only.
- Frame: **4-byte unsigned big-endian length + UTF-8 JSON**. Length excludes
  the header. Handle fragmented headers/payloads and coalesced frames.
- Payload length is `1..=1 MiB` before negotiation. After the handshake, use
  the negotiated byte limit. Empty or oversized frames are protocol errors.
- Decimal prices, volumes, and money are strings; integer counters and
  timestamps are JSON numbers. Timestamps are Unix milliseconds; volume is
  MT5 lots. UI units are `lots × contract_size`.
- Identity fields use nonempty trimmed strings, bounded to 128 UTF-8 bytes
  where validated. Free-text messages/comments are bounded to 256 characters.
- Unknown fields are ignored; unknown message types and missing required
  fields are rejected. Preserve optional-field defaults and `null` semantics.

```json
{
  "v": 1,
  "type": "heartbeat",
  "id": "ea-42",
  "session_id": "opaque-session-id",
  "sent_at_ms": 1770000000000,
  "payload": {"sequence": 1, "terminal_connected": true,
    "account_connected": true, "broker_server": "Broker-Demo",
    "market_session": {"symbol": "NAS100", "is_open": true, "trade_mode": 4,
      "server_time_ms": 1770000000000},
    "broker_utc_offset_minutes": 180}
}
```

`v` is always `1`; `id` identifies a message within the connection (correlated
tick errors reuse the request ID). `session_id` is `null` for `hello` and
pre-session errors, then the value assigned by Rust. Message IDs correlate
requests; persistent trading identity uses `command_id`.

## Handshake and heartbeat

The EA sends `hello` first, within 3 seconds of connecting. Rust validates the
version/token, binds the session to the account and broker, and returns
`hello_ack`. Invalid authentication/version closes the connection. A valid new
connection replaces the active session; account or broker changes require
reconnection. Tokens must never appear in logs or errors; a nonempty expected
token is required outside development builds.

**`hello` payload:**

```json
{
  "token": "example-token", "terminal_id": "installation-instance-id", "terminal_build": 5000,
  "account_login": "12345678", "broker_server": "Broker-Demo", "chart_symbol": "NAS100",
  "expert_version": "1.032", "trading_enabled": false,
  "transfer_limits": {"max_frame_bytes": 8388608, "max_ticks_per_page": 262144},
  "partial_close": true,
  "tick_stream": true,
  "chart_feeds": true,
  "watch_quotes": true,
  "supported_timeframes": ["M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20", "M30",
    "H1", "H2", "H3", "H4", "H6", "H8", "H12", "D1", "W1", "MN1"]
}
```

**`hello_ack` payload:**

```json
{
  "heartbeat_interval_ms": 2000, "heartbeat_timeout_ms": 6000, "trading_enabled": false,
  "transfer_limits": {"max_frame_bytes": 8388608, "max_ticks_per_page": 262144},
  "tick_price_counts": false, "tick_footprint_counts": false, "partial_close": true,
  "other_symbol_series": false, "tick_stream": true, "chart_feeds": true,
  "watch_quotes": true
}
```

Since EA 1.022 the EA no longer sends `tick_price_counts`,
`tick_footprint_counts` or `other_symbol_series` in its `hello`: it serves no
history, and those capabilities are negotiated on the history connection (see
"History connection"). An older EA that still advertises them is ignored and
acked `false` in `hello_ack`; EA 1.022 ignores the three fields the host still
sends there.

The EA's `hello.trading_enabled` is a permission snapshot: MT5 must be connected
with a nonzero account login, and terminal Algo Trading, EA trading, account
trading, and account expert trading must all be allowed. The EA rechecks these
permissions before accepting and dispatching commands. A change of this
permission mid-session needs no reattach: since EA 1.026 the EA reports it with
`trading_permission` (below) over the open connection. The app exposes the last
reported value to the UI as `tradingEnabled` (display only).
`hello_ack.trading_enabled` advertises
the server's permission; the app's local Settings permission is an additional
startup restriction, optionally overridden with `MT5_BRIDGE_TRADING_ENABLED`.
Neither flag submits a command or bypasses execution gates.

**`trading_permission` payload (EA → Rust, EA 1.026+):**

```json
{"trading_enabled": false, "account_login": "12345678", "broker_server": "Broker-Demo"}
```

The EA sends it when the permission differs from the value it last reported, for
example after the Algo Trading button is switched. EA 1.008 to 1.025 reconnected
instead, which made the app load the whole chart again. The session, the chart's
window, its live feed and the history connection stay as they are. The order side
starts over exactly as it does for a new session: queued commands are dropped
(`QueueDropped`), a command in flight becomes `unknown` and is never retried, a
validated OrderCheck is discarded, the dispatch gate takes the new value, and Rust
sends a fresh `reconcile_request`; nothing dispatches before it is answered
completely. An answer to the earlier request is ignored.

Rust ends the session when the account or server is not the session's own, and
answers a malformed payload with `INVALID_MESSAGE` before ending it. The EA still
reconnects (`trading permission changed`) when the terminal lost its broker
connection since the hello, because the new session's window refills the bars the
chart missed, and when the frame cannot be sent.

The app requires an exact EA `expert_version` match (`1.032` for this build).
Since EA 1.023 the EA serves no history at all: every `history_request` and
every `tick_history_request` that reaches its socket is answered with the
correlated error `history is served by the history reader` (see "History
connection"), so that request fails and the session stays up. The chart's
window comes from the history reader too, and the EA starts its live feed for it
only when the host sends `chart_feed_request` (see "Chart feed"). The EA's one
bar read is its live-feed `CopyRates` of the current bar, which it skips while
`SeriesInfoInteger(SERIES_SYNCHRONIZED)` reports the series unready, so an
unsynchronized series cannot hold its timer. The expected version lives in
`config/mq5-versions.json`; a regression guard checks that the EA's
`BRIDGE_EXPERT_VERSION` matches it. The EA uses that same macro
for its MT5 display version (`#property version`) and the handshake. Versions use
MT5's two-part numeric format (for example, `1.001`); this is independent of the
desktop app version. The version is checked before the full handshake schema so an older EA missing new fields
still reports the required and installed versions, with update instructions.
Missing or malformed versions are rejected without echoing arbitrary values.
EA 1.022 and earlier also sent `tick_reader_version`, the version of the
removed `BetterChartsTickHistoryReader` indicator; the host no longer checks it
and ignores the field, and such an EA is refused for its own version anyway.
Other malformed handshakes include recompile/reattach instructions.
The EA version refusal and the refusal of an outdated history reader mark the
Tauri `bridge-status` payload with `componentOutdated: true` (camelCase, beside
`message`); every other status carries `false`, and a successful handshake,
disconnect, bind retry or a history reader binding clears it. The history
reader's refusal reports on the live session's status, whose state stays
`connected`, and only while no reader is bound; an old reader beside a working
one publishes nothing. The UI acts on that flag — never on the message text —
and offers the setup guide's automatic install for it.
A token refusal marks the same payload with `tokenMismatch: true` instead (never
together with `componentOutdated`), so the setup screen can say the EA presented
a different token and point at the guide's install, which hands it the current
one. It is cleared by the same events. A successful restart from the setup guide
also clears a refusal that belonged to the terminal it just stopped and reports
`connecting` again, so the flags never describe a terminal that is gone.

### Negotiated capabilities

| Capability | Rule |
| --- | --- |
| `transfer_limits` | Negotiate each limit as the minimum of both peers' values; apply only after `hello_ack`. |
| Missing `transfer_limits` | Use 1 MiB / 5,000 ticks per page. |
| Current defaults | 8 MiB / 262,144 ticks per page. |
| Valid limits | Rust frame bytes: `1024..=2147483643`; EA frame MiB: `1..=2047`; ticks: `1..=262144` (`u32`; a peer advertising more is rejected). Invalid limits reject the handshake. The frame bounds, the 8 MiB default and the `1..=1000` history page and the `initialHistoryBars` handshake window (`1..=historyBars`, currently 300) and the `ticksPerPage` default/max (262,144; the EA input keeps its own literal) live once in `config/bridge.json`, as does the desktop-only `tickProfile.maxEstimatedTicks` budget (30,000,000; the EA never reads it), embedded by `crates/trading-core/src/protocol/limits.rs` and imported by `apps/desktop/src/shared/bridge/config.ts`. |
| `tick_price_counts` | Negotiated on the history connection, not the EA: the history reader's `history_hello` advertises it, and the host serves exact price summaries exactly when the bound reader does. EA 1.022+ no longer sends the `hello` field; an older EA's field is ignored and acked `false`. Raw tick pages remain supported. |
| `tick_footprint_counts` | Negotiated on the history connection, not the EA: the history reader's `history_hello` advertises it, and the host asks for counted pages exactly when the bound reader does. The reader sums footprint volumes per price and side, see "Footprint counts" below. EA 1.022+ no longer sends the `hello` field; an older EA's field is ignored and acked `false`. Raw tick pages and exact price summaries are unaffected. |
| `partial_close` | Defaults to `false` when absent from `hello`. Rust echoes the negotiated value in `hello_ack`, publishes it as `partialClose` on the bridge status and resets it when the session ends. An EA without it ignores `order_close_request.volume` and would close the whole position, so Rust rejects every partial close unless it is `true`. |
| `other_symbol_series` | Negotiated on the history connection, not the EA: the history reader's `history_hello` advertises it, the host echoes the offered value in `history_hello_ack`, publishes it as `otherSymbolSeries` on the bridge status and clears it when the binding or the session ends. A reader without it serves older-history pages for the chart symbol only, so the desktop's `request_indicator_series` rejects every other symbol unless it is `true`. EA 1.022+ no longer sends the `hello` field; an older EA's field is ignored and acked `false`. A stray other-symbol `history_request` page reaching the EA is answered with the correlated error `history is served by the history reader`. |
| `tick_stream` | Defaults to `false` when absent from `hello`. Rust echoes the negotiated value in `hello_ack` and resets it when the session ends. The capability is internal: it is not published on the bridge status and reaches no frontend type. When it is `true` the EA pushes the chart symbol's ticks as `tick_stream` frames (see "Live tick stream" under "Tick history"), and a frame a session did not negotiate is refused. |
| `chart_feeds` | Defaults to `false` when absent from `hello`. Rust echoes the negotiated value in `hello_ack` and resets it when the session ends. When it is `true` the host sends `chart_feeds_request`, the feeds of every open chart (see "Chart feed"); otherwise it sends `chart_feed_request` for the active chart alone, and the other charts stand still. |
| `watch_quotes` | Defaults to `false` when absent from `hello`. Rust echoes the negotiated value in `hello_ack` and resets it when the session ends. When it is `true` the host may send `watch_quotes_request` (see "Watchlist prices"); a `watch_quotes` frame a session did not negotiate is refused. |
| `hello.supported_timeframes` | Required list of the EA's supported MT5 period codes. Must be a nonempty, unique subset of the standard periods and include `M1`. Missing, `null` or invalid advertisements reject the handshake. Published as `supportedTimeframes` on the Tauri bridge status; history commands reject periods the connected EA did not advertise. |

Rust frame configuration uses Settings or the `MT5_BRIDGE_MAX_FRAME_BYTES`
override; EA inputs are
`InpBridgeMaxFrameMiB` and `InpBridgeMaxTicksPerPage`. Large frames must not be
sent before acknowledgement.

`heartbeat` contains `sequence`, `terminal_connected`, `account_connected`,
`broker_server`, the optional `market_session` observation described below,
and the optional `broker_utc_offset_minutes`: the broker server's UTC offset as
an integer number of minutes, `TimeTradeServer() - TimeGMT()` rounded to the
nearest 15 minutes (EA 1.011). It is a heartbeat field because DST can change
it mid-session. Rust rejects a value that is not a multiple of 15 or lies
outside -840..=840 like a malformed heartbeat; `null` or an absent field means
unknown. The app only carries it in the bridge status for display.
`heartbeat_ack` contains the same `sequence`. The interval is 2 seconds and
timeout is 6 seconds. Heartbeats check transport liveness;
market/account/portfolio publication runs independently. Reconnect delays are
1, 2, 4, 8, then 10 seconds; a successful handshake resets backoff.
If the desktop cannot bind the local bridge port, it also retries at
1, 2, 4, 8, then 10-second intervals. The bridge reports the bind error while
waiting, then connecting once listening.
Only an accepted EA handshake makes it connected. Invalid address configuration
remains an error and requires correction.

### History connection

History is served by a separate MT5 program — the history reader — which opens
a connection of its own to the same port. Taking the history work off the EA's
thread keeps the chart's window, long tick pages, older-history pages and
profile bar pages out of the EA's timer queue, so heartbeats, quotes and
commands keep flowing while the chart loads history. The reader serves history
and nothing else: it never trades and never receives an execution message.

The program is `BetterChartsHistoryReader` (`mql5/bridge/Experts`), an expert
advisor that runs on a chart of its own, because MT5 allows one expert per
chart. Every expert has a thread of its own, so it reads ticks with
`CopyTicks` and bars with `CopyRates` directly and serialises every answer
in the formats the EA used to produce. It takes the same bridge inputs as the
EA (`InpBridgeHost`, `InpBridgePort`, `InpBridgeToken`,
`InpBridgeMaxFrameMiB`, `InpBridgeMaxTicksPerPage`) and works its socket from
a millisecond timer (`BRIDGE_IDLE_MS`). It is the only program that serves
history (owner decisions 2026-12-15: no EA fallback, and 2026-12-16: an expert
instead of an MQL5 Service, which MT5 offers no documented way to start);
since EA 1.023 the EA contains no history-serving code, and the host never
sends it a history request. The bridge EA starts the reader itself, outside
the protocol: once the host has acknowledged it, it opens the reader on a chart
of its own from its own template, so both run with the same inputs (see
`mql5/bridge/README.md`). Two readers would replace each other's history
connection, so the one on the older chart removes itself.

Its first frame is `history_hello`, sent with the envelope `session_id` `null`
like the EA's `hello`.

**`history_hello` payload:**

```json
{
  "token": "example-token", "terminal_id": "installation-instance-id",
  "terminal_build": 5000, "account_login": "12345678",
  "broker_server": "Broker-Demo", "history_reader_version": "1.009",
  "transfer_limits": {"max_frame_bytes": 8388608, "max_ticks_per_page": 262144},
  "tick_price_counts": true, "tick_footprint_counts": true,
  "other_symbol_series": true
}
```

`history_reader_version` is the reader's own version in MT5's two-part numeric
format (for example `1.001`). The reader advertises no chart, no timeframe list
and no trading permission, because it neither serves the chart feed nor trades.

**`history_hello_ack` payload:**

```json
{
  "heartbeat_interval_ms": 2000, "heartbeat_timeout_ms": 6000,
  "transfer_limits": {"max_frame_bytes": 8388608, "max_ticks_per_page": 262144},
  "tick_price_counts": true, "tick_footprint_counts": true,
  "other_symbol_series": true
}
```

The ack's envelope `session_id` is the **live EA session** the connection is
bound to — the reader never gets a session of its own. A refusal is an `error`
frame whose envelope `session_id` stays `null`.

The reader and the EA reconnect on their own timers, so the reader can connect
first. Rust then holds its otherwise valid `history_hello` for up to 2.5 s and
answers it as soon as an EA session goes live. Without one it refuses the reader
with `HANDSHAKE_REQUIRED` (`no live bridge session`), before the reader's own 3 s
handshake timeout, and the reader retries on its reconnect delay.

Rust accepts a `history_hello` only when a live EA session exists, when its
`terminal_id`, `account_login` and `broker_server` all equal that session's
(checked by `HistoryHelloPayload::binds_to`), when it carries the same token as
the EA's handshake, and when `history_reader_version` equals
`historyReaderVersion` from `config/mq5-versions.json` exactly. A reader of
another terminal, account or broker therefore never attaches to the session, and
an outdated reader is refused instead of answering pages. That version refusal
reports `componentOutdated: true` and the message naming the required and
installed versions on the live session's `bridge-status`, whose state stays
`connected`, unless a reader is already bound; a later binding clears both.
Payload validation refuses a blank token, a malformed identity field and
transfer limits outside the valid ranges. `transfer_limits` combine the host's
frame budget with the reader's offer as the minimum of both values, and
`tick_price_counts`, `tick_footprint_counts` and `other_symbol_series` are
echoed as offered: the host serves a history capability exactly when the bound
reader reports it can, and clears all three when the binding ends.

A reader whose negotiated `transfer_limits` fall below the live session's in
either field is refused with `INVALID_MESSAGE`
(`history reader does not cover the live session`): it would answer the pages
the session already allows too small, so it is refused instead of binding it.

The binding lasts as long as the bound EA session. The connection closes when
that session ends or is replaced by a handshake of another terminal, account or
broker, and a newer history connection replaces an older one.

Only the history connection serves history. Its socket writes every history
read: the chart's window `history_request` (written first on a newly bound
connection), `history_request` pages with `before_ms` for any symbol (lazy
loading and the desktop's indicator series), every `tick_history_request` page —
those that follow the live feed included (the chart's tick-bar tail, the chart
footprint's forming bar and the open price profile), whether raw, exact price
summaries or footprint summaries — the profile's bar pages and the tick
profile's own tick pages. The EA's socket never writes a history request: it
keeps `chart_feed_request`, symbol info and search, risk, order-check,
reconciliation and execution messages. A history request that does reach the
EA's socket anyway is answered there with the correlated error
`history is served by the history reader` — envelope `id` = the request id —
so that request fails and the session stays up. Snapshots and correlated errors
travel back on the history connection; answers are matched by request id. No
quote, account, portfolio, reconciliation, risk, order-check or order message is
ever sent on the history socket.

MT5 serves one tick history request per program at a time, and the reader
serves its tick reads one at a time: the history connection's one tick slot
holds both the indicator ticks pages and the tick profile's page, which share
that slot with each other. A window request clears the page slots when it is
queued, so a page for the previous symbol or timeframe is never written to the
history socket.

While no history connection is bound, history requests stay queued: the latest
request per key still wins and the slots still apply the same one-request rule,
but nothing of the history group is written to any socket. The reader that
binds next receives them on its first flush, the chart's window first, so a
terminal without the running reader shows no candles and starts no live feed
rather than falling back to the EA.

The reader exchanges `heartbeat` and `heartbeat_ack` at the same interval and
timeout as the EA. Any frame received resets the connection's silence clock.
While the connection has a request of its own awaited, the silence limit is the
tick answer timeout (150 s) instead of the six-second heartbeat timeout: MT5 can
block the reader for tens of seconds on a history read, during which it cannot
heartbeat.

When the history connection ends for any reason — the socket closes, the silence
limit passes, a newer history connection replaces it, or the session ends —
every request it wrote that is still awaited returns to waiting, so the next
reader connection to bind writes it again under a fresh id: the chart's window,
the older-history page, the profile's bar page and the tick profile's page go back to
their pending slots unless a newer one already waits (and not when the tick
profile's generation has moved on), and the indicator series and indicator tick
requests simply wait for a new claim. A session end hands nothing back, because
the session reset already cleared every slot.

### Chart feed

The chart's live feed — `quote_update`, `bar_update` and `tick_stream` —
follows the window the history reader delivered. When the host accepts the
window's `history_snapshot`, it writes `chart_feed_request` on the EA's
socket (envelope id `rust-chart-feed-<n>`, the EA session's `session_id`):

```json
{"symbol": "NAS100", "timeframe": "M1"}
```

The EA does not answer it. It resets its feed state, selects the symbol into
Market Watch and from then on streams that symbol and timeframe; an unsupported
timeframe is refused with `INVALID_MESSAGE` (`unsupported timeframe`), and a
symbol the terminal does not have leaves the feed stopped with a journal line.
Only the latest request counts, and a session reset clears an unsent one. Until
the first `chart_feed_request` the EA streams nothing. Frames of the previous
feed can still arrive after a new `chart_feed_request` was written. The host
drops a `quote_update`, `bar_update` or `tick_stream` frame of another symbol,
and a `bar_update` of another timeframe, without ending the session, while a
malformed `bar_update` still fails closed.

An EA that negotiated `chart_feeds` follows every open chart at once. The host
then writes `chart_feeds_request` instead (envelope id
`rust-chart-feeds-<n>`): the full list, `1..=8` feeds, each symbol and
timeframe once, plus the symbol orders are placed on:

```json
{"feeds": [{"symbol": "NAS100", "timeframe": "M1"}, {"symbol": "EURUSD", "timeframe": "H1"}],
 "active_symbol": "NAS100"}
```

The latest list replaces the one before. A feed in both lists keeps its state,
so its last quote and bar are not sent again; the host hands a chart that joins
a followed symbol the quote it already holds. Quotes and `tick_stream` frames
are sent once per symbol, `bar_update` once per symbol and timeframe, and each
open chart takes the frames of what it shows. `active_symbol` is `null` while
the active chart shows no window. The host writes the list when any open
chart's window is accepted and when the open charts or the active one change.
A list that breaks a rule is refused whole with `INVALID_MESSAGE`
(`invalid chart feeds request`) and changes nothing; a symbol the terminal does
not have is left out with a journal line and never stops the others.

On every timer turn the EA runs waiting order commands before market data,
polls the active symbol first and gives the other symbols at most 12 ms between
them, going on the next turn with the symbol it stopped at.

### Watchlist prices

With the `watch_quotes` capability (EA 1.032+) the host names the symbols a watchlist shows (envelope id
`rust-watch-quotes-<n>`):

```json
{"symbols": ["EURUSD", "NAS100", "NOSUCH"]}
```

The latest list replaces the one before, an empty list stops the feed, and a session reset clears it. Names are
unique, not blank and at most 128 bytes. A malformed list is refused whole with `INVALID_MESSAGE`
(`invalid watch quotes request`) and changes nothing. The EA answers with `watch_quotes` frames:

```json
{"quotes": [
  {"symbol": "EURUSD", "tick": {"time_ms": 1767312000123, "bid": "1.10250", "ask": "1.10262", "last": "0.00000"},
   "chart_mode": 0, "is_open": true},
  {"symbol": "NAS100", "tick": null, "chart_mode": 1, "is_open": false}],
 "unavailable": ["NOSUCH"]}
```

- Each symbol is sent once after a request, then only when its bid, ask, last or `is_open` changed. Sending the same
  list again therefore asks for every value again.
- `tick` is `null` while MT5 has no price. `chart_mode` is the raw `ENUM_SYMBOL_CHART_MODE`. `is_open` follows the
  rules of "Market session" below and is checked at most every 2 seconds per symbol.
- `unavailable` names a symbol the terminal does not have, once. A frame holds at least one entry and names a symbol
  once. The host drops entries of symbols outside its latest list.
- A watched symbol is added to Market Watch, because MT5 gives no prices otherwise. It is not removed again.
- The EA polls the list last in a timer turn, in rounds at least 250 ms apart and at most 4 ms per turn, and not at all
  while an order command runs or waits.
- The prices are display only. The order ticket, risk preview and dispatch gates never read them.

The desktop command `watch_quotes(symbols)` sends the list. The event `watch-quotes` carries
`{quotes: [{symbol, lastPrice, timeMs, isOpen, change, changePercent}], unavailable: [symbol]}`. `lastPrice` is the last
price for a symbol MT5 charts by last price and the bid for every other, and `null` while there is none.

`change` and `changePercent` are decimal strings against the previous daily close, computed by the desktop backend. They
are `null` while that close is unknown, never zero. The backend reads the close itself, as a two-bar `D1` page under the
id `rust-watch-daily-<n>` with `wait_ms: 0`: one symbol at a time, only for a symbol with a price, and only while no other
history request is awaited, so a chart never queues behind a daily series MT5 still has to build. A read that fails is
asked again after at least 10 seconds, and a symbol's close is read again once its tick is a day past its newest daily
bar. An answer publishes that symbol's quote again. The EA never reads daily bars.

### Market session

The EA evaluates the active symbol's broker trade session on every heartbeat
and reports it as an optional `market_session` object: `symbol`, `is_open`,
`trade_mode` (raw `ENUM_SYMBOL_TRADE_MODE`), and `server_time_ms` (broker server
time at which `is_open` was evaluated). The EA derives `is_open` from
`SymbolInfoSessionTrade` at `TimeTradeServer()` — checking the current weekday
and the previous weekday so an overnight session that started before midnight
still counts — and closes it when `SYMBOL_TRADE_MODE_DISABLED` is set. `null`
or an absent field means unknown. The chart legend's dot shows this state for
the symbol on screen: green when it is open, red when it is closed, grey while
it is unknown. Because MT5's weekly schedule does not carry bank holidays or
early closures when a broker leaves `SYMBOL_TRADE_MODE` enabled, the chart
legend dot (display only) also shows closed (`Market closed (no recent
quotes)`) when an open-schedule symbol's latest quote is at least 30 minutes
behind `server_time_ms`; the order submission gate continues to read
`market_session` alone and relies on broker rejection for unannounced holidays.

An EA that negotiated `chart_feeds` also sends `market_sessions`: one such
object per followed symbol, at most eight and no symbol twice, or the heartbeat
is refused. The host publishes them as `marketSessions` on the bridge status for
the charts' dots; without the list it holds the one `market_session`. The order
gate below reads `market_session` alone. When the active symbol changes the EA
sends a heartbeat on its next timer turn, because the gate stays closed until
one names the new symbol.

Rust stores the latest observation and gates **order submission only**: a
submit is rejected unless the observation is present, names the order's symbol,
and reports `is_open: true`. Unknown, stale-after-session-end, or mismatched
observations fail closed. Modify, close, and cancel are not gated here — they
reduce or adjust existing exposure, and their targets are not bound to the
active chart symbol. The EA re-checks the session at dispatch, so a command
accepted moments before the close is rejected with `SESSION_CLOSED` rather than
executed (no retry). Holiday closures are only detected when the broker sets
`SYMBOL_TRADE_MODE_DISABLED`; the weekly schedule alone does not carry them.

## Market data and symbols

Requests and results are read-only. Latest selection/request wins: ignore
responses for stale request IDs, sessions, symbols, timeframes, or generations.

### Candles and quotes

After the handshake, Rust requests M1 history for `chart_symbol`, asking for
`initialHistoryBars` candles (`config/bridge.json`; enough for the first view)
rather than the full `1..=1000` bound. A reconnect of the same terminal and
account (`terminal_id`, `account_login`, `broker_server` all equal) instead
requests the symbol and timeframe of the last window the bridge accepted, when
the new `hello` still advertises that timeframe, so the chart keeps what the
user was viewing; another account starts from `chart_symbol` and the default
timeframe as above. A correlated history error for the reopened selection
(`history synchronization timed out`, or `symbol not available`, which the
history reader answers for a symbol the terminal does not have) is reported with
the non-fatal `history-unavailable` event and leaves the stored selection in
place: the bridge requests nothing in its place, and the next session of the
same account reopens it. Should an uncorrelated error end the session before the
window arrives, the terminal rejected the request: the stored selection is
dropped, the next `hello` starts from `chart_symbol`, and the bridge emits the
non-fatal `selection-fallback` Tauri event
(`{chartId, symbol, timeframe, shownSymbol}`, `chartId` naming the open chart),
which the UI shows as "SYMBOL is not available on this account — showing
SHOWN". `selection-fallback` therefore comes only from a rejected window, never
from a slow terminal that could not synchronize the series in time. The wire
format is unchanged. The desktop UI sizes its own requests
the same way from the measured pane width and then prefetches one older page
when idle; the history reader honours any `bars` in `1..=1000`, so this is not a wire change. Supported
timeframes are the 21 standard [MT5 periods](https://www.mql5.com/en/docs/constants/chartconstants/enum_timeframes):
`M1`, `M2`, `M3`, `M4`, `M5`, `M6`, `M10`, `M12`, `M15`, `M20`, `M30`,
`H1`, `H2`, `H3`, `H4`, `H6`, `H8`, `H12`, `D1`, `W1`, `MN1`. The codes, their nominal bar lengths
and the default live once in `config/timeframes.json`, embedded by
`crates/trading-core/src/protocol/timeframes.rs` and imported by
`apps/desktop/src/shared/bridge/timeframes.ts`; `bars` is `1..=1000`.
The selector uses only the connected EA's advertisement. The EA and desktop
app must both be updated; EAs without the advertisement cannot connect. The EA derives advertised
codes from its MT5 `ENUM_TIMEFRAMES` values, which also drive history parsing.
`MN1` has MT5's nominal 30-day duration in configuration; chart padding,
bar interpolation, countdowns and monthly profile ends use calendar month
boundaries rather than treating every month as 30 days. Rebuild and reattach
the EA to enable the additional periods; history request payloads are unchanged.

**`history_request` payload:**

```json
{"symbol": "NAS100", "timeframe": "M1", "bars": 1000}
```

**`history_snapshot` payload:**

```json
{
  "request_id": "rust-history-1", "symbol": "NAS100", "timeframe": "M1", "complete": true,
  "candles": [
    {
      "time_ms": 1769999940000, "open": "25000.1", "high": "25002.4", "low": "24999.8",
      "close": "25001.7", "tick_volume": 183, "spread": 12, "real_volume": 0
    }
  ]
}
```

`request_id` echoes the request envelope's `id`; symbol/timeframe must match.
Candles are strictly ordered oldest first. `complete=false` means fewer candles
were available than requested. Invalid decimal prices reject the entire
snapshot; every response must fit the frame budget.

**The window snapshot is sent only after `SERIES_SYNCHRONIZED`.** Until MT5
reports the series for the symbol/timeframe synchronized, `CopyRates` returns
whatever stale bars the terminal cached while it downloads the rest, so the
history reader does not send them and the host never anchors the EA's live feed
(`bar_update` staleness, bar countdown) on them. The reader reads the window on
its own thread: it re-reads an unready series every 100 ms
(`BRIDGE_HISTORY_READ_RETRY_MS`) and serves nothing else meanwhile, while the
EA's heartbeats, quotes and commands keep flowing on the other connection. The
distinction that
matters is synchronization, not depth: a synchronized series holding fewer bars
than requested (broker history depth, `TERMINAL_MAXBARS`) is a legitimate short
history, sent at once with `complete=false` and no error. A window of one bar is
the one exception: a chart built from ticks asks for it only to move the bridge
to its symbol and reads just that bar's volume kind, and one bar holds no gap a
stale cached bar could leave, so `bars: 1` is answered with the bar MT5 stores
whatever the synchronized flag says.

A series that is still not synchronized after
`initialHistorySyncTimeoutMs` (`config/bridge.json`, currently 10,000 ms; the
history reader mirrors it as `BRIDGE_INITIAL_HISTORY_SYNC_TIMEOUT_MS`, pinned by a
guard test)
ends with an `error` frame (`INTERNAL_ERROR`, `retryable: false`, message
`history synchronization timed out`) whose **envelope `id` equals the
`history_request` id**, and no candles. The bridge treats a correlated
`rust-history-<n>` error like a page error: it clears the awaited request,
emits the non-fatal `history-unavailable` event (`{symbol, timeframe}`), and
leaves the session, reconciliation and the dispatch gates untouched; when the
window was the selection a reconnect reopened, the stored selection stays and
the host requests nothing in its place. The desktop re-asks that stored window
at most once per `initialHistorySyncTimeoutMs` counted from its previous ask (a
symbol-list lookup answering false is repeated on the same pace), until its
window arrives, the user picks another window or the session ends; a user's own
failed pick is never retried on its own. The host emits `selection-fallback`
only when the terminal rejected the window (the session ended with a protocol
error). An error whose id is stale or not issued by
the bridge is ignored or fails closed as before. The frontend keeps the wait
notice silent while a history reader is bound; during the last 5 s before the
deadline it names the missing reader when none is bound, and after the event it
shows a "no data" notice.

A window request for a symbol the terminal does not have ends the same way, at
once: the same correlated `error` frame (envelope `id` = the `history_request`
id) with message `symbol not available`, so the bridge emits
`history-unavailable` and keeps the session.

#### Older-history pages (additive extension)

Both payloads take an optional `before_ms` epoch-millisecond anchor. Absent is
the pre-extension behavior above — the newest `bars` — and the field is omitted
from the wire when absent, so old peers interoperate unchanged.

**`history_request` payload (page):**

```json
{"symbol": "NAS100", "timeframe": "M1", "bars": 1000, "before_ms": 1769999940000}
```

With `before_ms` present the history reader answers the newest `bars` candles
**strictly older** than that anchor, in the same oldest-first order, and echoes
the anchor in `before_ms` on the snapshot; the request travels the history
connection, never the EA's socket. `bars` keeps its `1..=1000` bound. A page is
deliberately unlike the window request: it must not reset the active feed
(the symbols, timeframes and last-bar anchors that drive `bar_update` and the
bar countdown), and the bridge publishes it on the `history-page` event instead
of `market-snapshot`, so a page of old candles never replaces the current market
snapshot.

A page may target **any supported timeframe of the active symbol**, not only
the timeframe of the current window: the hybrid volume profile reads an
estimate page and M1 pages while the chart shows another timeframe. A page for
any other symbol is refused with an empty page, `complete=false`, unless the
history connection negotiated `other_symbol_series` (see "History connection"):
then a page of any symbol the terminal has is served the same way, since the
reader holds no chart symbol of its own and selects the requested symbol into
Market Watch as it does the chart's.

A timeframe no chart has open is built by MT5 on demand, so its series may still
be synchronizing when the page arrives. The history reader serves one request
at a time on its own thread — a page is read and answered before the next frame
is read — so it simply waits for the series: it places the anchor with
`iBarShift`, reads the bars with `CopyRates` itself, re-reads an unready series
100 ms later and gives up only at its 60 s read deadline
(`BRIDGE_HISTORY_READ_DEADLINE_MS`; the host tolerates the silent connection
that long while it awaits the answer, so the answer always arrives first).
Since reader 1.006 an anchor at which no bar opens keeps the nearest older bar
in the page (earlier readers skipped it), and such a page waits for a
synchronized series even when it is full. There is no pending-page list and no
4-page limit: a page is never kept across a disconnect, and a change of the
active symbol has nothing to discard.
When the deadline passes it sends an `error` frame (`INTERNAL_ERROR`,
`retryable: false`, message `history page synchronization timed out`) whose
**envelope `id` equals the page's request id**. That correlated id is what lets
the bridge fail just that request; an error with any other id is a session-level
error.

A page request may carry `wait_ms` (reader 1.009+, additive, `0..=60000`; absent means the full 60 s): how long the reader
may wait for that series. `0` tries once, which starts the build in MT5, and answers the same correlated error at once
when the series is not ready. A value outside the range is refused with `INVALID_MESSAGE`. The window request ignores it.

The chart's window and the pages share the reader's one request at a time: a
page queued while the window is being read is written once the window was
answered.

The bridge handles a correlated page error per id family. A `rust-profile-bars-<n>`
error ends that profile step (estimate page: the profile falls back to ticks;
bar page: `tick-profile-error` for the awaited range). A `rust-history-page-<n>`
error ends only that page request: the frontend sees no page and the session
stays up. A stale correlated error is ignored; an uncorrelated error still fails
closed.

`complete=false` on a page means only that the broker held no more candles older
than the anchor (history exhausted, series synchronized), which is how a client
learns it reached the end of history; it is never a stand-in for "not ready
yet". A peer that
predates the extension ignores `before_ms` and answers the window request
instead: the client sees nothing strictly older and stops paging. EA 1.022+
answers a `before_ms` page that reaches its socket with the correlated error
`history is served by the history reader` instead, so that request fails and
the session stays up.

`history-page` event payload (camelCase, as emitted to the frontend):

```json
{
  "symbol": "NAS100", "timeframe": "M1", "complete": false,
  "beforeMs": 1769999940000, "candles": [
    {
      "time_ms": 1769999880000, "open": "25000.1", "high": "25002.4", "low": "24999.8",
      "close": "25001.7", "tick_volume": 183, "spread": 12, "real_volume": 0
    }
  ]
}
```

##### Indicator series (desktop route, no wire change)

An indicator may need candles of a timeframe the chart does not show (for a
multi-timeframe reading) while the chart keeps showing its own. The desktop
command `request_indicator_series(state, key, symbol, timeframe, bars,
before_ms, chart_id)` reads such a series with the page message above, so the EA
needs no change: a page never resets the active feed and the desktop publishes
it on its own event instead of `market-snapshot`. The optional `chart_id`
(frontend `chartId`) names the open chart, defaulting to the active chart when
absent.

The command is read-only and refused unless the bridge is connected (`bridge is
not connected`), `symbol` equals that chart's symbol (`symbol is not the
chart's symbol`), `timeframe` is one the connected EA advertised
(`timeframe is not supported by the connected EA`, as for `request_history_page`)
and `bars` is inside the history page bound. Once the history connection
negotiated `other_symbol_series` (see "History connection"), any non-empty
`symbol` the request validation accepts is read the same way — same slots, keys,
timeouts and events — so an indicator can use a second symbol's candles. Without
the capability, the history reader still answers a page for another symbol
empty (`complete=false`) and the command keeps refusing it with `symbol is not
the chart's symbol`. `key` is the caller's routing id:
1–64 characters of `[A-Za-z0-9_:-]`; anything else is `invalid indicator series
key`. `before_ms` is the caller's anchor: candles strictly older than it. `null`
(or an absent argument) asks for the newest bars, which is sent as a page
anchored one year past the wall clock, comfortably past any bar a broker holds.

Requests are kept in slots of their own — apart from the chart's window, its lazy
pages and the profile bar pages — so a series read can neither displace lazy
loading nor be consumed as a page, and it never touches the live feed, the tick
profile or the profile-bars requests. Every open chart keeps its own slots and
keys (16 keys per chart): at most 16 caller keys, plus one for the host's own
`profile-bars-live`, are kept (queued or awaited); a request for a new key beyond
that drops the oldest one, and a newer request for a key replaces the older one
together with the response it still awaited (latest per key wins). Each queued
request is written as a `history_request` page under the id `rust-series-<n>`;
the id it was given is recorded per key, so a response for a replaced or unknown
id is ignored like a stale page. A symbol change drops only that chart's series,
a switch of the active chart drops none of the frontend's reads, and a new
session drops all queued and awaited series.

`indicator-series` event payload (camelCase, as emitted to the frontend):

```json
{
  "chartId": "main", "key": "macd-h1", "symbol": "NAS100", "timeframe": "H1", "complete": true,
  "beforeMs": null, "candles": [
    {
      "time_ms": 1769996400000, "open": "25000.1", "high": "25002.4", "low": "24999.8",
      "close": "25001.7", "tick_volume": 183, "spread": 12, "real_volume": 0
    }
  ]
}
```

`beforeMs` echoes the caller's own anchor and is `null` for the newest bars, so
the frontend can tell a page from the initial read. `candles` uses the market
candle schema above, and `complete` has the page meaning: fewer candles were
available older than the anchor. A correlated `error` frame whose envelope `id`
is one of these `rust-series-<n>` ids ends only that request and publishes
`indicator-series-unavailable`:

```json
{"chartId": "main", "key": "macd-h1", "symbol": "NAS100", "timeframe": "H1", "message": "history page synchronization timed out"}
```

That event is non-fatal, like `history-unavailable`: the session, the
reconciliation state and the dispatch gates stay as they were, and every other
in-flight series keeps running. An error with an uncorrelated id still fails
closed as before.

`bar_update` contains `symbol`, `timeframe`, and one `candle` with the same
schema. The EA publishes changes to the active candle without resending
identical state. After history establishes the active feed, `quote_update`
publishes changed tick records:

**`quote_update` payload:**

```json
{
  "symbol": "NAS100", "time_ms": 1770000001490, "bid": "25001.6", "ask": "25001.8",
  "last": "25001.7", "volume": 12, "volume_real": "0", "flags": 6
}
```

Prices and `volume_real` are decimal strings; `volume` and `flags` are integer
MT5 values. Clear quote state on symbol/session changes; reject delayed data
for a different feed.

### Symbol search and metadata

| Message | Payload |
| --- | --- |
| `symbol_search_request` | `query` (trimmed, 1–64 characters), `limit` (`1..=50`). |
| `symbol_search_result` | `request_id`, exact `query`, `symbols` (unique symbols, at most requested limit). |
| `symbol_info_request` | `symbol`. Sent alongside its history request for every open chart. A symbol the terminal cannot describe yet (MT5 is still loading it) is answered once it can be, not with an error (EA 1.029). Since EA 1.031 several requests wait at once, in the order they came, and each is answered once its symbol can be described: at most 16 wait (twice the eight followed chart feeds), and a request past that bound drops the oldest waiting one. An answer to a request whose chart gave up is harmless, as the app ignores an answer whose request id it no longer waits for. |
| `symbol_info_result` | `request_id`, `symbol_info` (one record using the symbol schema below). |

**`symbol_search_result` payload:**

```json
{
  "request_id": "rust-symbols-1", "query": "nas",
  "symbols": [
    {
      "symbol": "NAS100", "description": "Nasdaq 100 CFD", "digits": 1, "tick_size": "0.1",
      "point_size": "0.1", "contract_size": "1", "currency_profit": "USD",
      "currency_base": "USD", "exchange": null, "isin": null, "calc_mode": 2,
      "sector": null, "chart_mode": 0,
      "quote_sessions": [{"day": 1, "from_s": 0, "to_s": 86400}],
      "volume_min": "0.01", "volume_max": "100",
      "volume_step": "0.01", "trade_mode": 4, "stops_level": 0, "freeze_level": 0,
      "filling_mode": 1, "order_mode": 127, "expiration_mode": 15, "trade_execution": 2
    }
  ]
}
```

`tick_size`, `point_size`, `contract_size`, and volume parameters are decimal
strings; positive parameters and valid volume bounds/step are validated.
Optional `tick_value_profit` and `tick_value_loss` are nonnegative decimal strings
per lot in `tick_value_currency`, the MT5 deposit currency. The EA estimates one
profitable/losing price tick with read-only `OrderCalcProfit` at a valid reference
volume. Up to six progressively wider probes avoid deposit-currency rounding to
zero; each result scales back to one lot/tick. Unavailable calculations emit both values as `null`;
older EAs may omit all three fields. Values provided require both amounts and a
nonempty currency. UI estimates use only values matching the current account
currency; they never substitute price distance × contract size as account money.
Cached tick conversion estimates are approximate; fresh risk quotes and OrderCheck
remain authoritative. No changes to dispatch or trading permissions are involved.
`currency_profit` (EA 1.015+, additive) is an optional nonempty string carrying MT5's
`SYMBOL_CURRENCY_PROFIT`, the currency a price move's profit is computed in; older
EAs omit it, which Rust reads as unknown.
`exchange`, `isin`, `currency_base`, `calc_mode` and `sector` (EA 1.016+, additive)
are optional too: `SYMBOL_EXCHANGE`, `SYMBOL_ISIN` and `SYMBOL_CURRENCY_BASE` as
nonempty strings, and the raw `SYMBOL_TRADE_CALC_MODE` and `SYMBOL_SECTOR` as
unsigned integers. Older EAs omit them, and the EA sends an empty MT5 string as
`null`; both read as unknown, while a present but blank `exchange`, `isin` or
`currency_base` rejects the record.
`chart_mode` (EA 1.020+, additive) is the raw `SYMBOL_CHART_MODE`, 0 when MT5
builds the symbol's bars from the bid and 1 from the last price; older EAs omit
it, which Rust reads as the bid; any other value rejects the record. The host
builds tick, seconds and range bars and the footprint's trades from the same
price. The host publishes it to the frontend with the symbol as `priceBasis`,
`"last"` for mode 1 and `"bid"` otherwise, which decides whether the chart draws
the last price beside the bid and ask.
`quote_sessions` (EA 1.025+, additive) lists every `SymbolInfoSessionQuote` row
of every weekday, in MT5's order, as `{day, from_s, to_s}`: `day` 0 is Sunday
(at most 6), `from_s` and `to_s` are seconds after that day's midnight with
`from_s < 86400` and `to_s <= 172800`, and a `to_s` at or before `from_s` means
the row runs past midnight. Older EAs omit the field, and an empty list means
MT5 lists no quote hours for the symbol. The host uses it only to close an
N-tick bar at a trading break (see "Chart tick bars").
Restriction levels and mode masks are unsigned integers passed directly from
MT5. Selecting a symbol uses the same history feed; it does not create another
connection. Rust publishes active metadata as the camelCase `symbol-info`
Tauri event.

## Account and portfolio

Account identity must agree with the handshake. Permission flags and snapshots
are observations and do not enable execution by themselves. When the MT5
login or server changes mid-session, the EA (1.006+) closes the socket and
reconnects with a new handshake before emitting any further heartbeat or
snapshot; the app treats that as an ordinary disconnect. The app still tears
the session down as a protocol error if an account-stamped frame arrives with a
different identity.

**`account_snapshot` payload:**

```json
{
  "account_login": "12345678", "broker_server": "Broker-Demo", "currency": "USD",
  "balance": "10000.00", "equity": "9980.00", "margin": "500.00", "free_margin": "9480.00",
  "margin_level": "1996.00", "leverage": 100, "margin_mode": 0, "trade_allowed": true,
  "expert_allowed": true, "account_trade_mode": 0, "account_trade_mode_name": "demo",
  "margin_call_level": "100.00", "stop_out_level": "50.00", "margin_levels_mode": 0,
  "margin_levels_unit": "percent", "account_company": "Broker Ltd",
  "account_name": "Jane Trader"
}
```

Margin-call / stop-out thresholds (EA 1.007+, additive): `margin_call_level`
(`ACCOUNT_MARGIN_SO_CALL`) and `stop_out_level` (`ACCOUNT_MARGIN_SO_SO`) are
nonnegative decimal strings, `margin_levels_mode` is the raw `ACCOUNT_MARGIN_SO_MODE`
(`ENUM_ACCOUNT_STOPOUT_MODE`: `0` percent, `1` money) and `margin_levels_unit`
is `percent|money|unknown`. In `percent` mode both levels are margin-level
percentages; in `money` mode both are amounts in the account currency. Absent
or `null` fields (older EAs, unrecognized mode) mean "not reported", never 0;
the name then defaults to `unknown`.

The EA supplies the raw `account_trade_mode` and semantic name
`demo|contest|real|unknown`; absent fields default to `-1` / `unknown`.
`account_company` (EA 1.011+, additive) is `ACCOUNT_COMPANY`, the broker's
company name, trimmed and at most 128 characters; `null` or absent means not
reported (older EAs, an empty name). Rust rejects an untrimmed, empty or longer
value like any invalid account snapshot. The app shows it in the order-ticket
account badge after the account number.
`account_name` (EA 1.032+, additive) is `ACCOUNT_NAME`, the account holder's name, under the same rules. The app shows
it in the watchlist menu.
`currency_digits` is the optional MT5 monetary precision (`0..=8`); absent defaults
to 2 for older EAs. Money inputs, budget rounding, account and chart labels use
the account currency and precision. Monetary displays use `amount CODE`, including
USD, EUR, PLN and broker-specific deposit currencies; there is no display conversion.
Account `margin` is nonnegative. `balance`, `equity`, `free_margin`, and
`margin_level` are signed decimal observations. Negative free margin does not
invalidate the snapshot or disconnect market data; it blocks automatic sizing.

**`portfolio_snapshot` payload:**

Positions and pending orders optionally include signed decimal strings
`stop_loss_profit` and `take_profit_profit`. The EA uses read-only `OrderCalcProfit`
with the actual open/resting price, volume and exit level, in account currency,
excluding commissions and swap. Unset exits or unavailable calculations are `null`;
older payloads may omit them. Live labels prefer these broker amounts and fall back
to converted tick estimates when absent. No order is sent by these calculations.

Positions also optionally include `volume_min` and `volume_step`: positive decimal
strings carrying the symbol's `SYMBOL_VOLUME_MIN` and `SYMBOL_VOLUME_STEP`, or
`null`/absent from older EAs. A present but non-positive or malformed value
invalidates the snapshot. Rust uses them to validate partial-close volumes and
forwards them to the frontend as `volumeMin` and `volumeStep` in the
`portfolio-snapshot` event.

```json
{
  "account_login": "12345678", "captured_at_ms": 1770000001690,
  "positions": [
    {
      "position_id": "9001", "ticket": "9001", "symbol": "NAS100", "side": "buy",
      "volume": "0.10", "price_open": "25000.1", "price_current": "25001.7",
      "stop_loss": "24900.0", "take_profit": null, "profit": "16.00", "swap": "-0.10",
      "time_ms": 1770000000000, "magic": "42"
    }
  ],
  "orders": [
    {
      "order_id": "7001", "symbol": "NAS100", "order_type": "buy_limit", "state": "placed",
      "volume_initial": "0.10", "volume_current": "0.10", "price_open": "24900.0",
      "price_current": "24900.0", "stop_loss": null, "take_profit": "25100.0",
      "time_setup_ms": 1770000000100, "expiration_ms": null, "magic": "42"
    }
  ]
}
```

Account/portfolio checks run independently at 500/250 ms and after
`OnTradeTransaction`. Emit a snapshot only when stable state changes;
`captured_at_ms` alone does not trigger publication. Each category has at most
500 records with unique IDs. Position/order prices use instrument precision,
volumes use 8 decimal places, and monetary values use account currency
precision. SL, TP, and expiration may be `null`.

## Reconciliation

`reconcile_request` reads positions, active orders, and bounded broker history.
Its payload `request_id` is distinct from the envelope `id` and must be echoed.
History-order and history-deal limits are each `1..=1000`.

**`reconcile_request` payload:**

```json
{
  "request_id": "reconcile-1", "account_login": "12345678", "broker_server": "Broker-Demo",
  "history_from_ms": 1769900000000, "max_history_orders": 500, "max_history_deals": 1000
}
```

**`reconcile_snapshot` payload:**

```json
{
  "request_id": "reconcile-1", "account_login": "12345678", "broker_server": "Broker-Demo",
  "snapshot_id": "snapshot-42", "history_from_ms": 1769900000000,
  "history_to_ms": 1770000002200, "sequence_before": 42, "sequence_after": 42, "complete": true,
  "captured_at_ms": 1770000002200, "positions": [], "active_orders": [],
  "history_orders": [
    {
      "order_id": "7001", "position_id": "9001", "time_setup_ms": 1769999000000,
      "time_done_ms": 1769999010000, "symbol": "NAS100", "magic": "42", "order_type": "buy",
      "state": "filled", "volume_initial": "0.10", "volume_current": "0.10",
      "price_open": "25000.1", "price_current": "25000.1", "stop_loss": null,
      "take_profit": null, "comment": null
    }
  ],
  "history_deals": [
    {
      "deal_id": "8001", "order_id": "7001", "position_id": "9001", "time_ms": 1769999010000,
      "symbol": "NAS100", "magic": "42", "deal_type": "buy", "entry": "in", "volume": "0.10",
      "price": "25000.1", "profit": "0", "commission": "-0.20", "swap": "0", "fee": "0",
      "comment": null
    }
  ]
}
```

`positions` uses the portfolio position schema; `active_orders` uses its order
schema. Validate account identity, exact requested `history_from_ms`, record
IDs/uniqueness, limits, and timestamps. Historical order completion and deal
time must lie in the requested window; order setup may precede it. The EA
includes trading deals with an order/symbol association and positive
volume/price, excluding balance/credit records without those associations.
Only profit, commission, swap, and fee may be negative; historical order
remaining volume/current price may be zero. Optional comments are at most
256 characters.

`sequence_after >= sequence_before`; `complete=true` additionally requires
equal sequence values and no truncation. `captured_at_ms` is the EA's server
clock reading (the later of `TimeTradeServer()` and `TimeCurrent()`).
`history_to_ms` is the end of the window read: that clock plus a look-ahead of
60 000 ms, so a deal booked after the last quote, or inside the second the
whole-second clocks have already floored, is inside the window. Hence
`history_to_ms - captured_at_ms <= 60000` (`history_to_ms >= history_from_ms`);
the bridge rejects a larger gap. A deal `time_ms` may exceed `captured_at_ms`
but never `history_to_ms`. `reconcile_error` contains
`request_id`, `code`, and `message` and does not satisfy the reconciliation gate.

Reconciliation is observation: missing records, incomplete snapshots, and
sequence gaps cannot prove non-execution or automatically reject a command.
The protocol does not automatically match command IDs to broker records.

## Risk preview and OrderCheck

Both paths are read-only and never call `OrderSend`. A new draft replaces the
pending request; accept only results matching the active draft, account,
symbol, and session.

### Risk preview

**`risk_quote_request` payload:**

```json
{
  "draft_id": "draft-12-4", "symbol": "NAS100", "side": "buy", "entry": "25000.0",
  "stop_loss": "24950.0", "take_profit": "25100.0"
}
```

SL is required for risk calculations; TP is optional. For Stop Limit, this
path's `entry` is the resting `limit_price`. The EA may normalize to tick size
only while preserving geometry and differing by less than one tick.

**`risk_quote_result` payload:**

```json
{
  "draft_id": "draft-12-4", "symbol": "NAS100", "side": "buy", "entry": "25000.0",
  "stop_loss": "24950.0", "take_profit": "25100.0", "reference_volume": "1.0",
  "loss_at_reference": "240.0", "reward_at_reference": "480.0", "margin_at_reference": "1200.0",
  "currency": "USD", "tick_size": "0.1", "volume_min": "0.01", "volume_max": "100",
  "volume_step": "0.01", "quoted_at_ms": 1770000001705
}
```

The EA uses `OrderCalcProfit` and `OrderCalcMargin` at `reference_volume`.
Loss, reward, and margin scale with normalized volume. Margin is nonnegative;
zero is valid. `reward_at_reference` is nullable when no TP is present.
Rust sizes against both the risk budget and the latest session-bound account
snapshot's `free_margin`, in the quote's matching account currency. The desktop
`request_risk_preview` command accepts an optional decimal-string
`equityAllocationPercent` (greater than 0, at most 100; absent defaults to
`100`). Rust computes the margin budget as
`min(account.equity × equityAllocationPercent / 100, account.free_margin)`
using checked decimal arithmetic and positive equity. This allocation stays
attached to the correlated pending/expected preview, and uses the latest bound
account snapshot when the quote arrives. It applies to automatic money/% risk
sizing. In Risk % mode the desktop derives `riskAmount` from
`account.equity × equityAllocationPercent / 100 × riskPercent / 100`;
therefore 50% allocation with 1% risk uses a 0.5%-of-total-equity SL budget.
The read-only desktop commands `request_risk_preview` and `project_risk_preview`
also accept an optional decimal-string `riskPercent` (greater than 0, at most
100). When supplied, Rust derives the canonical risk budget from the current
session-bound account equity and allocation using checked Decimal arithmetic;
`riskAmount` is then a display hint and is not used for sizing. This preserves
positive sub-cent budgets and avoids rounding sizing inputs to currency display
precision. The ticket sends this field for Risk % mode. When `riskPercent` is
absent/null, the command uses the supplied `riskAmount` without scaling it again,
preserving existing callers and explicit money risk. Allocation caps money
risk's margin only. This extension affects desktop commands only; EA wire quote
requests/results and the mock bridge remain unchanged.
Manual Units keeps its explicit volume and broker OrderCheck. Editing
the allocation invalidates the preview and accepted review. The percentage
is a maximum margin budget per order, not a promise to spend it: SL risk and
broker volume limits can produce a smaller order. This is desktop policy; the
EA wire quote request/result are unchanged. Volume is
capped by broker maximum and rounded down to the broker step; estimated loss
and margin must remain within their budgets. A missing account, currency
mismatch, or unaffordable minimum volume yields a preview error. The margin
estimate inherits MT5's price, contract and leverage rules through
`OrderCalcMargin`; it is not a reservation and does not include existing
positions/orders in that calculation. Every new quote uses current cached
free margin; `OrderCheck` remains the final broker affordability check.
`risk_quote_error` contains `draft_id`, `code`, and `message`; it leaves the
session connected.

The read-only desktop command `project_risk_preview` accepts the same draft
fields as `request_risk_preview` (allocation is required) and returns a nullable
`RiskPreview` view. An optional decimal-string `targetVolume` selects inverse
risk fitting: retain that preferred volume on the broker lot grid, capped by
margin and the risk possible at the supplied seed SL; move SL outward from
that seed to the nearest price tick whose estimated loss does not exceed the
budget. The caller must supply a valid seed, including the market spread and
minimum-distance guard. This optional inverse-fitting command remains available,
but the ticket does not use it when entering money/% risk: it seeds SL inside the
visible chart range and sizes volume at that stop. Known symbols use the closest
permitted stop; without metadata, the seed uses a quarter of the visible price
span. If no valid seed fits, the UI requests zooming out or a manual SL instead
of changing the price scale. Existing user stops are preserved. Margin and lot
caps reduce achievable risk; they never move SL outward to consume the budget.
Automatic market-quote following translates entry and exits together to preserve
distance. Projections never satisfy preview freshness or OrderCheck; wire quotes
remain unchanged.
Without `targetVolume`, it projects the last accepted broker quote from the current
session, symbol and side using checked Decimal SL/TP distance ratios, then runs
the same sizing function with the latest equity/free-margin allocation and lot
limits. Cached currency conversion and margin estimates are approximate until
MT5 requotes. No cache or a mismatched session/symbol/side returns `null`.
The frontend uses this immediately for automatic money/% volume/labels while
dragging; it remains separate from the broker preview and never satisfies
submission freshness. Stale local results, results arriving during review and
results superseded by a fresh MT5 preview are ignored. The command neither
queues broker traffic nor changes the validated-check slot; EA wire is unchanged.
While a staged level is being dragged, quote updates do not shift its market
entry or exits, and broker SL normalization is deferred. Release/cancel resumes
following the latest quote, translating exits to preserve the edited distances.
In money/% modes the grabbed SL account-currency label is held until release, even if a
fresh broker result refines volume during the drag. The hold is display-only;
release shows the latest actual estimate and all preview/check gates remain.

### OrderCheck

**`order_check_request` payload:**

```json
{
  "draft_id": "draft-12-9", "account_login": "12345678", "broker_server": "Demo-Server",
  "symbol": "NAS100", "side": "buy", "order_kind": "limit", "volume": "0.10",
  "entry": "25000.0", "stop_loss": "24950.0", "take_profit": "25100.0", "time_in_force": "gtc",
  "limit_price": null
}
```

`side` is `buy|sell`; `order_kind` is `market|limit|stop|stop_limit`.
Volume/entry and any supplied limit or exit price must be positive decimals.
Missing or `null` SL/TP means no level on check/submit; absent levels skip
exit-distance validation. The EA interprets an empty string as absent, but
Rust rejects a present empty decimal string.

For each present exit, minimum distance is strictly greater than
`max(stops_level × point_size, 20 × tick_size)`. Reference prices are:

| Kind | Exit reference |
| --- | --- |
| Market buy | SL: current bid; TP: current ask. |
| Market sell | SL: current ask; TP: current bid. |
| Limit / Stop | Future `entry`. |
| Stop Limit | Resting `limit_price`. |

**`order_check_result` payload:**

```json
{
  "draft_id": "draft-12-9", "account_login": "12345678", "broker_server": "Demo-Server",
  "symbol": "NAS100", "side": "buy", "order_kind": "limit", "volume": "0.10",
  "requested_entry": "25000.0", "check_price": "25000.0", "stop_loss": "24950.0",
  "take_profit": "25100.0", "check_passed": true, "retcode": 0, "last_error": 0,
  "balance": "10000.00", "equity": "10000.00", "profit": "0.00", "margin": "120.00",
  "free_margin": "9880.00", "margin_level": "8333.33", "comment": "Request validated",
  "checked_at_ms": 1770000001805, "time_in_force": "gtc", "limit_price": null,
  "margin_at_fill": "120.00", "account_margin_used": "250.00", "account_free_margin": "9750.00",
  "account_equity": "10000.00"
}
```

Fill-margin fields (EA 1.007+, additive; absent or `null` means unknown, never 0):
`margin_at_fill` is `OrderCalcMargin` for the market-equivalent side
(`ORDER_TYPE_BUY` for buy, `ORDER_TYPE_SELL` for sell, never the pending type)
at the order's fill price in account currency: `check_price` for market,
`requested_entry` for limit and stop, `limit_price` for stop_limit. It is
nonnegative and prices the order in isolation, so existing positions
(hedging offsets, netting) are ignored and the figure is an estimate.
`account_margin_used` (`ACCOUNT_MARGIN`, nonnegative) and `account_free_margin`
(`ACCOUNT_MARGIN_FREE`, signed) are sampled in the same call, as is
`account_equity` (`ACCOUNT_EQUITY`, signed; EA 1.010+). The pre-existing
`balance`, `equity`, `margin`, `free_margin` and `margin_level` fields keep the
`MqlTradeCheckResult` semantics and are not used for the projection: MT5 fills
them only when the request was evaluated and leaves them 0 otherwise (for
example retcode 10027, AutoTrading disabled), so a 0 there is not a real value.

The app derives, for display only, from `account_equity` and the three
fields above: `freeMarginAfterFill = account_free_margin - margin_at_fill` and
`marginLevelAfterFill = equity / (account_margin_used + margin_at_fill) * 100`
(2 decimals; `null` when the denominator is not positive or an input is
unknown). `marginRisk` (`ok|below_margin_call|below_stop_out|unknown`) compares the
projection with the account's `margin_call_level` and `stop_out_level` thresholds, taken from the stored
account snapshot only when its login and server match the result. Per the MQL5
documentation of `ACCOUNT_MARGIN_SO_MODE`, `percent` mode compares the
projected margin level with the levels and `money` mode compares equity with
them; a value equal to a threshold is not below it, and stop-out outranks
margin call. Missing thresholds or mode give `unknown`. This is a warning only
and does not affect any dispatch gate.

The result echoes draft/account fields exactly as text, using
`requested_entry` for the requested entry. `check_price` is positive.
`balance`, `equity`, `profit`, `free_margin`, and `margin_level` may be negative;
`margin` cannot. `comment` is at most 256 characters; `checked_at_ms`
is nonnegative. `time_in_force` and `limit_price` echo supplied draft values
and are `null` when absent. `order_check_error` contains `draft_id`, `code`,
and `message`. Tauri publishes `order-check-result` / `order-check-error` with
`draftVersion` so the UI can reject stale responses.
Order review pins sizing inputs, prices and volume. Floating account equity
and free-margin updates do not create a new reviewed draft or invalidate an
in-flight check for the same account. Account currency, leverage, margin mode
and trading permission changes still invalidate it. The EA rechecks the exact
submission against current broker/account state immediately before sending.
The UI flushes debounced risk-preview requests before queuing OrderCheck, because
requesting a new sizing preview invalidates the backend's pending check. The
check uses the current explicit draft version, independently of cached sizing
responses. After 15 seconds without a matching response, review reports a timeout,
discards its pending response correlation and leaves submission disabled. A new
check requires an explicit review; there is no automatic retry or order dispatch.

### Time-in-force and Stop Limit

`time_in_force` is optional (`gtc|day|ioc|fok`); omission means `gtc`.
`limit_price` is required for Stop Limit, ignored for other kinds but still
validated when present. For Stop Limit, `entry` is the trigger and
`limit_price` is the resting price. MT5 maps these to `price` and `stoplimit`
respectively; the EA normalizes both to symbol precision. Risk and exit
geometry use the resting price; OrderCheck's `check_price` uses the trigger.

Reject unknown kinds/TIF, missing or nonpositive required prices, and triggers
on the wrong side of the quote. Relative resting-price/trigger validity is
left to the broker's OrderCheck/OrderSend validation.

| Kind | TIF | Expiration | Filling preference (first allowed) |
| --- | --- | --- | --- |
| Market | omitted / `gtc` / `day` | GTC | FOK → IOC → RETURN |
| Market | `ioc` | GTC | IOC → RETURN → FOK |
| Market | `fok` | GTC | FOK → IOC → RETURN |
| Limit / Stop / Stop Limit | omitted / `gtc` | GTC | RETURN |
| Limit / Stop / Stop Limit | `day` | DAY | RETURN |
| Limit / Stop / Stop Limit | `ioc` | GTC | IOC → RETURN |
| Limit / Stop / Stop Limit | `fok` | GTC | FOK → IOC → RETURN |

For market orders, RETURN is disallowed with `SYMBOL_TRADE_EXECUTION_MARKET`;
FOK/IOC availability follows `SYMBOL_FILLING_MODE`. Exhausted market choices
produce `UNSUPPORTED_FILLING`; pending orders fall back to RETURN. Fallbacks
are reported in check comments/command messages. DAY requires broker
expiration support; there is no expiration fallback. Pending IOC/FOK sets
filling preference without making the resting order expire immediately.

Omitted optional TIF/limit fields do not change canonical request identity or
journal serialization; replay defaults TIF to GTC. Stored journal fields and
schema remain compatible; replay preserves stored intent semantics.

## Execution

Rust sends submit/modify/close/cancel commands; only the EA calls MT5 trading
APIs. Dispatch requires all three gates: `DISPATCH_ENABLED=true`, active
handshake `trading_enabled=true` (or the last `trading_permission`), and complete
reconciliation. Journal
availability, the immutable app startup trading permission, and active-session
binding are also required when claiming a
queued command. Account/broker identity must agree with the session.

The Rust queue holds at most 32 pending commands, with one in flight. Session
loss/change or a `trading_permission` change drains it; reconnect never replays or automatically retries
commands. The EA keeps a bounded registry of 512 commands, evicting inactive
records when needed, and journals acceptance before broker submission. Rust's
journal is append-only and fail-closed.

`command_id` is persistent and idempotent: the same ID/payload returns known
state without redispatch. A changed payload is a conflict: frame-level
`INVALID_MESSAGE`, or registry-level `DUPLICATE_CONFLICT`. Do not reuse an ID
or rely on reconnect to submit again. An `unknown` outcome needs broker
evidence; absence from reconciliation alone cannot resolve it.

### Requests

**`order_submit_request` payload:**

```json
{
  "command_id": "cmd-7f3a9c2e", "draft_id": "draft-12-9", "account_login": "12345678",
  "broker_server": "Broker-Demo", "symbol": "NAS100", "side": "buy", "order_kind": "limit",
  "volume": "0.10", "entry": "25000.0", "stop_loss": "24950.0", "take_profit": "25100.0"
}
```

Submit must reference a successful OrderCheck for the current `draft_id`.
The EA revalidates quote, instrument, permissions, and OrderCheck before
sending. Submit shares the check path's TIF/Stop Limit and optional SL/TP
rules: missing/null SL means an order without SL.

**`order_modify_request` payload:**

```json
{
  "command_id": "cmd-7f3a9c2f", "account_login": "12345678", "broker_server": "Broker-Demo",
  "target_kind": "pending_order", "target_id": "7001", "stop_loss": "24940.0",
  "take_profit": "25100.0", "price": "24980.0"
}
```

`target_kind` is `position|pending_order`. Each omitted or `null` level means
**unchanged**. A positive decimal-string `stop_loss` or `take_profit` sets that
level; the decimal string `"0"` **removes** the selected SL/TP. Removal is supported
for both positions and pending orders through the same guarded modify pipeline.
Negative or malformed values are rejected. For example,
`"stop_loss":"0","take_profit":null,"price":null` removes SL while preserving TP
and the pending-order price.

`price` must be a positive decimal string when supplied, is valid only for a
pending order, and must be omitted or `null` for a position. At least one of
`stop_loss`, `take_profit`, or `price` must be supplied with a non-null value.
The unchanged-level null rule differs from check/submit, where missing/null SL
means an order without SL.

**`order_close_request` payload:**

```json
{
  "command_id": "cmd-7f3a9c30", "account_login": "12345678", "broker_server": "Broker-Demo",
  "position_id": "9001", "volume": null
}
```

`volume:null` requests a full close. A positive decimal string requests a partial
close and requires the negotiated `partial_close` capability; Rust rejects it
otherwise, and also when the position's cached `volume_min`/`volume_step` are
unavailable or the volume violates them (at least `volume_min`, at most the
position volume, a multiple of `volume_step`, remainder zero or at least
`volume_min`). The EA re-validates against the live position and fails closed.

**`order_cancel_request` payload:**

```json
{
  "command_id": "cmd-7f3a9c31", "account_login": "12345678", "broker_server": "Broker-Demo",
  "order_id": "7001"
}
```

Cancel identifies a pending order by `order_id`. Break Even is unsupported.

### Updates and errors

**`order_command_update` payload:**

```json
{
  "command_id": "cmd-7f3a9c2e", "status": "server_accepted", "retcode": 10009, "last_error": 0,
  "broker_order_id": "7005", "deal_id": null, "position_id": null, "filled_volume": null,
  "message": "pending order placed", "updated_at_ms": 1770000001980, "at_update": 2
}
```

`accepted` confirms EA registration; `dispatching` precedes broker submission.
Updates reflect OrderSend results and OnTradeTransaction facts;
`OrderSend()==true` alone is not proof of a fill. `at_update` increases
monotonically per command. Retcode, last error, broker/deal/position IDs,
filled volume, and message are nullable; present filled volume is a decimal
string and message is at most 256 characters. For a rejected CTrade call
(modify, close, partial close, cancel) the EA reports the broker's trade
`retcode` and a message such as `Modify SL/TP rejected: Invalid stops (10016)`;
`retcode` is `-1` only when the call failed before any server result existed.
Older EAs sent `-1` with a fixed message such as `PositionModify failed`.

State flow: `accepted → dispatching → server_accepted → partially_filled →
filled`, with repeated partial fills allowed. Dispatching/server-accepted
commands may become `rejected`. Any active state may become `unknown`, which
requires broker evidence to resolve. A pending order's `server_accepted`
releases the queue slot while the order can remain pending.

`order_command_error` contains `command_id`, `code`, and `message` and does not
end the session. Codes: `UNKNOWN_COMMAND`, `DUPLICATE_CONFLICT`,
`PREFLIGHT_FAILED`, `INVALID_REQUEST`, `BROKER_UNAVAILABLE`,
`JOURNAL_UNAVAILABLE`, `SESSION_CLOSED`. Errors before dispatch leave state
`accepted`, record completion without dispatch, and never trigger retries.
`rejected` is a broker decision after dispatch.

## Tick history

Ranges are half-open `[from_ms,to_ms)`, with bounded page size and frame bytes.
Tick history is read-only and must not block heartbeats or command handling.

**`tick_history_request` payload:**

```json
{"symbol": "NAS100", "from_ms": 1769999400000, "to_ms": 1770000000000, "max_ticks": 5000}
```

`max_ticks` is `1..=negotiated max_ticks_per_page`; missing `price_counts`
means `false`. Request `price_counts:true` only when the history connection
negotiated `tick_price_counts:true` (see "History connection"). Request
`footprint_counts:true` only when the history connection negotiated
`tick_footprint_counts:true`, and expect the
`tick_footprint_history_snapshot` answer described below instead.

**`tick_history_snapshot` payload:**

```json
{
  "request_id": "rust-ticks-1", "symbol": "NAS100", "from_ms": 1769999400000,
  "to_ms": 1770000000000, "tick_size": "0.1", "complete": true, "synchronized": true,
  "ticks": [
    {
      "time_ms": 1769999400123, "bid": "25000.1", "ask": "25000.3", "last": "0", "volume": 0,
      "volume_real": "0", "flags": 6
    }
  ]
}
```

Response request ID, symbol, and range must match. Prices/real volume are
decimal strings; flags preserve `MqlTick.flags`. `tick_size` is positive.
Records are ordered, with equal timestamps allowed, and contain the oldest
continuous prefix, never a sample. Reject out-of-range or invalid records.
`complete=false` means a tick-count or UTF-8 byte budget truncated the page;
`complete=true` covers the whole requested range, including empty ranges.
Ticks exactly at `to_ms` are excluded.

`synchronized` (history reader 1.008+, additive; missing means `false`) is `true` only
when `CopyTicks` reported no error with the ticks it returned. When MT5's own wait for
the history runs out, `CopyTicks` returns the ticks it has so far with
`ERR_HISTORY_TIMEOUT`: that page is still answered and may say `complete=true`, although
ticks can be missing in it. The app shows such a page like any other but never keeps it.
Counted pages do not carry the field.

### Live tick stream

An EA that negotiated `tick_stream:true` pushes the chart symbol's ticks as it
reads them, so a live tick read need not ask MT5's single tick-request slot. The
capability is additive: a session without it, and an EA that does not push,
keep every read on the request path above.

**`tick_stream` payload:**

```json
{
  "symbol": "NAS100", "from_ms": 1769999400000, "to_ms": 1769999460000,
  "tick_size": "0.1",
  "ticks": [
    {
      "time_ms": 1769999400123, "bid": "25000.1", "ask": "25000.3", "last": "0",
      "volume": 0, "volume_real": "0", "flags": 6
    }
  ]
}
```

A frame certifies **every** tick of `symbol` in the half-open `[from_ms,to_ms)`:
`from_ms < to_ms`, at most the negotiated `max_ticks_per_page` records, ordered
oldest first with equal timestamps allowed, each inside the range and a valid
tick record as the snapshot above carries them. A frame with no tick is valid: it
certifies that its span holds none. Consecutive frames chain: a frame of the same
symbol whose `from_ms` lies inside the covered span or at its end continues it, and
its ticks replace the held ones of its own range. That lets a frame repeat the
newest millisecond the frame before it sent: MT5 can deliver more ticks of a
millisecond after the EA read it, so the newest millisecond of a frame is only
final once a later frame repeated it. Any other `from_ms`, another symbol, or a gap
after a frame that never arrived restarts coverage at that frame, and the ticks of
the span before it are dropped. The cursor restarts on a disconnect, a new connection and a new
`chart_feed_request`. A frame that does not parse or fails `TickStream::validate` is
answered with an `error` frame (`INVALID_MESSAGE`) whose message is `invalid tick
stream`; a frame arriving in a session that did not negotiate the capability is
answered the same way with `tick stream not negotiated`; a frame of a symbol
other than the chart's is ignored.

**EA ordering.** Once the host's `chart_feed_request` named the chart (see
"Chart feed") and `hello_ack` echoed `tick_stream:true`, the EA copies the ticks after its cursor — anchored at the
first quote's `time_msc` — on every changed quote and sends one `tick_stream`
frame **before** that `quote_update`. Since EA 1.030 the cursor then stays on the
newest millisecond the frame sent, so the next frame repeats that millisecond whole
with the ticks that arrived late in it; up to 1.029 it moved to the frame's `to_ms`
and such a tick was never streamed. After a frame its limits cut, the cursor moves
to the frame's `to_ms`. The EA reads that stream with `CopyTicks` only while the terminal is
connected (`TERMINAL_CONNECTED`), the chart symbol is synchronized
(`SymbolIsSynchronized`), and — since EA 1.027 — the history reader has read the
symbol's recent ticks: measured 2026-12-21, one second after a terminal start the
symbol already reported itself connected and synchronized, yet `CopyTicks`
blocked the EA's timer, and with it every order command, for about 70 s while MT5
still loaded the ticks, and the app dropped the session after 6 s. The reader
takes that wait on its own thread and tells the EA through the temporary terminal
global variable `BetterChartsTicksReady.<symbol>` (no wire change), set only
after it read a tick page ending near the symbol's last quote; the EA drops the
marks on start and whenever the broker link drops or returns (EA 1.028; 1.027
cleared them on every timer turn while it was down), because MT5 may load the
ticks again. While any of the three is missing the stream restarts at a later quote,
and the host reads the uncovered window from the history reader as before. A frame is bounded by `max_ticks_per_page` and by
`max_frame_bytes`; a read it truncated ends the frame at the first millisecond it
could not include whole, and the next frame continues from there. A millisecond
holding more ticks than one frame may is logged and restarts the stream at a
later quote: the host sees the gap and reads that window from the history
reader.

**Host answering and retention.** The host keeps the streamed ticks in one
buffer beside its live reads and, after every accepted quote, drops the ticks
older than the oldest instant a live reader may still ask for — the chart tick
bars' live tail (`chart-tick-bars-live`), the chart footprint's forming bar
(`chart-footprint-live`) and the open price profile (`profile-live`) — keeping
none while no reader is live. At every connection turn, before the outbound
flush, a waiting raw live read whose whole window the buffer covers is answered
locally with `complete=true` under the request id `host-tick-stream` and never
sent to the history reader; a window the buffer does not cover goes to the
history reader as before, as does every read that is not a raw live one. While
the buffer covers the chart symbol past a quote, the live read end is the
buffer's covered end instead of the later of the broker clock and the quote's
own `time_ms + 1`. A new session or a change of the chart symbol resets the
buffer.

### Exact price summaries

**`tick_price_history_snapshot` payload:**

```json
{
  "request_id": "rust-ticks-1", "symbol": "NAS100", "from_ms": 1000, "to_ms": 2000,
  "tick_size": "0.1", "complete": false, "through_ms": 1500, "loaded_ticks": 3,
  "rejected_ticks": 0, "min_quote": "100.0", "max_quote": "100.1",
  "prices": [
    {"price": "100.0", "total": 3, "bid": 2, "ask": 0, "bid_seen": true},
    {"price": "100.1", "total": 0, "bid": 0, "ask": 2, "bid_seen": false}
  ]
}
```

`through_ms` is the exclusive accepted-prefix boundary. Complete pages have
`through_ms=to_ms`; incomplete pages exclude their final millisecond so the
next request starts at `through_ms`. No certified progress means
`through_ms=from_ms`, zero loaded ticks, and no prices; split the range.
`loaded_ticks <= max_ticks`, `rejected_ticks <= loaded_ticks`; prices are
unique and validated against quote bounds/count budgets. Quote bounds are
both `null` for an empty page.

Contribution rules: flags `2` (BID) / `4` (ASK). Total counts each tick with
either flag once at its BID price; BID counts at BID, ASK at ASK. Invalid
nonpositive contributions increment `rejected_ticks`; `bid_seen` retains
BID prices from unflagged/rejected ticks for the grid fallback. Quote bounds
include all accepted amounts. `min_quote`/`max_quote` preserve
quote bounds. A wide price set can fall back to a raw snapshot for the same
page; accept either format without double counting.

### Footprint counts

When the history connection negotiated `tick_footprint_counts:true`, a
`tick_history_request` carrying `footprint_counts:true` is answered by
`tick_footprint_history_snapshot`: the volume the counted trades traded at each
price, per side, instead of the raw ticks. A reader without the capability
keeps the raw tick page. The hand-computed cases in
[`scripts/fixtures/footprint_counts_cases.json`](../../scripts/fixtures/footprint_counts_cases.json)
are the shared cases the EA, the mock and the host must agree on.

**`tick_history_request` payload (footprint):**

```json
{
  "symbol": "NAS100", "from_ms": 1769999400000, "to_ms": 1769999460000, "max_ticks": 5000,
  "footprint_counts": true, "real_volume": true, "price_basis": "last",
  "carry": {"price": "25001.7", "side": "buy"}
}
```

**`tick_footprint_history_snapshot` payload:**

```json
{
  "request_id": "rust-footprint-1", "symbol": "NAS100", "from_ms": 1769999400000,
  "to_ms": 1769999460000, "tick_size": "0.1", "complete": false,
  "through_ms": 1769999430000, "loaded_ticks": 412, "trade_ticks": 208,
  "carry": {"price": "25001.75", "side": "sell"},
  "levels": [
    {"price": "25001.7", "buy": "12.50", "sell": "9.00"},
    {"price": "25001.75", "buy": "3.00", "sell": "0"}
  ]
}
```

`footprint_counts` must be `true`; a request without it is not a footprint
request. `real_volume` selects the weight below and is echoed in the rules, not
in the answer. `price_basis` names the price MT5 builds the symbol's bars from —
`"bid"` (the default when absent, MT5's default chart mode) or `"last"` — and so
selects the records that count and the price they trade at below; the host sends
the mirrored symbol's chart mode. It is additive: a request without it is read
as a bid-built symbol, which is what every EA before it traded at. `carry` is the
tick-rule state — the price and side of the last counted trade — and is optional:
absent, the page starts with no carry. A malformed or non-positive carry price
rejects the request.

One request covers one bar's range, or its continuation from the previous
answer's `through_ms`; the host passes the `carry` the previous page returned.
A request for the next bar sends the carry it holds for the boundary, or none
when the bar starts a fresh range.

**Several bars in one request.** A request may also cover a run of bars:
`bar_opens` lists the strictly ascending opens of the bars after the range's
first one, each inside the range (`from_ms < open < to_ms`), and
`first_open_ms`, required with `bar_opens`, names the open of the bar the range
starts in — `from_ms` when the range starts at a bar open, otherwise the earlier
open the range continues. Trades before the first listed open belong to that
first bar, and at every listed open the tick rule starts fresh with no carry,
exactly as a bar's first page does today. The answer then carries one entry per
bar the page counted into in `bars`, ascending by `open_ms`, each open being
`first_open_ms` or one of `bar_opens`; its top-level `levels` is empty, its
top-level `trade_ticks` is the bars' sum, each bar's `levels` obey the level
rules below, and `carry` is the tick-rule state after the last counted trade of
the last bar. A bar that counted no trade may be omitted. Without `bar_opens`
the answer keeps today's shape: `bars` is empty and the levels stay top-level.
A request without any of these fields behaves exactly as before.

A multi-bar request and its answer:

```json
{
  "symbol": "NAS100", "from_ms": 1769999400000, "to_ms": 1769999580000, "max_ticks": 5000,
  "footprint_counts": true, "real_volume": true,
  "carry": {"price": "25001.7", "side": "buy"},
  "first_open_ms": 1769999400000,
  "bar_opens": [1769999460000, 1769999520000]
}
```

```json
{
  "request_id": "rust-footprint-bars-1", "symbol": "NAS100", "from_ms": 1769999400000,
  "to_ms": 1769999580000, "tick_size": "0.1", "complete": true,
  "through_ms": 1769999580000, "loaded_ticks": 412, "trade_ticks": 208,
  "carry": {"price": "25001.75", "side": "sell"}, "levels": [],
  "bars": [
    {"open_ms": 1769999400000, "trade_ticks": 90,
     "levels": [{"price": "25001.7", "buy": "12.50", "sell": "9.00"}]},
    {"open_ms": 1769999460000, "trade_ticks": 70,
     "levels": [{"price": "25001.75", "buy": "3.00", "sell": "4.00"}]},
    {"open_ms": 1769999520000, "trade_ticks": 48,
     "levels": [{"price": "25001.8", "buy": "0", "sell": "2.00"}]}
  ]
}
```

**Counted trades.** A tick is a trade only on the basis `price_basis` names. On
the last basis (`"last"`, a feed that reports its trades: an index, a stock or a
future, for example OANDA's US100) only a record that reports a last trade
counts — one carrying MT5's LAST flag (`8`, the last price changed), one that
moved a volume, or one carrying `TICK_FLAG_BUY` (`32`) or `TICK_FLAG_SELL`
(`64`). Such a feed sends each price update as two records at the same
millisecond: a quote record, whose flags name the bid or ask that changed while
its `last` still carries the previous price, and a last record flagged `8`
carrying the new one, so only the second counts. On the bid basis (`"bid"`,
absent, the default: MT5's default chart mode and most forex and CFD feeds) a
record counts when its weight is above zero: with `real_volume:false` that means
a `volume` greater than zero or MT5's BID flag (`2`, the bid changed), so a quote
that moved only the ask or the last price is no trade, while with
`real_volume:true` every record is weighed. With `real_volume:true` a trade's
weight is its `volume_real` when that is greater than zero, else its `volume`,
and a trade that moved neither is skipped; with `real_volume:false` its weight is
`1`, because MT5's Tick Volume counts bid changes, so quotes count there. A tick
that is not a trade is skipped; it still counts as a loaded tick.

**Traded price.** A counted trade trades at `last` on the last basis, and at
`bid` on the bid basis when that is greater than zero, else at `last`: the bid is
the price MT5 builds such a symbol's bars from, and the last price stands in for
a feed that quotes no bid. A tick without a positive traded price is no trade.
Levels are keyed by the traded price exactly, compared as decimals: two spellings
of the same value are the same level.

**Side.** Exactly one of MT5's `TICK_FLAG_BUY` (`32`) and `TICK_FLAG_SELL`
(`64`) names the side. Otherwise, with `last`, `bid` and `ask` all greater than
zero, a `last` more than half a point above the mid `(bid + ask) / 2` is a buy
and one more than half a point below it a sell; a last within half a point of
the mid names no side, because a feed may report a last that is only its mid
rounded to the price's digits — OANDA's "last" is exactly that — and read
strictly every such tick would be a buy. Otherwise the tick rule decides against
the carry: a traded price above the carry price is a buy, below it a sell, equal
to it keeps the carry's side, and with no carry it is a buy. A tick flagged both
ways names no side by its flags and goes through the same two rules. Every
counted trade then becomes the carry, which the answer returns.

**Pages.** A footprint page is bounded by `max_ticks` records read and by the
frame byte budget exactly like an exact price summary: `complete` pages end at
`to_ms`, an incomplete page excludes its final millisecond (`through_ms`) and
the next request re-reads it from there with the carry from before that
millisecond. An incomplete multi-bar page is continued the same way: its next
request starts at `through_ms` with the returned carry, sets `first_open_ms` to
the open of the bar `through_ms` falls in (or `through_ms` itself when a bar
opens there), and lists in `bar_opens` only the opens after `through_ms`. No
certified progress means `through_ms == from_ms`, zero loaded ticks and no
levels, so the range must be split. `loaded_ticks` counts the records read
(trades and non-trades), `trade_ticks` the counted ones, and
`trade_ticks <= loaded_ticks`.

`levels` are unique, positive prices, each with non-negative `buy` and `sell`
volumes whose sum is above zero, and there are never more levels than counted
trades. With `real_volume:false` every `buy` and `sell` is a whole number of
trades and their sums equal `trade_ticks`. A page that counted no trade carries
no level and returns the carry it was given. `complete=false` with trades is a
normal truncated page; the history reader never samples a range.

### Pagination and request errors

For an incomplete raw page, retain only ticks before its final timestamp and
request that final millisecond again. Do not append both copies of that
millisecond. If no complete prefix exists, split the range. A 1 ms range that
still exceeds capacity remains an incomplete fragment; never sample it.

The history reader serves each tick request in one pass on its own thread: no
work slices and no prefetch. A page reads `CopyTicks` from `from_ms` for one tick
more than `max_ticks` and keeps the ticks before `to_ms`, so it costs at most
`max_ticks + 1` ticks however many the range holds; the page is complete when
that prefix holds no more than `max_ticks` ticks. A `from_ms` of 0 reads from
1 ms, because `CopyTicks` answers a zero start with the newest ticks. While MT5
reports the symbol unsynchronized, or the read fails, it retries every 100 ms for
at most 60 s
(`BRIDGE_HISTORY_READ_DEADLINE_MS`). A read blocks the reader's heartbeats, so
the host allows a history connection with a written, unanswered request up to
150 s of silence (`TICK_ANSWER_TIMEOUT`) and an idle one the usual 6 s. A
read that never succeeds, a buffer that cannot be allocated or a page that cannot
fit the frame budget produces a correlated `error` whose envelope `id` matches
the tick request, code `INTERNAL_ERROR` or `FRAME_TOO_LARGE` (a reason naming
the frame), and `retryable=false`. Rust ends the profile without resetting the
session; stale correlated errors are ignored. Other protocol errors remain
fail-closed; failed requests are not retried automatically.

Every page the reader delivers is logged in the terminal's journal, bars as
`history page delivered` and ticks as `tick page delivered`, with three
durations in milliseconds: `read_ms` (the MT5 read, synchronization retries
included), `build_ms` (counting and serialization up to the socket write) and
`send_ms` (the socket write). They show which stage a slow load spends its time
in; they are diagnostics, not part of the wire format.

A raw tick page writes its records straight into the frame buffer. Prices and
`volume_real` that lie on their decimal grid are written from their scaled
integers, and every other value goes through `DoubleToString` itself, so the
bytes are the same as the text encoding's. Each page first checks this on its
first record against the text encoding. If they differ, the reader logs
`fast tick encoding mismatch` with both spellings and encodes that page through
the text path.

The EA slices a symbol search: it parks the scan of the terminal's symbol list
and advances it by at most one `BRIDGE_TICK_WORK_SLICE_MS` (12 ms) slice per
20 ms timer turn, so the
`symbol_search_result` of a large list is sent on the turn that finishes the scan
instead of stalling one turn.

### Indicator ticks (desktop route, no wire change)

An indicator calculated on N-tick bars ("1 tick", "10 ticks", "100 ticks",
"1000 ticks" calculation timeframes) needs the raw ticks of a range of the chart
symbol while the tick profile may be loading a range of its own. The desktop
command `request_indicator_ticks(state, chart_id, key, symbol, from_ms, to_ms,
max_ticks)` reads such a range for the open chart `chart_id` names — absent or
`null` asks for the active chart, and an id no open chart carries is refused with
`chart is not open` — with the `tick_history_request` message above, so the EA
needs no change; the answer is published on its own event instead of
`tick-profile`.

The command is read-only and refused unless the bridge is connected (`bridge is
not connected`), `symbol` equals that chart's symbol (`symbol is
not the chart's symbol`), `key` is 1–64 characters of `[A-Za-z0-9_:-]` (the
indicator series key rule; anything else is `invalid indicator ticks key`) and the
half-open range and page pass the message's own bounds (`from_ms < to_ms`,
`max_ticks` in `1..=negotiated max_ticks_per_page`; anything else is `invalid
tick history request`). `price_counts` is never requested, so the answer is
always the raw `tick_history_snapshot` format.

Every open chart keeps slots of its own for the route — apart from the tick
profile's request, its tick and bar caches and its events — so an indicator read
can neither displace a profile page nor be consumed as one, and vice versa, and
two charts can queue a read under the same key without either answering the
other's. The host's tick bars reads (`chart-tick-bars` and
`chart-tick-bars-live`) and its footprint reads (`chart-footprint` and
`chart-footprint-live`) belong to the chart they are read for and queue on that
chart, and so does the live read of a chart's own profile (`profile-live`). At most 8 keys are kept per chart
(queued or awaited); a request for a new key beyond that drops the
oldest one, and a newer request for a key replaces the older one together with
the response it still awaited (latest per key wins). Each queued request is
written as one `tick_history_request` under the id `rust-indicator-ticks-<n>`;
the id it was given is recorded per key, so a response for a replaced or unknown
id is ignored like a stale page and the tick profile's own ids stay untouched. A
new session drops every queued and awaited indicator ticks request of every open
chart, and a change of a chart's symbol drops that chart's own queued and awaited
tick requests, its tick bars, footprint and live profile reads among them, leaving
the other charts' alone. A switch of the active chart drops none of them.

The history reader serves one `tick_history_request` at a time: a newer one
silently cancels the request it was serving, and a cancelled id is never
answered. The host therefore keeps at most one tick history request in flight at
once, across every open chart and the tick profile together. A flush writes at
most one queued indicator ticks request, and only while neither the tick profile
nor any open chart awaits an answer. The chart it writes for is the first one
with work in the turn order: the active chart goes first unless it took the last
turn, and the background charts follow the one served last, in rotation — so the
active chart takes every second turn while another chart waits, and no chart
starves. Within one chart it is the oldest queued request, except that a read
following the live feed — the reserved keys `chart-tick-bars-live`,
`chart-footprint-live` and `profile-live`, which ask again after every quote —
goes before the older ones, though never twice in a row while another request
waits: the chart's forming bar then waits for at most one history page, and a
live read that re-queues after every answer starves no history page. Beyond that
order: the tick profile's own page stays pending (not taken) while any open
chart's indicator ticks request is awaited, and no indicator ticks request is
claimed while the tick profile's page is awaited. The rest wait in the ordered
per-key queue, so a request queued behind the awaited one goes out only once that
one is answered; a newer request for the awaited key replaces it and frees the
wire slot at once, because its answer, if it still comes, is stale and ignored
like any other. An answer is matched against every open chart's slots, one chart
at a time, and names the chart that asked. A request the history reader has not
answered after 150 s (the reader itself fails a read after 120 s) counts as
failed for its id in whichever open chart awaits it: it is handled exactly like a
correlated `error` below, with the message `the terminal did not answer the tick
history request`, which frees the slot for the next queued request.

`indicator-ticks` event payload (camelCase, as emitted to the frontend):

```json
{
  "chartId": "main", "key": "volume-bars-100", "symbol": "NAS100",
  "fromMs": 1769999400000, "toMs": 1770000000000, "complete": true,
  "ticks": [
    {"timeMs": 1769999400123, "bid": "25000.1", "ask": "25000.3", "last": "0",
     "volume": 0, "flags": 6}
  ]
}
```

`chartId` is the open chart the event belongs to: the chart the read was asked
for. Prices and the last price stay
the decimal strings the wire carries — the
desktop never converts them to floats — and `volume` is the integer tick volume.
`flags` is the tick's raw MT5 flags (u32): its `TICK_FLAG_*` bits, which name
the side a deal traded on, so a tick chart can tell a buy from a sell. The field
is additive: a frontend that reads no flags ignores it. `complete` has the page
meaning above, and `ticks` is the oldest continuous prefix of the range, never a
sample. A correlated `error` frame whose envelope
`id` is one of these `rust-indicator-ticks-<n>` ids ends only that request and
publishes `indicator-ticks-unavailable`, named with the same chart:

```json
{"chartId": "main", "key": "volume-bars-100", "symbol": "NAS100", "message": "tick history synchronization timed out"}
```

That event is non-fatal, like `indicator-series-unavailable`: the session, the
reconciliation state, the dispatch gates, the tick profile and every other
in-flight read keep running. An error with an uncorrelated id still fails closed
as before.

### Chart tick bars (desktop route, no wire change)

A tick-built interval (`T<n>`, `S<n>`) draws bars the host builds from the chart
symbol's raw ticks, so the frontend never receives the ticks themselves. The
read-only desktop command `show_chart_tick_bars(state, chartId, symbol, interval,
grouping, priceBasis, paneBars, newestMs)` starts a read for the open chart
`chartId` names — absent or `null` asks for the active chart, and an id no open
chart carries is refused with `chart is not open` — where `grouping` is
`{"kind": "ticks", "count": n}` (`n` in `1..=100000`),
`{"kind": "seconds", "count": n}` (`n` in `1..=86400`) or
`{"kind": "range", "count": n}` (`n` in `1..=10000`, a bar spanning at most `n` of
the symbol's own tick sizes, read from the host's symbol cache), `priceBasis` is
the optional `"bid"`, `"last"` or `null` — the chart's own choice of the price the
interval's bars and footprint trades are built from, `null` following the symbol's
`chart_mode` — `paneBars` is the optional number of bars the chart shows at once
(`1..=500`; absent or `null` reads a pane of 500, the most one pane asks for), and
`newestMs` is the newest instant the chart knows the feed reached. An opening read
reads only those bars and draws after at most four pages with the bars it holds, so
the chart shows its bars at once and the rest of its pane loads one screen per
scroll. The read keeps the basis it started with, so a mirror that changes mid-read
never reprices the bars on screen. It is refused, changing nothing, with `invalid
tick chart interval`, `range tick size unknown` (a range grouping whose symbol the
host's cache holds no tick size for), `invalid tick chart pane bars` (`paneBars`
below 1 or above 500), `invalid tick chart instant` (`newestMs <= 0`), `bridge is
not connected` or `symbol is not the chart's symbol`. Every open chart keeps a read
of its own: a new `show_chart_tick_bars` replaces that chart's read in flight
(latest wins) and no other chart's;
`request_older_chart_tick_bars(state, chartId, olderBars)` names the older bars the
chart misses as `olderBars` (absent reads the read's own pane of bars, and zero is
refused with `invalid tick chart older bars`): a range read collects that many
bars before it builds, while an N-tick or seconds read reads the page before the
oldest bar it drew, one screen of the chart's bars per call;
`stop_chart_tick_bars(state, chartId)` drops that chart's read. A change of the
chart's symbol drops it too, and a new session drops every chart's; a switch of the
active chart drops none, so a background chart keeps drawing the pages it asked for.

**Reserved key.** The read's pages are issued on the indicator ticks route under
the reserved key `chart-tick-bars`, and the pages of its live tail under
`chart-tick-bars-live` beside them (no wire change); their
`tick_history_snapshot` answers are consumed by Rust and never published as
`indicator-ticks`, so a frontend key of either name is not answered. The read walks
back from `newestMs + 1` (half-open), starting with one minute and sizing every
next window from the rate the page before showed — as wide as the ticks it still
wants, at most four fifths of the page bound and at most 1024 times the
window before — so a page rarely comes back truncated. A truncated page keeps the
ticks before the newest millisecond it answered and asks only the rest of its window,
from that millisecond, when the rate its ticks showed says the rest fits one page;
otherwise, or when it was cut inside its first millisecond, it is not used and its
window is asked again narrower, and below one second the walk ends. No page
of a chart read asks for more than 50,000 ticks, however wide the negotiated page
bound is, so one page stays a quick read for MT5 even on a dense feed. An opening
read stops once it holds the chart's pane of bars, once it has read four pages that
carried ticks, or after 8 empty windows — whichever comes first — and draws the
bars it holds; the rest of its pane loads one screen per
`request_older_chart_tick_bars`, each of which asks a window sized for the chart's
own bars rather than for a full pane. A page that fails (a correlated error or the
answer timeout) ends the read with the bars it holds.

**Bars.** An N-tick bar groups N consecutive priced ticks (the bid, else the last
price), timed at its first tick's second and at least one second after the bar
before it; a seconds bar groups the ticks of one block of the broker day's grid,
timed at the block start. An N-tick bar never spans a trading break (owner
decision 2026-12-17): a break lies between two ticks when a quote session of the
symbol opens after the earlier tick and no later than the later one. Sessions that
touch across midnight or across the week's end are one session, so a symbol
quoting around the clock has no break, while a skipped session — a holiday — is
a break. A history read counts each run of ticks between breaks from its newest
tick, so a run's first bar is the short one; a live fold closes the forming bar
when the next tick opens a new session, so there the last bar before the break is
short, and a reload may therefore place those bars differently than the live
series did. A symbol whose record carries no `quote_sessions` (the mirror holds
none for it, or the EA is older than 1.025) or an empty list gets no break, so its
N-tick bars are not split. The ticks short of the oldest bar a read would draw are
held back and completed by the next older page.

**Range bars.** A range bar spans at most `n` of the symbol's tick sizes of price.
Each tick extends the forming bar until one would push it past that span: that tick
closes the bar on the bound the range reaches — `low + n × tick size` on an up
break, `high - n × tick size` on a down break — and opens the next bar from that
same bound. A tick that jumps over several ranges opens its bar on the last bound
it reached instead, and the ranges it skipped get no bar at all, so the series shows
a price gap there rather than bars nothing traded in. A range series is
path-dependent from its oldest tick, so a range read holds no tick back: every tick
it took is kept, and the last bar of a draw is the one still forming.

The event `chart-tick-bars` carries each draw:

```json
{
  "chartId": "main", "symbol": "NAS100", "interval": "T1000", "phase": "opening",
  "more": true,
  "bars": [
    {"timeMs": 1769999400000, "open": "25000.1", "high": "25003.4", "low": "24999.8",
     "close": "25002.0", "tickVolume": 1000}
  ]
}
```

`chartId` is the open chart the draw belongs to. `phase` is `opening` for the pane
a read fills, `older` for a page a scroll asked for, `rebuilt` for a range read, which collects the older bars the chart named and
publishes one rebuilt series from the new oldest tick, replacing the chart's bars,
or draws what it holds when the walk ends, and `live` for the bars a quote's ticks
changed (below); `more` is false once nothing older will be read. Over quiet pages the
host spaces its exact bar counts, so such a rebuild may hold up to about a quarter
more older ticks than the bars asked for needed. Prices stay decimal strings. An
opening read that ends short of a whole bar
draws the ticks it found as one bar (`tickVolume` below `n` for an N-tick interval),
which live ticks complete; an opening with no bars found no tick; an older draw with
no bars and `more: false` ends the chart's paging.

**Live tail.** Once the opening has drawn, a chart's tick bars follow its
feed (a chart the EA streams nothing for catches up from its last tick once its
feed is back, see "Chart feed"): every accepted quote of the chart symbol asks the read for the ticks
after the ones it took, in the half-open window from that end to the later of the broker clock and
the quote's own `time_ms + 1` — the read end the chart footprint's forming bar uses
— and the ticks those pages bring extend the chart's newest bar, rather than the
frontend folding quotes into bars. Its pages travel the same route under their own
reserved key `chart-tick-bars-live`, one page in flight at a time: a quote that
arrives while one is out is not lost, it widens the window the next one asks for. A
live read whose whole window the EA's live tick stream covers is answered by the host
instead of reaching the history reader, and one it does not cover is asked of
the history reader as before (see "Live tick stream" under "Tick history"). A
complete page is taken whole; a truncated page is taken only up to the newest
millisecond it answered — its oldest prefix, the ticks before the tick it was cut at
— and the next window starts from there. The taken ticks extend the chart's newest
bar exactly as the whole series would have grouped them (N ticks fill an N-tick bar
and then open the ones after it, a seconds bar takes the ticks of the block they
fall in, and a range bar folds along the path from the forming bar) and publish as a
`live` draw on `chart-tick-bars`: the newest bar as extended first, then every bar
after it, so the chart keeps its bars before the first live bar's time and replaces
the rest, and a quote with no tick behind it changes no bar. A range read keeps the
live ticks, so an older page's rebuilt series covers them instead of ending where
the opening read ended. A live page that fails (a correlated error or the answer
timeout) is only let go, with no tick taken from it: the next quote asks the same
window again.

A truncated page cut inside its first millisecond cannot be taken without leaving a
hole — more ticks share that millisecond than one page holds — so the live tail
stalls there: the host prints a `[bridge] WARN` line and publishes no live draw
after it, and the chart's bars stop following the feed until the interval is shown
again.

### Chart footprint (desktop route, no wire change)

The chart can draw the footprint of its own bars. It asks the host for one
with the read-only desktop command `set_chart_footprint(state, chartId, settings)`,
where `chartId` names the open chart — absent or `null` asks for the active chart,
and an id no open chart carries is refused with `chart is not open` — and
where `settings` is `null` (off, the default) or:

```json
{"rowSize": {"kind": "auto", "atrLength": 14}, "vaPercent": 70, "imbalancePercent": 300}
```

`rowSize` is either `{"kind": "auto", "atrLength": n}` with `n` in `1..=500`,
or `{"kind": "manual", "ticksPerRow": n}` with `n >= 1`; `vaPercent` is above 0
and at most 100 and `imbalancePercent` is above 0. Both percentages read a JSON
number or a decimal string, so the engine's exact decimals survive the
boundary. Anything else is refused with its reason and changes nothing:
`ticksPerRow must be at least 1`, `atrLength must be between 1 and 500`,
`vaPercent must be greater than 0 and at most 100`, `imbalancePercent must be
greater than 0`. No wire message is added — the command turns on the tick reads
the indicator ticks route above serves, under reserved keys of its own, so a
connected EA needs no change.

**Reserved keys.** The reads are issued under two reserved keys of that route
(no wire change): `chart-footprint` for the loaded window and
`chart-footprint-live` for the chart's forming bar. Those requests are issued by
the app itself, so their `tick_history_snapshot` answers are consumed by Rust
and never published as `indicator-ticks`: they feed the chart footprint's own
bars and forming bar instead. The keys obey the same rule, so a frontend key
named `chart-footprint` or `chart-footprint-live` is not answered — the
frontend's other keys are unaffected. The window read asks for the newest loaded
bar's ticks first and works back to the oldest loaded bar, or until 500,000
ticks are read, so a window deeper than that budget leaves its oldest bars
without a footprint. Its pages are planned from the candles the window was
loaded with: a page covers the run of newest unread bars whose summed
`tick_volume` — MT5's count of the ticks in each bar — times a safety factor of
1.25 still fits the page's `max_ticks`, and at least one bar. A window whose
bars report a tick count therefore costs as few pages as its ticks allow, where
a page used to start at one bar and grow. A bar whose candle reports a count of
0 (unknown) falls back to that growing page: one bar first, doubling while a
page fits and halving when one holds too many ticks. A wrong estimate costs
pages, never data: a page that held more ticks than its estimate planned is
re-read with fewer bars, and a bar that still does not fit is paged through one
millisecond at a time, exactly as before. A page the history reader's frame
budget ends before its `max_ticks` brought fewer ticks than it was sized for,
which says nothing about the candles' counts: it teaches the read how many ticks
one frame carries, and the pages after it in that read are planned to fit that
count while still asking their own `max_ticks`. The learned count only shrinks,
so a page that comes up short again lowers it further and the plans narrow until
one fits, and a page planned from bars keeps its own halving.

When the history connection negotiated `tick_footprint_counts:true`, these same
two reads ask for MT5's counted pages ("Footprint counts" above) instead: each
request carries `footprint_counts:true`, the mirrored symbol's `price_basis`, the
bar's `real_volume` rule and the `carry` its last page returned, one page
covering one bar or the rest of it, and the answer's
per-price levels become the bar's ticks, so a bar costs one page per page of its
trades rather than a page per slice of its raw ticks. A reader without the
capability keeps the raw tick pages described here unchanged, and the keys, the
events, the `incomplete` rules and the timing lines are otherwise the same, a
counted page's line naming `trades=` instead of `bid_changes=`.

Every answered window page and every finished window read prints one timing line
to the desktop's stderr with the bars and ticks it covered and its milliseconds —
since the page was queued for a page, since the read started for the finished
read. A page line also carries `bid_changes`, the ticks of the page that report
MT5's Bid flag (flag `2`, the bid changed), and `mt5_tick_volume`, the summed
`tick_volume` of the loaded bars that open inside the page's range, so the
footprint's own tick count can be compared with MT5's Tick Volume. Like the tick
profile's decision lines they are `[bridge] INFO` lines and stay off unless
`MT5_BRIDGE_PROFILE_LOG=1`:

```text
[bridge] INFO footprint ticks NAS100 page 1769999940000..1770000000000 bars=2 ticks=37 complete=false waited_ms=64 bid_changes=6 mt5_tick_volume=37
[bridge] INFO footprint ticks NAS100 read finished bars=300 ticks=41207 pages=4 elapsed_ms=311
```

A bar's footprint is computed from all of its ticks or not at all. A bar is kept
only when every page covering it, from its open through its end, held its whole
range; a bar the read stopped inside keeps no ticks and is left out, as a bar
the read never reached is. The read stops inside a bar when one millisecond of
it holds more ticks than a page, when the tick budget runs out inside it, or
when a correlated error ends the read while it is paging through that bar.

The forming bar also comes from MT5's tick history, never from the sampled
quotes: each accepted `quote_update` of the chart symbol re-reads the forming
bar's ticks to the broker's time (the latest heartbeat's
`market_session.server_time_ms`, or the quote's own `time_ms` when that is
later, and the bar's own opening millisecond while neither is known) under
`chart-footprint-live`, at most once per 500 ms, and a whole re-read replaces
the forming bar's ticks; the read starts at the bar's open, and once a whole one
has covered the bar up to a millisecond M the next asks only from M — M
included, because MT5 may still add ticks to it — and its whole
answer replaces the bar's ticks from M on, while a re-read that does not come
back whole (more ticks than one page, or a correlated error) drops the bar's
ticks and the one after starts at the bar's open again. A counted page the read
no longer waits for — one for a range the forming bar has moved past — is let go
instead of asked again: the next quote asks the page the bar's fresh end names.
The closing read of the bar the chart left is the one read that retries such a
page (three times) before it gives the bar up, which keeps it out of a loop
nobody would leave. When the chart's forming bar changes, the bar that just
closed is read once more to its own end — resuming from that same millisecond
too — and then counts as complete. A new session or a change of the chart symbol
drops both reads and the ticks they collected. Under a negotiated `tick_stream`
the forming bar's re-read stays a raw read, even when `tick_footprint_counts`
was negotiated and the window read keeps the counted pages, and a re-read whose
whole window the stream covers is answered by the host instead of the history
reader (see "Live tick stream" under "Tick history").

Turning it on starts a read of the loaded window and re-reads the forming bar
after each accepted quote of the chart symbol. A chart that asked for no
footprint reads no ticks at all, and turning the chart footprint off starts no
read and publishes nothing more.

Every open chart keeps its own settings, tick feed and events, so turning the
footprint on or off for one chart leaves the others' alone. Each chart
reads and publishes its own window, and its forming bar follows its own live feed.
Without the `chart_feeds` capability only the active chart has one. A change of the
chart's symbol drops its feed, a new session drops every chart's, and a switch of
the active chart drops none.

Three camelCase Tauri events carry the answer. `chart-footprint`:

```json
{
  "chartId": "main", "symbol": "NAS100", "timeframe": "M1", "ticksPerRow": 12,
  "bars": [
    {
      "openMs": 1769999940000, "volume": "real", "buyVolume": "12.5", "sellVolume": "9.0",
      "buyTrades": 12, "sellTrades": 9,
      "poc": 250001, "vah": 250004, "val": 249998,
      "rows": [
        {"row": 249998, "downPrice": "24999.8", "upPrice": "25000.0",
         "buyVolume": "2.0", "sellVolume": "3.5", "buyTrades": 2,
         "sellTrades": 3, "buyImbalance": false, "sellImbalance": false}
      ]
    }
  ],
  "incompleteBefore": 1769999880000, "incomplete": [1769999880000]
}
```

`chartId` is the open chart the event belongs to, in all three events. `bars` holds one
footprint per bar whose whole range a read covered, oldest
first, and never a bar the read stopped inside: those are named, ascending, in
`incomplete`, and `incompleteBefore` is the newest of them (`null` when the
window was read whole), so the chart can say that ticks before that time are
incomplete. Prices and volumes are decimal strings, as the wire carries them;
`ticksPerRow`, `openMs`, the trade counts and `poc`, `vah` and `val` stay
numbers. The event is published after every answered page of the window read
while the read is still going, so the chart shows the newest bars as soon as the
first page lands instead of after the whole read: `bars` then holds the bars the
read has taken whole so far — its newest ones, because it reads them first — and
a bar it has not reached yet is simply absent, so `incomplete` and
`incompleteBefore` name only bars a page actually stopped inside. The event is
published once more when the window read finishes — the window covered, the tick
budget spent or the read stopped inside a bar, including a read a correlated
error ended — and again whenever the bar the chart left behind lands complete.
`rows` are the engine's own rows: contiguous price levels, each a whole number of
`ticksPerRow` ticks of the symbol's mirrored tick size, with the volume each side
traded, and `poc`, `vah` and `val` name rows by row number.

Each row also carries `buyTrades` and `sellTrades`: the number of trades that
side took in it. A trade is one tick the bar's trade-only rule counts — on the
symbol's price basis, below — on the side its own tick flag names, or, for a tick
flagged neither or both ways, the side its own prices give it: a tick with a last
price, a bid and an ask is classified by comparing its last price with its own
bid/ask mid (above the mid a buy, below it a sell), and otherwise, or within
half a point of the mid, the side the tick rule gives it (above the previous
price a buy, below it a sell, at the same price the previous trade's side), so a
tick of two and a half lots is one trade and a row's trade counts are the ticks
behind its volumes, not the volumes themselves. A bar's own `buyTrades` and
`sellTrades` are the sums of its rows' counts, and a row no trade reached counts
`0` on both sides. The four fields are additive: a consumer that writes volumes
ignores them.

Which records this trade-only rule counts, and the price they trade at, follows
the symbol's price basis, the same rule the counted footprint pages apply
("Footprint counts" above): on a last-built symbol (an index, a stock or a
future) only a record that reports a last trade counts — MT5's LAST flag (`8`), a
volume, or a side flag — and it trades at its last price; on a bid-built one
(most forex and CFD feeds) a record counts when it moved a volume or the bid
(MT5's Bid flag), so a quote that changed only the ask or the last price is no
trade, and it trades at its bid, or at its last price when the feed quotes no
bid. MT5's Tick Volume counts the ticks that changed the bid, so a bid-built
quote-only bar's trades — and its volume, which counts one trade per tick —
match it. A tick of real volume is a trade whatever its flags.

Some CFD feeds set both MT5 side flags (`TICK_FLAG_BUY` and `TICK_FLAG_SELL`) on
every quote, which names no side; such a record, and any record whose flags name
neither or both, goes through the quote rule with its half point of tolerance
around its own bid/ask mid and then the tick rule, as the counted pages do.

`volume` is `real` when MT5 reports lots and `ticks` when no tick of the bar
carries one and each tick counts as a trade. A bar the engine rows no level of
— no trade it counts, every price beyond the tick grid — is left out, and a
chart whose symbol the mirror has no tick size for publishes neither event.

A manual row width is used as given. An automatic one is resolved by the host
once when the chart footprint is turned on and again whenever the window is
loaded (a symbol or timeframe change), never on a live tick:
`ticksPerRow = max(1, round(0.2 × ATR(atrLength) / tickSize))`. The ATR is
Wilder's average true range over the loaded window's candles — seeded with the
mean of the first `atrLength` true ranges, then smoothed, and averaging the
ranges the window has when it holds fewer — and `tickSize` is the mirrored tick
size. That is the charting platform's documented automatic row size,
`0.2 * NormalizedATR`, read as an ATR in the symbol's own ticks; how it
normalizes is undocumented, so this is an approximation. A window without two
readable bars, or a symbol the mirror has no tick size for, names one tick.

`chart-footprint-forming`, published after each whole re-read of the forming
bar:

```json
{
  "chartId": "main", "symbol": "NAS100", "timeframe": "M1", "ticksPerRow": 12,
  "bar": {"openMs": 1769999940000, "buyVolume": "2.0", "sellVolume": "3.5",
          "buyTrades": 2, "sellTrades": 3, "poc": 249998, "vah": 249998,
          "val": 249998, "volume": "real",
          "rows": [{"row": 249998, "downPrice": "24999.8",
                    "upPrice": "25000.0", "buyVolume": "2.0",
                    "sellVolume": "3.5", "buyTrades": 2, "sellTrades": 3,
                    "buyImbalance": false, "sellImbalance": false}]}
}
```

`bar` is `null` while the host holds no whole ticks for the forming bar: after a
re-read that did not come back whole, and at the moment the chart leaves the bar
behind to read it to its end. No event is published while the chart
footprint is off.

On a tick-built interval (ticks, seconds or range) the host computes each drawn
bar's footprint from the very ticks that built it and names the interval code as
`timeframe` (for example `"T10"`, `"S5"` or `"R40"`). While such a series is drawn
the host reads no MT5 footprint for that chart: the ticks that built its bars are the
only source of its footprints, the MT5 window's ticks are kept only while an observer
of the active chart's ticks needs them, a quote queues no read under
`chart-footprint` or `chart-footprint-live`, and stopping the tick interval reads
the stored window again. A tick-built bar is always built of its whole ticks, so no
bar is incomplete: `chart-footprint` carries the
closed bars only, with `incomplete` always empty and `incompleteBefore` always
`null`, and it goes out for the whole window after the opening draw, after a
rebuilt series (a range chart that loaded older bars), when the footprint is
turned on and when its settings change. A live draw that closes bars, and an
older draw, publish `chart-footprint-closed` with only the bars they finished,
right before `chart-footprint-forming`; the whole window goes out instead when
the tick size or the settings are not the ones of the last `chart-footprint` of
that chart.

`chart-footprint-closed`:

```json
{
  "chartId": "main", "symbol": "NAS100", "timeframe": "R40", "ticksPerRow": 12,
  "bars": [
    {
      "openMs": 1769999940000, "volume": "real", "buyVolume": "12.5", "sellVolume": "9.0",
      "buyTrades": 12, "sellTrades": 9,
      "poc": 250001, "vah": 250004, "val": 249998,
      "rows": [
        {"row": 249998, "downPrice": "24999.8", "upPrice": "25000.0",
         "buyVolume": "2.0", "sellVolume": "3.5", "buyTrades": 2,
         "sellTrades": 3, "buyImbalance": false, "sellImbalance": false}
      ]
    }
  ]
}
```

`bars` holds one footprint per bar the draw finished, the same bar shape as
`chart-footprint`, oldest first; a finished bar without a footprint is left out.
A consumer merges the bars by `openMs` into the ones it holds, and it must listen
to all three events before it turns the footprint on. MT5 timeframes publish only
`chart-footprint` and `chart-footprint-forming`, as before. This is a desktop
naming choice only; there is no wire change.

## Open charts (desktop, no wire change)

The desktop holds 1 to 8 open charts, one of them active. It starts with the first
chart of the saved layout, under the id that chart's drawings and settings are
saved under; when the layout cannot be read it starts with the id `main`.

`show_charts { chartIds, activeChartId }` replaces the open charts and the active
one. A chart id is 1–64 characters of `[A-Za-z0-9_-]`. The command is refused
without changing anything for `invalid chart id`, `between 1 and 8 charts can be
open`, `a chart is listed twice` and `the active chart is not open`. A chart that
stays open keeps its state and a new one starts empty.

Changing the active chart clears the risk preview and the order check. An EA that
negotiated `chart_feeds` is sent the new list of feeds, also when only a background
chart opened or closed, and the new active chart keeps its quote; an older EA is
asked to feed the new active chart, whose quote is cleared until it does. Orders, the journal, reconciliation
and commands already submitted are not touched.

## Desktop tick-profile events

These are camelCase Tauri events, not additional TCP message types. Sequential
pagination preserves request/session/symbol/generation identity.

Every open chart owns its profile: the load in flight, its tick and bar caches and
its live windows. `request_tick_profile`, `cancel_tick_profile` and
`release_live_tick_profile` take an optional `chartId` — absent or `null` asks for
the active chart, and an id no open chart carries is refused with `chart is not
open` — and a request whose symbol is not that chart's is refused with `profile
symbol does not match the chart`. Each event below names its chart in `chartId`. A
chart's own symbol change ends its load and its live windows, a new session ends
every chart's, closing a chart cancels its load, and a switch of the active chart
ends none.

**`tick-profile-progress` payload:**

```json
{
  "chartId": "main", "symbol": "NAS100", "fromMs": 1769999400000, "endMs": 1770000000000,
  "completedPages": 4, "pendingPages": 3, "loadedTicks": 17321
}
```

`loadedTicks` counts accepted prefixes/complete pages and terminal 1 ms
fragments; it excludes discarded split pages and final timestamps awaiting
reread. After 250,000 accepted ticks, exact per-price aggregation replaces raw
storage and fetching continues to the range end without sampling.

| Safeguard | Limit / behavior |
| --- | --- |
| Raw cache | 100,000 ticks / 128 ranges per open chart, trimmed after each page. |
| Summary cache | 250,000 price records / 128 complete ranges per open chart; reuse contained segments, fetch edges again; clear on session change. |
| Active fetch | 2048 processed pages. |
| Accumulator | 1,000,000 contribution prices and 1,000,000 BID prices. |
| Exceeded work/price limit | More than 2048 tick pages or more than 1,000,000 distinct prices switch the whole range to the approximate bar profile (below); all tick data collected so far is discarded. Any other limit (count overflow, tick size change mid-profile, an unreadable tick price, a single millisecond holding more ticks than one page) ends in a nonfatal `tick-profile-error` whose `message` names it. A histogram of only the range's beginning is never rendered. |

Summaries are not interpolated or trimmed; overlapping cache entries are
replaced and future data is not cached. Terminal incomplete fragments yield
`complete=false` after the full range is processed.

Desktop behavior, no wire change: every profile request's `endMs` is clipped
to the newest quote time (`quote_update.time_ms`; fallback: newest bar open
time), because ticks before the newest quote are final while a completed raw
page is cached by its requested end. A range refreshes with ticks at most once
per 2 s — that reload is the fallback while no live result arrives (see "Live
profile" below) — never while a request is pending, while the newest bar opens
before its `endMs` (the end may be an empty future slot); when a bar opens at or
after `endMs` it refreshes once more, then never. A range ended on an older bar
never refreshes.

`cancel_tick_profile` invalidates the active generation and emits:

**`tick-profile-cancelled` payload:**

```json
{"chartId": "main", "symbol": "NAS100", "fromMs": 1769999400000, "endMs": 1770000000000}
```

Cancellation preserves the bridge session. With no active profile, the
command succeeds without emitting an event. Late snapshots are ignored.

### Live profile (no wire change)

An open range is kept live from the terminal's ticks between two full loads.
`request_tick_profile` takes two additive arguments. `liveUntilMs` (a number or
`null`) is the range's own end, sent when the request's `endMs` was clipped to
the live edge, so the host knows where the open window stops. `liveKey` (a string
or `null`) names the window; every drawing has its own key, so every open range is
live at once, without a limit on their number.

- A request with a `liveKey` replaces that key's window: by a new one while
  `liveUntilMs` is beyond `endMs`, otherwise by none. Other keys' windows stay.
- A request with neither argument leaves every window as it is. A live end without
  a key, or an empty key, is refused before any state changes.
- `release_live_tick_profile { liveKey }` drops that key's window; an unknown key
  succeeds. `cancel_tick_profile` ends only the load in flight.
- A window request for another symbol drops that chart's windows of other symbols, a
  timeframe switch of the same symbol keeps them, and a new session drops every
  chart's.
- A chart's windows follow its own live feed. Without the `chart_feeds` capability only
  the active chart has one: a background chart's windows wait and are read on from
  where they stopped once the chart is active again.

Those reads use the indicator ticks route under the reserved key `profile-live`
(no wire change): Rust consumes their `tick_history_snapshot` answers and never
publishes them as `indicator-ticks`, so a frontend key of that name is not
answered, like the other reserved keys. After each accepted `quote_update` of the
chart symbol the host sends one read that all the windows share: from the lowest
edge of the windows behind the quote, up to the quote's `time_ms` and never past
the latest of their range ends, one read at a time. The next read waits 250 ms or
four times the time the last page's results took to calculate, whichever is
longer, so a large profile updates less often instead of not at all. A window
seeded while a read was in flight, whose edge lies before that read's start, waits
for the next one, so no tick is skipped. A live read whose whole window the EA's live tick stream covers
is answered by the host instead of the history reader (see "Live tick stream"
under "Tick history").

Each page a window can fold advances its profile and is published as that window's
own `tick-profile-live`, whose payload is a `tick-profile` result — the same
fields, `source` and `complete` included — plus `liveKey`. Its `endMs` is the newest instant the host
folded, the exclusive end of the ticks it read, so it moves the profile's end
forward; the page reaching the range end publishes it and closes the window. A
page the host cannot fold — one of another symbol, one that does not advance the
edge, or a failed read — ends the live windows waiting on it until a full load
seeds them again, and the 2 s reload covers those ranges meanwhile.

The frontend paints a live result at once, and only when it carries the drawing's
own `liveKey`, the awaited `tick-profile` has settled, the result names the same
symbol and `fromMs`, and
its `endMs` is newer than the painted one and at most the committed range's end;
the painted end then moves to that `endMs`. While live results keep arriving
(within 4 s of the last one) the 2 s reload is skipped, so an open range follows
the tape instead of reloading it.

An open range whose full load answered with `source: "bars"` is live from its
bars. After an accepted `quote_update` the host asks for the newest bars of the
profile's own timeframe, from the newest bar it holds up to the quote's
`time_ms` and never past the range's end, with the existing `history_request`
page form. The request travels on the indicator series route under the reserved
key `profile-bars-live`: its answers are never published as `indicator-series`,
and a frontend request for that key is refused. One read is in flight at a time
and serves every open window of its timeframe, with the same pause between reads
as the tick windows. The read is dropped with the chart's live profile when the
chart's symbol changes. The fetched bars replace the held ones from their first open
time on, and each window is published as `tick-profile-live` with
`source: "bars"`, its `barTimeframe` and its `coveredFromMs`. A window ends until
the next full load starts it again when the fetched bars do not join the held
ones, when the read fails, or when the range has grown past the bar limit of its
timeframe, where the full load chooses a coarser one.

### Hybrid profile: ticks or bars (no wire change)

A `tick-profile` result carries three additive fields: `source` (`"ticks"` or
`"bars"`), `barTimeframe` (e.g. `"M1"` for `bars`, `null` for `ticks`) and
`coveredFromMs` (number or `null`): the open time in UTC milliseconds of the
oldest bar behind a `bars` profile when the broker's history starts after
`fromMs`, so the profile does not cover the beginning of the range; `null` when
the whole range is covered, and always `null` for `ticks`. A consumer must show a
non-null `coveredFromMs` as partial (the chart labels it `M2 · from 20 Mar`).

When the tick cache does not already cover the range, the desktop first reads
bars with the existing `history_request` page form (`before_ms`), under
request ids `rust-profile-bars-<n>`, in slots of their own (the chart's lazy
loading page slot is never shared). The **estimate** is one page ending at the
range end, on the smallest supported timeframe whose nominal bar count over the
range is at most 998 (`bars` = nominal count + 2, at most 1000). From the bars
overlapping `[fromMs, endMs)` (`MN1` by calendar month) and the cached symbol
tick size and point, `trading_core::volume_profile::estimate_profile_load`
returns the tick volume and an upper bound of distinct BID/ASK prices. The
source is `bars` when any of these holds, otherwise `ticks`:

- estimated ticks > `tickProfile.maxEstimatedTicks` (`config/bridge.json`);
- distinct prices > 1,000,000 (the accumulator limit);
- `ceil(ticks / negotiated max_ticks_per_page)` > 2048 (the page limit).

Any estimate failure (a correlated error frame, an invalid snapshot, a page
that does not reach back to `fromMs` while history continues, no cached symbol
metadata, no timeframe that fits) chooses `ticks`: the tick path never paints
partial data. An error with a `rust-profile-bars-` id is correlated and handled
as above. Uncorrelated EA errors (`ea-<n>` ids, or any id Rust did not issue for
these requests) stay fail-closed as before.

**Bar profile.** The timeframe is the smallest supported one with at most
200,000 nominal bars over the range. Pages of 1000 bars are read backwards from
`endMs` until the oldest bar opens at or before `fromMs` or `complete=false`
(history exhausted); at most 220 pages. A page that is not strictly older than
its anchor, or an error, ends the profile with a `tick-profile-error`. Bars
overlapping the range are kept whole (edge bars are not prorated), and the
profile uses the tick profile's row grid and value area. Volume is each bar's
`tick_volume` spread uniformly over `[low, high]`; the `ask` series holds UP
volume (`close > open`) and the `bid` series DOWN volume (a doji splits evenly),
so bar profiles are approximate. `tick-profile-progress` is emitted per bar
page (`loadedTicks` is the tick volume of the bars loaded so far).

**History that ends inside the range.** When a bar walk ends because history is
exhausted (`complete=false` or an empty page) while its oldest bar opens after
`fromMs`, the profile is not finished with that timeframe. The whole range is
walked again, from scratch and never mixing timeframes, on the next coarser
supported timeframe that is at least twice as coarse as the one just tried
(neighbouring timeframes such as M2/M3 are built from the same base history and
end at the same place), up to `D1` and at most 10 retries. The first timeframe
whose oldest bar opens at or before `fromMs` is used and `coveredFromMs` is
`null`. If none reaches the range start, the timeframe reaching furthest back is
used, the finest among equals (a coarser timeframe replaces the best only by
reaching back at least one of its own bars, because bars open on their
timeframe's grid), and `coveredFromMs` is the open time of its oldest bar. The
page bound (220) applies per attempt. A timeframe whose history start was found
is remembered per (symbol, timeframe) with the bar cache, so a repeat request
does not page that history again; a closed repeat range is answered from the
cache alone.

**Bar cache (no wire change).** The desktop keeps the fetched bars in memory as
one contiguous, strictly time-ordered series per (symbol, timeframe)
(`trading_core::volume_profile::BarSeries`), so the 2 s refresh of an open range
does not page the whole history again. Bars older than the newest cached bar are
final; the newest may still be forming and is always re-fetched. A request pages
`before_ms` back from `endMs` only until a page reaches the cached newest bar
(that bar and anything newer replace the cache), then, if the range starts
before the cached oldest bar and history does not end there, pages back from the
cached oldest bar. A closed range inside the series sends no request. The result
equals a full fetch of the same bars. The cache fails closed: a gap that is not
bridged within 8 pages (a long pause), a range that does not meet the cached
series, an overlap listing different bar times, or unordered data drops the
entry and the range is fetched fresh. Bounds: at most 3 series, each trimmed to
the newest 200,000 bars (LRU eviction). The cache is cleared on handshake, on
disconnect or protocol error, and for other symbols on a symbol change; a new
request or `cancel_tick_profile` keeps it. The estimate page is not cached. The
remembered history starts (at most 64) are cleared with the series.

A new request, `cancel_tick_profile`, a session change or disconnect and a
symbol change invalidate the estimate and the bar pages (generation); stale or
mismatched responses are ignored. One profile per open chart is in flight at a
time, and the charts' tick pages go out one after another, the active chart's first. Its
`tick_history_request` page shares the history reader's one tick history slot
with the indicator ticks route above, so a profile page waits while an indicator
ticks request is awaited, and the other way round; see "Indicator ticks".

**Decision log (desktop stderr, no wire change).** With `MT5_BRIDGE_PROFILE_LOG=1`
each profile prints one `[bridge] INFO` line for the choice to the `pnpm dev`
terminal; without it (the default) the info lines stay off, because a live
profile refreshes every few seconds. `[bridge] WARN` lines for a degraded case
are always printed. Info lines look like:

```text
[bridge] INFO tick profile NAS100 2026-03-31T00:00Z..2026-06-02T00:00Z: source=ticks reason=under-budget estimate tf=H2 bars=742 ticks=16.4M/30M prices=410k/1M pages=63/2048
[bridge] INFO tick profile NAS100 2026-03-31T00:00Z..2026-06-02T00:00Z: source=bars reason=over-tick-budget tf=M1 estimate-tf=H2 bars=742 ticks=40M/30M prices=1/1M pages=1/2048
[bridge] INFO tick profile NAS100 2026-03-01T00:00Z..2026-09-10T00:00Z: bars tf=M2 history ends 2026-03-20T19:48Z before range start; retry tf=M4
[bridge] INFO tick profile NAS100 2026-03-01T00:00Z..2026-09-10T00:00Z: partial-history from=2026-03-20T19:48Z tf=H1
```

The `retry` line is printed for each coarser timeframe tried; `partial-history`
follows the `completed` line when `coveredFromMs` is non-null.

`reason` is one of `under-budget estimate`, `estimate-incomplete`,
`no-symbol-metadata`, `no-timeframe-fits`, `estimate-invalid`,
`estimate-error code=<ErrorCode>`, `estimate-page-invalid`, `over-tick-budget`,
`over-price-cap`, `over-page-cap`. `tf` is the collection timeframe of a bar
profile and `estimate-tf` the estimate page's timeframe when both are shown.
Other lines: `safety-net source=bars after limit=pages|distinct-prices` (the
tick path fell back mid-load), `served from cache source=...`, and
`completed source=... elapsed_ms=... pages=... [bars=...]`, and a WARN
`history page <symbol> <tf> before_ms=<ms> failed: <code>` for a failed chart
history page. Lines carry the symbol, range and counts only.

## Protocol errors

**`error` payload:**

```json
{"code": "UNSUPPORTED_VERSION", "message": "unsupported protocol version", "retryable": false}
```

Codes: `MALFORMED_FRAME`, `FRAME_TOO_LARGE`, `INVALID_MESSAGE`,
`UNSUPPORTED_VERSION`, `AUTH_FAILED`, `HANDSHAKE_REQUIRED`, `SESSION_MISMATCH`,
`INTERNAL_ERROR`. Protocol/auth/session errors close the connection; the
correlated tick-page errors described above affect only the active request.
Request-specific risk/check/reconciliation/command errors carry their own
correlation IDs and do not by themselves authorize execution or retry.

## Runtime setup

Installation paths, token/port configuration, and native Windows/Wine startup
are documented in the [bridge guide](../../mql5/bridge/README.md#optional-mt5-startup) and
[EA setup guide](../../mql5/bridge/README.md). Process management is outside the
TCP protocol; starting MT5 does not attach the EA or satisfy dispatch gates.
