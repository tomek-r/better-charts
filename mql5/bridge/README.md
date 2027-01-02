# MT5 bridge

[BetterChartsBridge.mq5](Experts/BetterChartsBridge.mq5) is the TCP client and
only component that calls the MT5 trading API.
[BetterChartsHistoryReader.mq5](Experts/BetterChartsHistoryReader.mq5) is the
read-only expert that serves every history read. Both require
compilation in MetaEditor with 0 errors and 0 warnings. Follow the
[connection instructions](../../README.md#connect-to-metatrader-5).

## EA inputs

| Input | Default | Purpose |
| --- | --- | --- |
| `InpBridgeHost` | `127.0.0.1` | Local desktop listener |
| `InpBridgePort` | `8765` | Listener port |
| `InpBridgeToken` | Empty | Must match the app's private token |
| `InpBridgeMaxFrameMiB` | `8` | Negotiated frame budget |
| `InpBridgeMaxTicksPerPage` | `262144` | Negotiated tick-page limit |
| `InpBridgeTimingLog` | `false` | Off by default; prints timer turn and order-command wait times every 10 s |

Allow only the local endpoint in MT5's Expert Advisor settings. DLL imports
are unnecessary. Start the desktop listener before attaching the EA; attach
one bridge EA, which opens the history reader on a chart of its own (see
[History reader](#history-reader)).

Trading permissions are reported in the handshake and again whenever they change,
so the EA needs no reattach after switching them. Risk preview, OrderCheck and reconciliation are read-only;
submit/modify/close/cancel can execute trades. Commands are session-bound,
journaled and sequential, with no automatic retries. See the
[protocol contract](../../docs/protocol/bridge-v1.md).

EA version `1.024` closes a chart it opened for the history reader when it
stops before the reader showed there: the template is deleted on stop, so
that chart would otherwise stay empty in the MT5 profile and a new one
would be opened on the next start.

History reader version `1.009` takes the longest wait for a page from the request (`wait_ms`), so the app can read a
watched symbol's daily bars without holding up a chart while MT5 still builds them.

History reader version `1.008` says in every raw tick page whether MT5 read it without
an error, because MT5 returns only the ticks it has so far when its own wait for the
history runs out.

History reader version `1.007` finds another copy of itself by the temporary
terminal global variable `BetterChartsHistoryReader.alive.<chart id>` each copy
refreshes every second, instead of asking other charts, which could stop the
reader for good while a chart was closing.

History reader version `1.006` keeps the nearest older bar in a page whose anchor
is not the open of a bar, so the previous day's close is right even before
today's daily bar exists.

EA version `1.032` sends the prices and market state of the symbols a watchlist shows, last in a timer turn and never
while an order command runs or waits, and the account's name.

EA version `1.031` follows the live feed of up to eight open charts at once, and runs
waiting order commands before it reads market data on every timer turn. Its
`InpBridgeTimingLog` input, off by default, prints a timing line every 10 seconds
so one open chart can be compared with eight.

EA version `1.030` repeats the newest millisecond of a live tick frame in the next
one, so a tick MetaTrader 5 delivers late in that millisecond still reaches the app.

EA version `1.029` answers a symbol-info request once MetaTrader 5 has loaded the
symbol instead of ending the session with an error.

EA version `1.028` clears the ready-tick marks whenever the broker link changes,
both when it drops and when it returns, instead of on every timer turn while it
was down: the history reader can finish a read and mark its symbol while the link
is down, and a tick can arrive before the timer sees the restored link.

EA version `1.027` reads the live tick stream only once the history reader
(version `1.007`) has read that symbol's recent ticks, so a terminal restart no
longer freezes it — and every order command — while MT5 still loads the ticks:
the reader marks each symbol it has read recently with the temporary terminal
global variable `BetterChartsTicksReady.<symbol>`, and the EA drops the marks when
it starts and while the broker link is down. A copy that gives way or hands off
closes its chart when our experts opened it and it holds no indicator, extra
window or object; empty charts left by earlier versions carry no mark and must be
closed by hand. The mark of a chart our experts opened
(`BetterChartsOwnChart.<chart id>`) is deleted with that chart, or when the EA is
removed from it.

EA version `1.026` reports a changed MT5 trading permission (for example the Algo
Trading button) with a `trading_permission` message over the open connection, so
the app no longer loads the whole chart again. The app treats its order side like a
new session: the queue empties and nothing dispatches before a fresh complete
reconciliation. The EA still reconnects for it when the terminal lost its broker
connection since the hello, so that the new window refills the missed bars.

EA version `1.023` serves no history at all: the chart's window comes from the
[history reader](#history-reader) too, so the EA no longer loads the
`BetterChartsTickHistoryReader` indicator (removed, with its version probe and
the hello's `tick_reader_version`). Every `history_request` and
`tick_history_request` reaching the EA's socket is answered with the correlated
error `history is served by the history reader` and the session stays up. The
EA starts its live feed when the app sends `chart_feed_request` for the window
the reader delivered, and skips its current-bar read while MT5 reports that
series unsynchronized. `1.022` kept only the chart's initial window, read
through the indicator, and dropped `tick_price_counts`, `tick_footprint_counts`
and `other_symbol_series` from the hello with the pending older-page queue, the
tick page builder and its prefetch.

EA version `1.020` keeps one copy per terminal: once the app has accepted a copy
(it accepts only the version it installs), every copy the app has not accepted —
older or newer — removes itself within a second, and of two accepted copies the
one on the newest chart (highest chart id) stays, so two copies never take the
bridge session from each other.

EA version `1.018` moves itself from the chart a startup configuration opened
(the app's "Install and restart MT5") onto an ordinary chart of the same symbol
and period before it connects, because MT5 does not save that startup chart; the
template it uses (`BetterChartsBridgeHandoff.tpl`) is deleted by the app with its
other startup files. EA versions `1.017` to `1.022` read the chart's initial
window through the since removed `BetterChartsTickHistoryReader` indicator (bar
mode), so `CopyRates`/`iBarShift` never run on the EA's timer: a series MT5 is
still building can no longer stall the 20 ms timer turn, and heartbeats, quotes
and commands keep flowing. The EA polls the reader's result file on each turn,
relaunches an unready series every 250 ms and gives up with a correlated error at
the 10 s initial-history deadline. (`1.017` to `1.021` also read every
older-history page through the same indicator, with a 20 s deadline; `1.022`
removed that.) `1.012` advertised `other_symbol_series` and, when the app
negotiated it, served older-history pages of any symbol the terminal had (the
indicator series route), keeping a pending page of another symbol across
active-symbol changes; `1.022` removed the capability and the paging with it, and
the history reader negotiates `other_symbol_series` now. `1.011` ends the reconcile history window 60 s past the server clock (the later of `TimeTradeServer()` and `TimeCurrent()`), so a deal booked after the last quote is no longer left out of a snapshot that reports `complete=true`. It also answers a window history request for a symbol the terminal does not have with the correlated history error (envelope `id` = request id, message `symbol not available`) instead of an uncorrelated `INVALID_MESSAGE` that ended the session. The account snapshot carries `account_company` (`ACCOUNT_COMPANY`, trimmed, at most 128 characters, `null` when empty). Every heartbeat also carries `broker_utc_offset_minutes` (`TimeTradeServer() - TimeGMT()` rounded to 15 minutes, `null` outside ±14 h). `1.010` adds `account_equity` (`ACCOUNT_EQUITY`) to OrderCheck results; the margin projection uses it instead of the check result's own `equity`, which MT5 leaves at 0 when the check was not evaluated (for example retcode 10027). `1.008` reconnects (`trading permission changed`) when the MT5 trading permission (for example the Algo Trading button) differs from the value advertised in the hello, so the app learns the current `trading_enabled` without a restart; the new session still needs the handshake and complete reconciliation. `1.007` adds the margin projection inputs (`margin_at_fill`, `account_margin_used`, `account_free_margin` on OrderCheck results) and the account margin-call and stop-out levels. `1.006` reconnects cleanly when the MT5 account changes: the identity check now runs before any account-stamped frame (heartbeat, portfolio snapshot), not only before account snapshots. `1.005` speeds up exact tick price aggregation (integer price keys). `1.004` added partial close (negotiated `partial_close` capability) and
per-position `volume_min`/`volume_step`. It also includes account-currency TP/SL amounts in live portfolio
snapshots, calculated with read-only `OrderCalcProfit` at actual entry and volume,
and reported the installed tick reader version in the handshake (until `1.023`).
Recompile and reattach the EA after updating both the app and bridge.

The EA (`BetterChartsBridge`) and the history reader (`BetterChartsHistoryReader`)
are versioned independently; the app requires the exact versions listed in
`config/mq5-versions.json` and refuses an outdated one. Compile both from
`MQL5/Experts/Advisors`, then reattach them.

The legacy EA journal filename `TradeCanvasBridge.commands.log` is retained
for recovery compatibility. Preserve it when upgrading and replace the old EA
rather than running two bridges.

A `symbol_search_request` no longer scans the terminal's whole symbol list in one
timer turn: the EA parks the scan and advances it in slices of
`BRIDGE_TICK_WORK_SLICE_MS` (12 ms) per 20 ms turn, so heartbeats, quotes and
commands keep flowing, and the `symbol_search_result` goes out on the turn that
finishes the scan.

## Timing log

Set `InpBridgeTimingLog` to `true` in the EA's inputs (it is off by default) to
print one line every 10 seconds: the followed symbol and bar feed counts, timer
turn average and longest times, the longest time between two turn starts, and
order-command wait average and longest times from the start of the turn to the
command start, all in milliseconds. A turn that sends an order includes the
broker's answer time. To compare one open chart with eight, switch it on, run a
few minutes with one chart, then eight, on a demo account, and compare the lines.

## History reader

[BetterChartsHistoryReader.mq5](Experts/BetterChartsHistoryReader.mq5) is a
read-only expert (version `1.007`) that takes all history work off the EA's
timer: the chart's window, the older-history pages for any symbol, the indicator
series, the profile's bar pages and every tick page. MT5 runs one expert per
chart, so it needs a chart of its own: the in-app install copies it into
`MQL5/Experts/Advisors` beside the bridge EA and compiles it, and the bridge EA
opens that chart itself. Once the app has accepted the bridge EA, it checks every
second for a chart running the reader; with none, it saves its own chart as
`MQL5/Files/BetterChartsHistoryReaderStart.tpl`, points the `<expert>` block's
name and `.ex5` path at the reader (anything unexpected there fails closed),
opens an H1 chart of its symbol and applies the template, so the reader runs with
the same `InpBridge*` inputs, the token included. The template is deleted as
soon as the reader shows, on any failure, and when the bridge EA starts or stops.
A chart that shows no reader within 15 s is closed and the next try waits 60 s.
MT5 keeps that chart in the profile, so both experts come back after a restart,
and a closed reader chart is reopened. Of two readers, the one on the older chart
removes itself. Attaching the reader by hand still works. It connects to the bridge port on a socket of its own and, on its own
thread, reads ticks with `CopyTicks` and bars with `CopyRates`. It never trades:
it imports no trading module, calls no trading function and reads no account
balance. Without it running the chart shows no candles, the history requests
wait, and the chart's notice names the missing reader. Version `1.002` frees the
footprint level buffers with the rest of a page's buffers once the page is
answered or cancelled, and builds its price and footprint indexes per page, so
their hash tables are released with the page.

## Optional MT5 startup

Auto-start is disabled by default. Enable it in the desktop's **MT5 startup**
settings and supply the installation paths: a native executable on Windows,
or a Wine executable path, prefix and binary on macOS/Linux. An optional
configuration file is passed as `/config:`. Restart the app to apply changes.

Auto-start does not install or attach the EA. An active bridge, an already
running terminal or an unknown process state suppresses startup. Paths and
startup configuration are never inferred from the checkout.

## Environment overrides

Use a private `.env` based on [`.env.example`](../../.env.example), or process
environment variables. Precedence is process environment, then the first `.env`
found in the user-data folder, executable folder or working directory, then
saved settings. Only `MT5_` keys are loaded; files are not merged.

| Variable | Default / purpose |
| --- | --- |
| `MT5_BRIDGE_TOKEN` | Private token; required in release builds |
| `MT5_BRIDGE_ADDR` | `127.0.0.1:8765`; loopback only |
| `MT5_BRIDGE_TRADING_ENABLED` | `false`; app trading permission |
| `MT5_BRIDGE_MAX_FRAME_BYTES` | `8388608`; negotiated byte budget |
| `MT5_BACKEND_ENABLED` | `false`; MT5 auto-start |
| `MT5_TERMINAL_EXE` | Explicit executable path |
| `MT5_WINE_PREFIX` | Required for auto-start on macOS/Linux |
| `MT5_WINE_BINARY` | `wine` from `PATH` |
| `MT5_BACKEND_INI` | Optional startup configuration |

Boolean values accept `1/true/yes/on` and `0/false/no/off`. Wine settings are
ignored on Windows. Overrides are shown in app settings; change them at their
source and restart. Invalid configuration disables trading and auto-start.
Keep `.env`, saved settings, startup files, journals and logs private.

The EA advertises all 21 standard MT5 timeframes during the handshake. Recompile
and reattach the EA after updating to expose the full list in Better Charts.
Older EAs without the advertisement cannot connect; update both the EA and app. Monthly history comes
from MT5's `PERIOD_MN1`, with calendar month boundaries in the chart.
