# Project status

Current behavior and owner decisions. See [architecture](architecture/README.md)
and the [bridge contract](protocol/bridge-v1.md) for implementation details.

React state ownership follows the 2026-10-08 [domain-store decision](reviews/domain-store-migration.md): scoped Zustand stores own frequent bridge/ticket and provider data; contexts inject stable dependencies or retain rare state. Chart effects and state hooks live in separate `effects/` and `state/` folders. Order-ticket producers expose commands; lifecycle effects consume focused entry, order-check, preview, and chart interfaces instead of a full ticket-state object. The lifecycle coordinator passes non-quote props to ordered children; only quote-dependent children subscribe to live quotes. Chart tools, the Arrow and Crosshair pointers included, are plugins: one folder per tool under `features/tools/` implementing the `ChartToolPlugin`/`ChartTool` contract (`features/chart/engine/tools/toolContract.ts`), registered by one line in `features/tools/registry.ts`; the chart lifecycle passes that list to `ChartController` (`toolPlugins`), so the engine imports no concrete tool; the rail and icon iterate the registry, plugins sharing a `railGroup` (the pointers) render as one flyout button, and `DEFAULT_CHART_TOOL_ID` (arrow) is active when nothing else is. The engine owns only the pointer's time/price axis labels (`pointerReadoutPrimitive.ts`, shown for every tool); the Crosshair lines are drawn by `CrosshairTool` through the generic `pointerHover`/`pointerLeave` hooks and the layered `draw(ctx, viewport, layer)` hook (`aboveTradingOverlays*` layers); every plugin is built from its `toolClass`. Tools see the bridge only through the read-only `MarketDataPort` (`features/bridge/marketDataPort.ts`), never `invoke` or execution commands. Chart indicators are plugins the same way: one folder per indicator under `features/indicators/` implementing `ChartIndicatorPlugin` (`features/indicators/chartIndicatorPlugin.ts`, built on the engine's `ChartIndicatorDefinition`/`ChartIndicator` in `features/chart/engine/indicators/indicatorContract.ts`), registered in `features/indicators/registry.ts` and handed to `ChartController` as `indicatorDefinitions`. An indicator turns bars into an `IndicatorFrame` (plots, levels, fills, per-bar values and colours, an optional precision) and never touches the chart; the engine's display layer (`features/chart/engine/indicators/`) draws any frame and never computes, so another producer can attach later. Bar-by-bar indicators extend `BarByBarIndicator`, which owns the load/update and forming-bar contract.

## Available

- App appearance theme selector (`Dark`, `Light`, `System`) in App Settings →
  Appearance, persisted in `localStorage` under `better-charts.theme`: applies
  live across CSS palette tokens, chart defaults, and canvas overlays while
  preserving explicit chart-specific colour overrides (`System` tracks
  `prefers-color-scheme`). New drawings start in the active theme's colours, and
  a drawing already placed keeps the colours it was placed with.
- Chart market-status dot holiday guard (display only): when a symbol's weekly
  `SymbolInfoSessionTrade` schedule reports `isOpen: true` and the broker leaves
  `SYMBOL_TRADE_MODE` enabled, the dot shows closed (`Market closed (no recent
  quotes)`) once the symbol's latest quote timestamp (`quote.timeMs`) is at
  least 30 minutes behind `marketSession.serverTimeMs` (and returns to open as
  soon as a fresh quote arrives). Known gap: MT5 exposes no holiday-calendar API,
  so a thinly traded symbol that receives no quotes for 30 minutes during an
  open session will also display `Market closed (no recent quotes)` until its
  next quote; the order submission gate is unchanged and reads `market_session`
  alone. A quote that arrives while a restored tick-built chart still shows its
  saved bars is kept and applied once its own bars are drawn.
- Closing a single chart from a multi-chart layout: when a tab shows two or more
  panes, each pane renders a top-right `×` close button and the chart context
  menu offers `Close chart`. Closing one chart moves it into a closed archive
  group (`close_chart` command, keeping its saved drawings and setting overrides
  available to `take_over_closed_chart_work`), keeps the surviving charts live
  without reloading, and adjusts the layout automatically to the remaining pane
  count (down to `single`). A lone chart cannot be closed.
- Live candles, Bid/Ask, symbol search/metadata, configurable timeframes and
  older-history paging; Fixed Range Volume Profile with BID/ASK and POC/VAH/VAL. The profile is
  tick-exact when the range is affordable; otherwise (estimated from bars, or
  when a tick load hits the page/price limit) it is an APPROXIMATE bar profile
  (UP/DOWN volume in the ask/bid series, bar timeframe shown in the range band);
  fetched bars are cached in memory so refreshing an open range only fetches the
  newest (and, if extended, older) bars. An open bar profile is live too: after a quote
  the host reads its newest bars again, under the reserved indicator series key
  `profile-bars-live`, and republishes it. When the broker's history for the bar
  timeframe ends inside the range, coarser timeframes (up to D1) are tried for
  the whole range; if none reaches the range start, the furthest-reaching one is
  used and the band label turns amber (`M2 · from 20 Mar`, `coveredFromMs`) so a
  partial profile is never shown as complete. Each profile logs its tick/bar
  choice, retries and reason to the `pnpm dev` terminal. The `request_tick_profile`
  command takes `rowsLayout` (`{ kind: 'rows', count }` with 1-128 rows, or
  `{ kind: 'ticksPerRow', ticks }` with 1-100000 ticks per row) and `valueAreaPercent`
  (an integer 1-100); the chart sends what the drawing's Inputs set (1 tick per row and 70%
  by default). A range needing more than 1000 rows is coarsened to the smallest
  whole-tick row height that fits, and `actualRows` reports the rows used.
  The drawing's settings dialog has Inputs (Rows Layout with Row Size or Ticks Per Row,
  Volume Up/Down, Total or Delta, Value Area Volume %, Extend Right) and Style (Up and Down
  Volume colours, POC/VAH/VAL lines, Width % of range, Placement Left or Right). Defaults
  paint the original look: down bars left and up bars right of the range start, solid POC,
  dashed VAH/VAL, lines to the pane's right edge. Rows layout and value area re-request the
  profile; everything else only repaints.
  The dialog hangs from a fixed offset below the window's top edge, shows one setting per row
  (label left, control right), and uses an app-styled drop-down instead of the native select.
  A style's colour (and a line's thickness and line style) is edited in one colour picker
  popover; colours are stored as `#rrggbb`, or `#rrggbbaa` when not fully opaque.
- The last chart window survives an app restart and is never lost to a slow MetaTrader 5: on connect the app reopens the symbol and timeframe saved for the same login and broker server when that timeframe is served and the broker's symbol list answers yes; another account keeps its own saved window or the session default. When the terminal does not offer the saved timeframe, the app opens no other symbol: the chart stays empty, in every new session too, with a notice naming the saved chart, until the user picks a symbol; the saved window stays stored until then. A saved window that is not on screen is asked for again in every new session of that account, unless a protocol error ended the session that was asking for it. A refused handshake (an outdated MT5 component, a wrong token) or a busy bridge port never counts as such an error, and a pick whose chart never arrived before the session ended gives way to the saved window. The app listens for bridge events before it reads the bridge's first state, because the EA sends an unchanged account only once. Within a session, `history-unavailable` for the saved window (a tick-built interval included) asks for it again at most once per `initialHistorySyncTimeoutMs` (10 s) counted from the previous ask, until its window arrives, the user picks, or the session ends; a symbol-list lookup answering false (not listed, failed or unanswered within 8 s) never proves the symbol gone and is repeated on the same pace. While those retries run the user can open the symbol search and pick another symbol or interval at once: the pick wins, is saved and stops them. Only a picked symbol that is on screen replaces a saved window, within the session it was picked in: a default, a fallback, a failed pick or a failed restore leaves the saved one stored, while an account with no saved window stores the window it shows as before. A tick-built interval that was live is still carried across a reconnect of the same terminal and account.
- Tick intervals: the interval selector offers `1T`, `10T`, `100T` and `1000T`
  before the MT5 timeframes (a "Ticks" section, listed first in the menu as
  TradingView lists them), and a tick interval can be starred and is restored like
  any other interval. The codes are frontend-only and never reach the EA. The
  chart's bars for one are built by the host from the chart symbol's raw ticks
  (`show_chart_tick_bars`, see `docs/protocol/bridge-v1.md`, "Chart tick bars"):
  it reads them backwards from the newest instant the bridge reported, under the
  reserved indicator ticks key `chart-tick-bars`, sizing every window from the
  tick rate the page before showed (a 1000-tick chart fills its pane in about four
  pages), until 500 bars are built or the 1,000,000-tick budget is spent, and
  publishes only the bars on `chart-tick-bars`, which the chart draws exactly as an
  accepted MT5 window. No raw tick of the read reaches the frontend.
  An N-tick bar never spans a trading break (owner decision 2026-12-17): the host
  closes the forming bar wherever the symbol's quote hours open a session after
  the tick before it and no later than the next one, so a bar holds one session's
  ticks. Sessions that run into each other overnight or across the weekend are
  one session, so a symbol quoting around the clock has no break, while a session
  the broker skips (a holiday) is a break. A history read builds each run of ticks
  between breaks from its newest tick, so a run's first bar is the short one; the
  live fold closes the bar the next tick's session leaves behind, so the last bar
  before the break is short there, and a reload can place those bars differently
  than the live series did. Known limits: without the symbol's quote hours (an EA
  older than 1.025, or a symbol MT5 lists no hours for) N-tick bars are not split
  at all, and MT5 lists weekly hours only, so a holiday registers as a break only
  because no tick arrives until a later session opens.
  Once the opening has drawn, the host keeps the bars following the feed itself:
  each accepted quote of the chart symbol asks the read for MT5's ticks after the
  ones it took (pages on the reserved indicator ticks key `chart-tick-bars-live`,
  one in flight at a time), up to the later of the broker clock and the quote's own
  time plus a millisecond — the read end the chart footprint's forming bar uses.
  Those ticks extend the chart's newest bar as the whole series would have grouped
  them (N ticks fill the bar then open new ones; seconds by block; range by its
  path-dependent fold), and the bars they changed publish as a new `live` phase of
  `chart-tick-bars`, the newest bar as extended first: the chart keeps its bars
  before the first of them and replaces the rest. The frontend no longer folds
  quotes into tick bars, so a quote with no tick behind it changes no bar, and a
  forming bar of a tick interval holds MT5's ticks, not the quotes that reached the
  app. Those live reads (and the chart footprint's and open profile's live reads)
  share MT5's one tick history slot with the history walks: a waiting live read goes
  before a queued walk page, but never twice in a row while one waits, so the
  forming bar is not held behind the walk's queue and scrolling back is never
  starved. A tick bar has no fixed length, so the bar countdown shows the ticks the
  newest N-tick bar still needs instead of a time, the legend's previous-day close is
  off on tick intervals, and windows, live bars and pages of
  MT5 timeframes never replace the tick bars while one is shown. A live page cut
  inside its first millisecond cannot be read across without a hole — more ticks
  share that millisecond than one page holds — so the tail stalls there instead:
  the host logs a warning and the bars stop following the feed until the interval
  is shown again, a genuine gap in the ticks after it. Switching back to
  an MT5 timeframe requests its history as before, and a symbol switch while a tick
  interval is shown reads the new symbol's ticks: the window that moves the bridge to
  the new symbol is requested on the last MT5 timeframe and its candles are dropped.
  A session that starts over (a disconnect, or another account) returns to the
  bridge's own window.
- The chart's live ticks need not be asked of MT5 one window at a time: an EA 1.021
  that negotiates `tick_stream` pushes the chart symbol's ticks as it reads them, one
  `tick_stream` frame before each changed quote. The host keeps the ticks its live
  readers may still ask for (the tick chart's tail, the chart footprint's forming bar
  and the open profile) and answers a live read whose whole window the stream covers
  itself, under the request id `host-tick-stream`, without sending it to MT5; a
  window the stream does not cover is read from the history reader. Known limits: frames
  arrive only on a changed quote, so a quiet feed streams nothing; MT5 can deliver more ticks of a
  millisecond after it was read, so each frame repeats the newest millisecond of the frame before it
  (EA 1.030) and the tick chart's tail reads that millisecond again and skips the ticks it already
  counted: a live tick, seconds or range bar holds the same ticks as after a restart; a millisecond
  holding more ticks than one frame may restarts the stream, and that window is then
  read from the history reader; and the stream needs EA 1.021, so older EAs keep the request path
  unchanged. After a restart MT5 itself can take over a minute to serve the first ticks,
  so a tick-built interval waits that long. The EA reads the live stream with
  `CopyTicks` only while the terminal is connected, the symbol is synchronized and
  the history reader has read the symbol's recent ticks (EA 1.027; the reader marks
  that in the temporary terminal global variable `BetterChartsTicksReady.<symbol>`,
  and since EA 1.028 the EA drops the marks on start and whenever the broker link
  drops or returns; 1.027 cleared them on every timer turn while it was down),
  restarting at a later quote otherwise: the one deliberate exception to the rule
  that the EA reads no ticks itself, since every tick read is the history reader's.
- History needs the running history reader: the read-only
  `BetterChartsHistoryReader` (an expert advisor, version 1.009, on a chart of its
  own because MT5 runs one expert per chart) opens its own connection to the bridge
  port and is the only program that serves history — the chart's window,
  older-history pages for any symbol, indicator series, every tick read (those
  following the live feed included) and the profile bar and tick pages — reading
  with `CopyTicks` and `CopyRates` on its own thread. Since EA 1.023 the EA serves no history at
  all: any `history_request` or `tick_history_request` that reaches the EA's socket
  is answered with the correlated error `history is served by the history reader`,
  so that request fails and the session stays up. Once the host accepts the
  window's snapshot it sends the EA `chart_feed_request {symbol, timeframe}`, and
  only then does the EA stream quotes, `bar_update` and `tick_stream` for it; its
  one bar read, the current bar, is skipped while the series is not synchronized.
  The host can also send the feeds of up to eight open charts in one
  `chart_feeds_request`, which EA 1.031 offers with the `chart_feeds` capability: it
  polls the active symbol first and gives the others at most 12 ms of a timer turn,
  after the waiting order commands have run.
  Frames of the previous feed can still arrive after a new `chart_feed_request`:
  the host drops those of another symbol, and a `bar_update` of another
  timeframe, without ending the session, while a malformed `bar_update` still
  fails closed.
  The `BetterChartsTickHistoryReader` indicator, its version probe and the
  handshake's `tick_reader_version` are gone; an older EA's field is ignored. There
  is no EA fallback (owner decision 2026-12-15): without a bound reader the history
  requests, the chart's window included, wait in their slots (latest per key wins)
  and go out once a reader binds, so the chart shows no candles until then, and a
  reader that drops hands its awaited requests back to the next one. The three
  history capabilities (`tick_price_counts`, `tick_footprint_counts`,
  `other_symbol_series`) are negotiated on the history connection. The reader
  never trades: it imports no trading module, calls no trading function and reads
  no account balance. The in-app install copies and compiles it beside the bridge
  EA, and the mock (`scripts/mock_mt5_bridge.py`) plays both programs on two
  connections. The bridge EA starts the reader itself (MT5 offers no documented way
  to start a Service and a `[StartUp]` ini starts one expert, owner decision
  2026-12-16): once the app has accepted it, every second it looks for a chart
  running `BetterChartsHistoryReader`; with none, it saves its own chart as
  `MQL5/Files/BetterChartsHistoryReaderStart.tpl`, points the template's
  `<expert>` name and `.ex5` path at the reader (any other layout fails closed),
  opens an H1 chart of its symbol and applies the template, so the reader gets the
  same inputs, token included. MT5 saves that chart in the profile, so both come
  back after a restart; a closed reader chart is reopened. The template carries the
  token, so it is deleted once the reader shows, on any failure and on the EA's
  init and deinit; a chart that shows no reader within 15 s is closed and the next
  try waits 60 s. A chart opened for the reader that still runs no reader when the
  bridge EA stops is closed with it (EA 1.024): the template is gone then, so the
  chart would stay empty in the profile. Of two readers the one on the older chart
  removes itself, closing its chart when our experts opened it and it holds no
  indicator, extra window or object; an empty chart left by an earlier version
  carries no mark and must be closed by hand. While a live session has no reader
  bound, the chart's wait notice says so instead of counting down. A reader that connects before the
  EA is held for up to 2.5 s and attaches once the EA's session is live. Known limit: an EA that comes
  later finds the reader refused and waiting out its own reconnect delay of up to 10 s, because the
  reader gives up an unanswered handshake after 3 s; history starts only after that delay. The template rewrite relies on MT5 saving a template
  to `\Files\` and on the `<expert>` block's `name=`/`path=` lines. EA 1.022 to
  1.025 and the reader 1.002 compile in MetaEditor and work on the owner's terminal
  (confirmed 2026-12-18). EA 1.027 and the reader 1.004 compile
  through the in-app install and work on the owner's terminal (2026-12-21); a first
  start after a long pause, when MT5 has many ticks to fetch, is not measured yet.
  The reader 1.006, which no longer skips a bar when no bar opens at a page's
  anchor, has not been compiled in MetaEditor or run on a real terminal yet, and
  neither has 1.005. The reader 1.007, which no longer asks other charts for their
  program (a call that can block for good while a chart closes: the likely cause of
  a reader that stopped answering right after an MT5 start), has not been compiled in
  MetaEditor or run on a real terminal yet either, and neither has 1.008, which reports in
  each raw tick page whether MT5 read it without an error, nor 1.009, whose page reads can answer at once when MT5 still
  builds the series. EA 1.029, which waits for a symbol MT5 has not loaded
  instead of ending the session, has not been compiled in MetaEditor or run on a
  real terminal yet; nor has EA 1.030, which repeats the newest millisecond of
  each live tick frame. The mock's four modes (`smoke`, `reconcile`, `search`,
  `ordercheck`) passed against the running desktop app on Linux the same day.
  Indicator candle reads are kept per open chart: another chart's symbol change
  or a switch of the active chart does not drop them. Indicator tick reads are
  kept per open chart too, so two charts may queue the same key and a switch of
  the active chart keeps both charts' reads. Tick bars reads are per open chart as
  well: a background chart draws the interval it asked for, its `chart-tick-bars`
  events name it, and only its own symbol change or a new session drops its read.
  The chart footprint is per open chart too: each chart keeps its own settings,
  tick feed and events, a background chart reads and publishes the footprint of
  its own window, and only its own symbol change or a new session drops the feed.
  Its forming bar is re-read only while the chart is the active one. The volume
  profile is per open chart as well: its load, caches and live windows survive a
  switch, end with the chart's own symbol change or a new session, and follow the
  feed only while the chart is active; closing a chart cancels its load. The
  profile events and `bar-update` name their chart in `chartId`. The wire still carries one tick history request at a time, across
  every open chart and the tick profile: the turn order sends the active chart
  first unless it took the last turn, and the background charts after the one
  served last, so the active chart takes every second turn while another chart
  waits and no chart starves. Both tick events (`indicator-ticks` and
  `indicator-ticks-unavailable`) carry the `chartId` of the chart they belong
  to.
- A tick interval reads time to the second: the time axis shows `HH:MM:SS` (the
  library is asked to show seconds only while a tick interval is drawn, and in
  broker time the axis writes its marks as the broker's own wall clock rather than
  in the zone the library would read them in), and the crosshair's time label reads
  the second the bar opened in, while every MT5 timeframe keeps the minute labels it
  always had.
- Scrolling left past the oldest tick bar asks the host for older bars
  (`request_older_chart_tick_bars`): it reads the ticks before the oldest one it
  holds, joins them to the bar it left short so no bar but the newest is short of
  the ticks its interval groups, and publishes those bars, which the chart
  prepends through its own older-history seam (`appendOlderHistory`), re-anchoring
  the pane as an MT5 page does. The read stops at the 1,000,000-tick budget, and
  asks for nothing more: the last draw says no more history follows, so the chart's
  paging latches the end of history and a scroll cannot start a request loop. There is no history-limit
  notice in the chart to reuse, so nothing is said on screen.
- Range intervals draw bars of N ticks of price: a bar's high and low stay within N
  of the symbol's own tick sizes (a price exactly N ticks away still belongs to it).
  A price further away closes the bar on the bound N ticks from its far edge and
  opens the next bar on the bound the price reached. The interval menu lists `10R`, `50R`, `100R` and `500R` in a "Range"
  section after "Ticks", and the menu's input takes any other count up to 10,000
  (`R7`, `R1000`). The price a bar is fed is the tick's bid, else its last. The bars
  are built by the host from the chart symbol's raw ticks, as an N-tick bar is, and
  when one tick jumps over several ranges, the ranges it skipped get no bar: the
  next bar opens on the bound the tick reached, leaving a price gap, because nothing
  traded there (owner decision 2026-12-17: no filler bars). A range bar has no span
  of time of its own, so it draws no bar countdown, and a scroll past the oldest bar
  names the older bars the chart misses (`olderBars`, the read's pane of bars when
  absent) and collects them: the chart asks for the bars it misses in chunks of at
  least 50 bars or a quarter of the bars drawn, each answered by one rebuilt series
  from the older ticks, or by what the host holds when the walk ends.
- Seconds intervals (`S5`, `S15`, `S30`, `S90` through `S86400`) draw bars built
  from the same raw ticks on a fixed grid: a bar covers a block of N seconds
  counted from the start of the tick's broker day (00:00 of its server-time day),
  so the grid never shifts when older history loads and a day's last block may be
  shorter than N. A bar's time is its block's start; a live quote extends the block
  it falls in and the quote of the next block opens a new bar; a read holds back
  the ticks of its oldest block, which the older page completes, as it does the
  ticks short of an N-tick bar. The interval menu lists a seconds interval
  once it has been typed into the menu's input.
- Aggregated time intervals (`M7`, `M90`, `H5`, `D5`, `W2`, `MN4` and every other
  count the interval model allows) draw bars grouped from their native base
  timeframe's own candles: `M7` asks the bridge for `M1` and folds those candles
  into blocks on a fixed grid (counted from the midnight of the candle's day for
  minutes and hours, from the calendar for days, weeks and months), so the grid
  never shifts when history reloads. An aggregated code never reaches the bridge or
  the EA. The read asks for a base bar for every block a pane shows, holds back the
  block its window began inside until an older page completes it, and rebuilds the
  forming block from its base candles, so a live base candle of the same time
  replaces its own instead of counting twice.
- The timeframe menu has one input that takes any interval the model allows
  (`37T`, `10R`, `5s`, `7` or `7m`, `5h`, `5D`, `2W`, `4M`): Enter draws it and
  remembers it in the menu under its own section (Ticks, Range, Seconds, Minutes, Hours,
  Days & above), where it can be starred or removed. Text that names no interval,
  a count past its unit's cap, or an interval whose bars MT5 does not offer on
  this account (a native timeframe the handshake does not advertise, or an
  aggregated one whose base timeframe it does not) is refused inline. The
  countdown, future time points and drawing anchors step on the drawn bars of
  every such interval, including a short last intraday bar before midnight.
- Market, Limit, Stop and Stop Limit orders; optional SL/TP, time-in-force,
  risk preview and MT5 `OrderCheck`; chart/portfolio close, cancel and modify.
- Chart SL/TP clear chips remove the selected live level from positions or
  pending orders through the guarded modify pipeline.
- Automatic sizing respects SL risk, broker lot limits and margin budget:
  `min(equity × Equity use % / 100, free margin)`. Equity use defaults to 100%
  and accepts greater than 0 through 100%; Risk % uses allocated equity,
  money risk stays fixed, and manual Units keeps explicit volume. Risk % input
  stays in 0–100; zero/empty drafts cannot produce a risk preview.
  MT5 quotes incorporate price, contract and leverage; `OrderCheck` checks affordability.
- Authenticated local TCP, account/session binding, reconciliation, append-only
  journals, one command in flight, saved settings and opt-in MT5 startup.
- A demo (or contest) account scrolls three sentences in a thin strip along the top
  bar's bottom edge, in orange: "Demo account. No real money is involved.",
  "Orders here use your broker's demo funds." and "Switch to a real account in MT5
  to trade live.", spaced with no separator glyph. The strip is an absolute overlay
  that takes no layout space, so a real or disconnected account shows no strip and
  neither kind moves the bar or the chart; reduced motion shows the first sentence
  once, static and centred.
- Setup guide: three steps. "Find MetaTrader 5" lists the installations and data
  folders detection found (Windows, macOS's official app with its bundled Wine,
  Linux prefixes `~/.mt5` and `~/.wine`) and offers "Choose folder…", a native
  file picker for `terminal64.exe` that starts in the most likely MT5 folder and
  turns the picked file into an installation listed, installed into and
  restartable at once, without restarting Better Charts; its terminal path, Wine
  prefix and Wine binary are saved for the next launch. When detection found
  nothing, the step says so and points at "Choose folder…" or the manual steps.
  "Install" copies `BetterChartsBridge.mq5` and `BetterChartsHistoryReader.mq5`
  into `Experts/Advisors`, leaves older copies elsewhere below `MQL5` untouched,
  and compiles both with MetaEditor, reporting per file, the bridge EA first; the
  UTF-16LE log decides, and one file's errors do not stop the other's compile. "Connect" waits for the EA with a short checklist, names what to do after
  20 s without one, and points a token mismatch or an outdated component back at
  the install. The manual steps stay folded away under "Install manually instead",
  with the file download buttons and a "Copy token" button.
- The install offers "Install and restart MT5" and "Install only". A press
  installs and compiles both files; the restart button then closes MT5 and
  reopens it with the EA attached (the `Experts/Advisors` copy the install wrote,
  never an older copy left elsewhere), but only once every file compiled with 0
  errors and 0 warnings, so a run that needs fixing stops at its per-file rows. A
  clean run of either button moves the guide on to "Connect". A run goes on when the
  guide closes: a guide reopened during a run returns to the step the user left it on and
  shows the run with both buttons disabled, a guide reopened after a failure opens at
  "Install" with the error on screen, and with neither it opens at its first step, "Find
  MetaTrader 5". The restart writes a
  temporary UTF-16LE
  `config/BetterChartsStartup.ini` below the install folder under Wine and below the
  MT5 data folder on native Windows (passed as an absolute `/config:` path; no
  symbol, so MT5 opens its own default chart) and a preset with the bridge token,
  host and port (`<MQL5>/Presets/BetterChartsStartup.set`), relaunches
  `terminal64.exe` (`/portable` for the portable layout) and deletes these files once
  the bridge connects, after 120 s, or at the next app start. It never enables Algo
  Trading, and is refused while an order is queued or in flight, without a token, or
  before the EA is installed. A chart the startup configuration opens is never saved
  (MT5 help, Platform Start), so the EA, seeing it was started from that
  configuration, saves its chart as
  `MQL5/Profiles/Templates/BetterChartsBridgeHandoff.tpl`, opens an ordinary chart of
  the same symbol and period, applies the template there and removes itself from the
  startup chart; the new chart is kept across restarts, and the app deletes the
  template with the other startup files. A copy that hands off or gives way closes
  its own chart when our experts opened it and it holds no indicator, extra window
  or object; empty charts left by earlier versions carry no mark and must be
  closed by hand. The EA keeps one copy per terminal:
  once the app has accepted a copy (it accepts only the version it installs),
  every copy the app has not accepted — older or newer — removes itself within a
  second, and of two accepted copies the one on the newest chart (highest chart
  id) stays, so two copies never take the bridge session from each other. Copies
  check on the first timer turn and every second. MT5 runs in its own process
  group, so stopping the app with Ctrl+C in a terminal does not reach it.
- While no chart can be drawn — the bridge is unreachable or still without candles —
  a full-window blurred setup screen replaces the workspace until the setup is
  completed on this device: it names the missing MetaTrader 5 connection, keeps the
  notifications and the dialogs above it, and its "Open setup guide" button opens the
  guide at "Find MetaTrader 5". When the bridge connects while the guide is open, the
  guide closes (App settings too, when it sits beneath) and a full-window blurred
  "setup complete" screen takes over: a check mark and a "Happy trading" button enter
  with a short animation, and the button drops the screen and shows the chart. "Happy
  trading" also records the finished setup in localStorage
  (`better-charts.setup-completed`), so the setup screen never returns on later
  launches, connected or not. A compact header status then shows only while the bridge
  is away, after it has been away for 3 s: "MT5 not connected", "MT5 error", "Token
  mismatch" or "EA outdated", and pressing it opens the guide at "Install" for the two
  refusals and at "Connect" otherwise. A guide opened on an already connected bridge
  stays open. The chart's connection dot appears only once a chart is rendered, and the
  install section names the data folder in words ("Installs into MetaTrader 5." or
  a portable/user folder choice) instead of showing its path.
- A drawn chart whose bridge drops stays unchanged for 3 s, so a blip is invisible. From
  3 s the app's loader covers the chart ("Reconnecting to MetaTrader 5…"), and from 12 s
  (past the EA's longest 10 s retry gap) the loader gives way to the not-connected
  notice. The notice asks `get_mt5_backend_status` (`terminalProcess`: `running`,
  `not_running` or `unknown`; the command inspects off the main thread) once when it
  shows and every 5 s while it stays, and words itself after the answer: "MetaTrader 5 is
  not running.", "MetaTrader 5 is running, but the EA is not connected.", or, while
  unanswered, failed or `unknown`, "MetaTrader 5 is not connected."; no check is made
  before the notice shows. Connecting again removes both at once; a refusal or the setup
  flow on screen shows neither.
- On first launch no dialog opens by itself: the setup screen stands in for the
  chart (until the setup is completed) and its "Open setup guide" button leads on.
  That launch generates a random
  bridge token and saves it, so an EA already attached in MT5 cannot know it until
  the guide's install hands it over. The bridge, the environment exported at
  startup and the EA preset then share a token nobody had to invent.
- The app remembers the EA and history reader versions the bridge last accepted. While
  they are not the versions this app requires — after an app update that ships new MT5
  files, or once the bridge has reported an outdated one — a launch keeps the loading
  screen over the saved chart until the bridge answers, so the chart never shows for a
  moment before the locked guide. The wait ends after 15 s without an answer and does
  not return in that session; a device whose versions were accepted shows its saved
  chart at once.
- An outdated EA or history reader sets `componentOutdated` on the bridge status
  (a live session stays `connected`): MetaTrader 5 has to be updated before the app
  can be used, so the setup guide locks the window. It stands over the full-window
  screen that says "MetaTrader 5 needs an update" and "Install the new files to
  continue.", which waits for the update ahead of every other wait and covers the
  whole window — chart, header, order entry and position controls alike. While the
  lock holds, the workspace stands behind the guide only as a blurred backdrop and
  nothing of it answers: App settings closes at once, and the titlebar
  keeps only its drag strip and the window buttons. The guide names the bridge's own
  refusal at the top of its body, has no close button, and nothing dismisses it:
  Escape is swallowed and a backdrop press does nothing. Every time the bridge
  reports that refusal the guide comes back whole, also after an MT5 restart that
  dropped it, and only a connected session that carries no refusal clears the reason
  and finishes the setup. While an outdated history reader's refusal is reported,
  the chart shows no "History request timed out." toast and no missing-reader notice;
  a history reader binding clears the refusal. The 12 s deadline behind that toast
  runs only while a history reader is connected, counted from the moment it
  connects, because the host holds the request until then. A saved chart that passes
  the deadline is asked for again, so the chart's wait notice names its symbol
  instead of a toast. A token mismatch sets `tokenMismatch` instead: the setup
  screen says the token differs and points at the guide's install, and no error
  notice is shown for it. Detected installation paths fill the App settings fields
  the user left unset (terminal path, Wine prefix, and the Wine binary while it is
  still `wine`); user values and `MT5_*` overrides are never
  replaced, and auto-start stays off unless the user enables it.
- Money amounts use the MT5 account currency and precision, formatted as
  `100.00 USD`, `100.00 EUR` or `100.00 PLN`. Chart estimates use broker tick
  values converted to account currency; unavailable or mismatched values are omitted.

- Partial close from the portfolio card (Close ▾) and the chart chip (✕ ▾):
  25/50/75% presets and a custom volume popover, validated against the
  symbol's min volume and volume step. Offered only when the EA negotiates the
  `partial_close` capability (EA 1.004).

Not implemented: break even.

## Interface decisions

- Chart-first workspace: the right-hand strip opens two drawers that stay open
  together, each in its own place and at its own width — the trade panel keeps the
  strip, the companion place left of it holds the watchlist or the object tree, one at a
  time. From 1216 px up the
  chart shrinks for both; at 901-1215 px the companion overlays the chart and only the
  trade panel reserves its width; at 900 px and under both overlay the chart, the
  companion on top. No separate execution-status panel or Commands list. Errors use
  dismissible bottom-right notifications with bright text, red borders and an error
  icon; messages start with a capital letter. Failed OrderCheck shows one broker
  rejection notice, without a separate last-error-code notice. Negative free margin preserves charts.
- A component that throws while rendering never leaves the window blank: the whole window is replaced by
  one screen with a Reload button, and nothing reloads on its own. The screen leaves out the error's own
  text, which goes to the console. Errors of event handlers and promises, and a failure before the app's
  first render, do not reach this screen. Its top right corner keeps the App settings button, so the MT5
  files can be reinstalled from there, and on Windows and Linux the window buttons. A clean
  install from there reloads the window, because the screen has no bridge session of its own to wait for the EA.
- Arrow/Crosshair share a toolbar group; Escape closes the menu without deselecting the tool.
  A group's head button opens the menu when the group holds pointers; a group whose tools place
  drawings picks the tool its head shows and opens the menu from the arrow tab beside it. The menu
  lists a group's tools in registry order, split into the runs of the `section` each tool declares
  (a heading and a divider between the runs), and a tool that declares a `shortcut` shows its
  Alt/Option binding at the row's right edge. Every tool that places drawings carries a star in the
  menu; the starred ones float in one draggable bar over the chart grid, which can be dragged
  across every open chart; its place is kept across runs as a share of the free room
  (`better-charts.favorite-toolbar-pos`), so it follows a window resize and stays in sight, and a
  starred tool activates on its declared `alt+key`.
  On macOS every key the page handles asks the app to show the pointer again once the page's handlers
  have returned, repeats included, because consuming a key hides the pointer there: the Option tool
  bindings, invert, logarithmic and reset view, Escape, Enter, Tab, arrows and undo, in a text field or
  not, and a Cmd+K that opens the symbol search with the Escape that closes it. Only a key that edits the
  text of a field leaves the pointer hidden, and the rule reads the keydown itself, whose own target
  names the field, because a focused field can lose its focus while the search closes: the key is
  Backspace, Delete or one character typed with neither Ctrl nor Cmd (Option with a letter types a
  character on macOS, so it counts as typing). A bare modifier asks nothing.
  Volume Profile is separate; boundaries drag, Delete/Backspace clears it,
  timeframe changes preserve selection and symbol changes clear it. The two
  clicks may come in either order (earlier time = start); the end may be dropped
  in the empty area right of the newest bar and stays on that future slot
  (`endMs` = slot open + one bar). The start is always a real bar, and a dragged
  handle never crosses the other. While the newest bar opens before `endMs` the
  profile refreshes with ticks (at most every 2 s, old histogram kept until the
  new one arrives); when a bar opens at or after `endMs` it refreshes once more
  and the range is fixed. A range ended on an older bar never refreshes.
  An open range is kept live from MT5's ticks: after each accepted quote the host
  reads only the ticks after the profile's edge (at most once per 250 ms, one read
  at a time, never past the range end) under the reserved key `profile-live`, and
  publishes `tick-profile-live`; the frontend paints it at once, moving the
  painted end to the newest instant folded while the committed range's end stays
  on its slot. The 2 s reload is the fallback: a live result within the last 4 s
  skips it. Live results keep painting while a reload of the same window waits or
  loads, and a reload that ends before the painted live result does not take the
  profile back. Every open profile is live at once: each drawing names its own
  window with a `liveKey`, one shared read feeds all of them, and a drawing that
  is hidden, deleted or disposed releases only its own window. Because every live
  result recomputes whole histograms under the session gate, the next read waits
  at least four times as long as the last calculation took, so large profiles
  update less often instead of not at all. A bar-sourced (approximate) profile is
  live too, from its newest bars, under the reserved key `profile-bars-live`.
  Known gap: a live page that cannot be folded (another symbol's page, a page that
  does not advance the edge, or a failed read) ends the live windows waiting on it
  until their next full load re-seeds them.
  A press selects the profile on a handle, between the handles, on the painted
  histogram bars (including the part outside the range, e.g. the down bars left of
  the start line) and on the painted value labels column; with no profile painted
  (previewing, no bins) only the handles and the band select it.
- Auto scale is on when a chart opens and fits the visible bars; dragging the
  price axis, a zoom frame or dragging the chart mostly up or down turns it off,
  then the scale holds and each load fits it once. Load includes the older pages
  that fill a pane an opening drew only partly (a short tick or range opening):
  while auto scale is off, each refits the scale to the bars on screen until the
  pane holds no gap or the user presses or wheels on the chart; older pages
  after that, including range rebuilds, keep the scale where it is. Sideways
  drags leave auto scale on; `A`, a double-click on the axis and Reset chart
  view turn it on. Axis hover exposes `A`/`L`.
  Every pane has its own `A`/`L` at the foot of its own axis, and the price
  pane's row sits above the indicator panes: the price pane's `L` is the saved
  scale type, while an indicator pane's choices are not saved and last until
  the chart is reloaded. The first history request covers only the visible pane
  (`initialHistoryBars` in `config/bridge.json`; the UI measures the pane), then
  one older page is prefetched when idle. The chart then keeps the attached
  indicators' warm-up (each indicator's `warmupBars`, e.g. 3 × length for an EMA)
  before the first visible bar: while fewer bars lie there, it reads older pages
  (broker pages on an MT5 timeframe, older tick pages on a tick-built interval)
  one at a time until they do or the history ends. This also happens when an
  indicator is attached, shown again or lengthened after the chart loaded, so a
  long average draws across the whole pane instead of starting near the right edge. A reconnect of the same terminal and
  account reopens the symbol and timeframe the user was viewing (the bridge
  requests them itself); a tick-built interval (ticks, seconds or range bars)
  is kept too: the chart reads that symbol's ticks again in place of the MT5
  window the bridge reopens. A saved window the session does not show is asked
  for again, as the last chart window rule above describes. Only when the
  terminal rejects the window (the session ended with a protocol error) does the
  bridge fall back to the EA's chart symbol on its default timeframe, with a
  notice; another account starts from its own saved window or the chart symbol.
  History paging
  preserves viewport; reconnecting or a
  new symbol resets to the latest history, while any replacement of the same
  symbol's series (a timeframe change or a fresh window) preserves bar spacing
  and the distance from the newest bar. The chart follows new bars while the
  newest bar is in view, keeping the distance from the right edge the user chose
  (zoomed, or panned into the right margin); moving it out of view stops
  following and bringing it back resumes. While the left button is pressed on
  the chart (pane or either axis), a candle that opens a new bar waits for the
  release (at most 10 s), together with any candle after it, so a drag is not
  shifted by a new bar; ticks on the forming bar are drawn at once.
  Clicking the current portfolio symbol keeps the chart.
- The EA (1.012) sends the initial history only after MT5 reports the series
  synchronized, so stale cached bars never anchor the live feed. A synchronized
  but shallow series is sent as is (`complete=false`). A window of one bar is the
  one exception: a tick-built chart draws no MT5 candles and asks for one bar only
  to move the bridge to its symbol, reading just that bar's volume kind, and one
  bar holds no gap a stale bar could leave, so the history reader answers it with
  the bar MT5 stores whatever the synchronized flag says. The wait has a shared
  deadline (`initialHistorySyncTimeoutMs`, 10 s, in `config/bridge.json`), and
  the notice stays empty while a history reader is bound. A reader that has been
  missing for 15 s, longer than its longest reconnect delay of 10 s, is named by
  the notice for as long as a wait runs, with no countdown; a reader between two
  connection attempts is never named, and picking another symbol does not
  restart the 15 s. A series that
  never synchronizes ends with a correlated error, the non-fatal
  `history-unavailable` event and "No data received for {symbol} {timeframe}.
  Switch to another symbol or try again later." While the saved window's restore
  keeps asking for its symbol, the notice says "MetaTrader 5 has no data for
  {symbol} yet. The chart opens as soon as the data arrives. You can also switch
  to another symbol." ahead of every other message, and the blurred full-window
  screen leaves the window so the symbol search stays reachable during those
  retries. A saved chart whose timeframe the terminal does not offer leaves the chart empty with "Your last chart,
  {symbol} {timeframe}, cannot be opened: MetaTrader 5 does not offer this timeframe. Choose a symbol to open a
  chart.", with the search in reach the same way; while the saved chart is retried and no chart is drawn yet, the top
  bar shows its search button, and only that one. The symbol search opens above the load screen, so another symbol
  can be picked while a chart loads. The notice and the "Loading
  market data" message are centered on the window (a
  pointer-transparent fixed layer), not on the chart frame. The message's hint
  names the stage: "Connecting to MetaTrader 5…", "Connected to MetaTrader 5.
  Waiting for its history reader…", "Loading {symbol} ticks…" and "Loading
  {symbol} data…", with "chart" for an unknown symbol. A tick-built chart keeps
  waiting after that window lands, because MT5 still owes it the raw ticks: once
  the tick read has run 5 s the notice says "MetaTrader 5 is still loading ticks
  for this chart. After MetaTrader 5 starts, this can take a minute or two."
  instead of going silent; it stays silent while the reader is missing and not
  yet named, and a named missing reader replaces that message as it replaces the
  wait notice. The session, reconciliation and
  dispatch gates are untouched, and the app never retries a user's own pick on
  its own; the saved window's restore is the one exception, asking again at most
  once per 10 s as the last chart window rule above describes.
- While a tick-built chart fills the older bars its pane misses (a tick or range
  chart paging older ticks back), a thin 3 px progress bar runs along the top edge
  of the chart frame: it appears once the fill has run 0.5 s on a connected bridge,
  its fill shows the rounded percent of the older bars the chart missed that have
  loaded (rising and never falling within one fill), a completed fill shows 100%
  for a moment before the bar leaves, and a refused ask or an interval switch
  removes it at once.
- Countdown uses broker quote time, and the broker's server time while the symbol's market is open.
  With the market open it never expires: past a bar's close it rolls on into the following bars, and
  before any live tick it counts from the reported server time. With the market closed or unknown it
  hides five seconds after a bar's close without a new tick. The last traded price
  has its own line and tag, separate from Bid and ask: Follow MT5 (the default)
  draws both while the candles on screen are built from the last price, and Line and
  label, Line, Label and Hidden draw exactly what they name wherever the broker sends
  a last price (a chart saved with the earlier Always reads as Line and label); its
  colour is its own setting whose default follows the light and dark theme. The gear
  menu has a Last price line box under Lines and a Last price label box under Labels,
  and each changes only its own drawing. The countdown always sits under the
  lowest price tag drawn on the pane, while the tag of the price the candles end on
  keeps its own place and the others stack around it; without a last price from the
  broker neither its line nor its tag is drawn; orders use the Bid and the Ask
  whatever is drawn. Bid/Ask labels avoid overlap/axis-width shifts;
  timeframe buttons share one 44 px width, and a shown tick interval's longer label
  (`1000T`) widens the whole row together.
- Live P&L right-aligns within the widest amount observed per position, expanding
  only as needed and resetting on removal; units/RR stay in place. Overlapping
  trading rows spread vertically without connector brackets; close buttons follow
  labels, price lines stay put.
- Ticket/chart SL/TP amounts and RR share a display model using actual volume
  and unrounded estimates. Live exit amounts come from MT5 portfolio snapshots
  at actual entry and volume, with converted tick estimates as a fallback.
  Drags project the last broker quote immediately;
  broker replies replace estimates. Pending orders retain RR with both exits.
- Entering money/% risk seeds a visible SL beyond the broker minimum, then sizes
  volume to the budget using MT5 quotes. Higher risk increases volume; margin/lot
  caps reduce achievable risk without moving SL outward. Existing SL edits stay put.
  Selecting a risk mode with an empty budget shows no risk validation notification;
  entering a value enables validation. Review still requires a valid stop and sizing.
  Below-minimum sizing reports that risk is too low for the minimum order size
  at the current SL distance. The Max SL guide and drag clamp use the unrounded
  Risk % budget that native sizing receives, not the rounded "≈ amount" hint.
  Without metadata, the seed uses a quarter of the visible price span. If no valid
  stop fits, a notification asks for zooming out or a manual SL; the scale stays fixed.
- Money/% SL drags resize volume from the cached broker quote using native Decimal
  sizing; local projections cannot replace the fresh broker preview required to send.
  Market entry/exits and the grabbed SL account-currency label hold during a drag; release
  resumes quotes and shows the latest calculated SL amount.
- Review shows checked units alongside price and margin, and pins checked sizing
  across equity/free-margin ticks; editing recalculates.
  Entering review flushes queued sizing before OrderCheck. Checks time out after 15 seconds
  with a notification; late replies cannot enable submission after timeout.
  The review card shows margin at fill, free margin after fill and margin level after fill
  (an estimate: the order is priced alone, ignoring open positions) plus the broker's
  margin-call and stop-out levels; below either level it warns in red but never blocks Send.
  Review shows no inline messages above Send; reasons appear as notifications, and the
  checking state shows in the (disabled) Send button as "Checking with MT5…".
  The review data block is always shown with stable rows: the ticket's own entry, SL/TP
  and units, and "—" for figures only MT5 OrderCheck can supply (used price, margin
  figures) while loading, blocked or failed. The "Checked" time appears only once MT5
  has returned a check result; until then its row is reserved but invisible.
  When the market reaches a Stop / Stop Limit trigger (EA `INVALID_PRICE`), Send stays
  blocked and one notification names the live price ("Price moved past your stop entry
  (Ask …). Move the entry above Ask or switch to Market."; sell: Bid/below). The live
  price updates in place without re-animating the notice. It is informational only (no
  action button); the entry, SL/TP and sending are never touched automatically.
  SL/TP and pending-entry drags use the execution guard; Shift+drag moves all levels.

Check corresponding E2E regressions before changing these decisions.

## Chart layouts and tabs

One tab is one chart group: its layout, pane sizes, sync switches, active chart and charts. All of it is
saved in `better-charts.sqlite3` with the symbol and timeframe each chart last showed per account, and
returns on the next launch. A window an older version kept in browser storage opens on the first chart and is
saved there.

- **Layouts.** The layout button in the header offers 26 layouts of one to eight charts. Dragging the
  divider between two charts resizes both, down to 160 by 100 pixels; a focused divider moves with the arrow
  keys. A larger layout adds charts on the active chart's symbol and timeframe, or brings back the ones a
  smaller layout hid, with their own symbol and drawings. A hidden chart holds no feed and sends no read.
- **Active chart.** A press or focus in a pane makes its chart active. The header, the rail, the order ticket and
  the chart's keys follow it, and a picked drawing tool goes along. Every pane shows its own
  legend, market dot, loading and error state.
- **Orders.** Only the active chart trades: the Rust side refuses an order for any other symbol. Activating a
  chart of another symbol clears the unsent draft, its order check and risk preview; a chart of the same symbol
  keeps the draft. Every tab switch clears the draft, also between two tabs of one symbol.
- **Sync in layout.** Five switches per tab. Symbol and interval pass a pick on to every chart of the
  layout. Crosshair, on by default, shows the pointer's time on the other charts and its price on those of the
  same symbol. Time brings the others to a clicked moment. Date range makes them follow the active chart's
  visible dates.
- **Tabs.** The + button opens the symbol search and puts the pick in a new tab. Tabs can be renamed, moved and
  closed by mouse and keyboard; the last one stays. Closing a tab asks first; "Don't ask again" in the question
  and the "Ask before closing a tab" switch in App settings, Tabs are one setting, kept on this device.
  Visited tabs stay mounted and live in the bridge up to the eight-chart cap (evicting the least-recently-used
  hidden tab when another tab would push past eight charts), so switching between cached tabs is instant with no
  reload of bars, ticks, drawings or indicators.
  A hidden tab's charts keep receiving prices but draw each bar once, when it closes, and draw the newest
  price in one step when the tab returns. Their footprints are held while the tab is hidden and drawn once
  with those bars on the return, and their canvases hold no memory until then.
- **Closed charts keep their work.** Closing a tab deletes no drawing or setting. A chart that opens a symbol
  it has nothing saved for takes over the drawings and settings, indicators included, of the most recently
  closed chart that has some for that account and symbol. They move, so they are restored once, and an open or
  hidden chart never gives its own away.
- **Saved bars.** Each chart keeps its newest 1000 bars in `bar-cache.sqlite3`, one binary block per
  chart and account. A reopened chart draws them under a cover until its live window replaces them whole. They
  never set the session's symbol, price or quote. A damaged row or file is discarded.
- **Live data.** EA 1.031 follows the feeds of all open charts (`chart_feeds`); with an older EA only the active
  chart is live. Charts that ask for the same bar window, older page or symbol info share one request.
  Indicator bar and tick reads share one only when both were waiting as it went out, because a later read must
  see later data. The history reader serves one tick read at a time, so charts built from ticks load in turns,
  the active chart first.

Known gaps:

- The undo history of a chart is lost only when its tab is closed or evicted past the eight-chart live cap;
  switching between cached tabs keeps it.
- Saved bars appear only once the account is known, so not before the terminal connects: they are
  stored per account, and another account's prices must not be shown.
- With Date range on, dragging a divider or switching the account is not held back: the other charts keep
  following the active one while its size or data changes.
- Charts built from ticks, and Renko-like styles, neither lead nor follow Date range: they have no even time axis.
- Fixed-range profiles of two charts download their ticks separately; their raw tick cache is per chart, and the
  local tick store does not serve them (see [Stored ticks](#stored-ticks)).
- Closing a tab does not keep its layout; the work of each symbol returns when that symbol is opened.
- The order dispatch time with eight live feeds is not measured, and EA 1.031 is not compiled in this
  environment. `InpBridgeTimingLog` prints the times to compare (see the
  [bridge guide](../mql5/bridge/README.md)).

Frame times and repaints with eight charts: [performance notes](performance/multi-chart.md).

## Stored ticks

Raw ticks of ended broker days are read from MT5 once and kept in `tick-store.sqlite3` in the app data folder,
as binary blocks per account and symbol. A chart built from ticks that is opened again, scrolled back or restored
after an app restart takes them from there, and MT5's one tick request at a time stays free for ticks the app does
not have yet.

- **What is kept.** Ticks before the start of the broker's running day, from pages the history reader 1.008 reports
  as `synchronized`. A page cut at the tick limit counts only up to its last tick, because more ticks of that
  millisecond may follow. Prices keep their exact decimal text.
- **What it answers.** A read whose window the store holds completely. It is looked up once, when its turn to go to
  MT5 comes, and is answered through the same path as a page from MT5. Any other read goes to MT5 in full.
- **Trading.** The lookup and the save hold no session lock, so an order never waits on the disk. Stored ticks are
  display data and never feed an order.
- **Damage.** A block that fails its checksum is dropped and read from MT5 again; an unusable file is replaced; a
  file that cannot be opened leaves every read going to MT5. A changed tick size drops the ticks of that symbol.
- **Settings.** App settings, MT5 setup, shows the size and lists it per broker, all accounts on one server together.
  One broker or everything can be cleared, which gives the disk space back.
- **Size limit.** The same place takes a maximum size in GB; it starts empty, which is no limit. Applying a limit the
  store is over deletes the oldest ticks at once, of any account and symbol, and gives the disk space back. A save that
  goes over it does the same, down to nine tenths of the limit so that not every save deletes. The limit counts the
  stored ticks, not the file, whose freed space is reused by later saves. It is kept in `tick-store-limit.json` beside
  the database, so replacing an unusable database keeps it. Deleted ticks are read from MT5 again when a chart needs them.

Known gaps:

- The running day always comes from MT5, because MT5 may still add late ticks to it. A window that reaches into it is
  asked in full, also when its older part is stored.
- Volume profile downloads and counted footprint pages neither use nor fill the store.
- Nothing is kept until the account is bound and MT5 has reported the broker's clock.
- A page without a single tick is not kept, so a closed day alone in a window is asked again.
- A stored answer still waits for its turn behind a tick read MT5 is working on.
- Generated ticks took about 8 bytes each.
- A size limit file that cannot be read counts as no limit, with a warning in the log.
- The time saved on a real terminal is not measured, and history reader 1.008 is not compiled in this environment.

## Watchlists

The strip's Watchlist button opens the lists of the trading account the session shows. Every list belongs to one
account, keyed by login and broker server, and is stored in the app database, so it survives a restart. While MT5 is
not connected the lists of the account shown last stay readable. Another account shows its own lists, and a new
account starts with one empty list named Watchlist.

The button with the list's name opens a menu that names the account by number, broker server and, while
it is connected, its holder's name, switches between its lists, and creates, renames, copies, clears and deletes them. Clear and Delete ask first, and the last list cannot be deleted. Add symbol opens the
symbol search and adds the pick to the shown list, without changing the chart; a list holds a symbol once. If the
account changes while the search is open, the pick is not added and a notice says so. A click on a row opens its symbol
on the active chart, whose symbol is highlighted, and the row's × or Delete or Backspace removes it. Without a
connection Add symbol is disabled and a row opens nothing.

The watchlist and the object tree share one place, so opening one closes the other; the trade panel has its own. The
shared panel stands left of the chart, left of the trade panel (the default) or right of it. Dragging its title bar
moves it, a line shows where it will land, and Escape cancels the drag. The title bar's menu offers the same three
positions. Position, width and the open panels are kept on this device and survive a restart. In a window under
1216 px the shared panel lies over the chart while the trade panel is open.

Add section in the list menu adds a heading at the end of the list; symbols under it belong to it, and a title is used
once per list. A click on the heading folds the section, and its buttons rename or remove it; removing it keeps its
symbols. Rows are moved by dragging or with Alt+Arrow Up and Down, and the plain arrows walk from row to row. A section
moves with its symbols, and symbols above the first section stay on top. A folded section that receives a symbol opens.

Every row shows the last price, the change and the change in percent since the previous daily close. They are live while
the panel is open and MT5 is connected; only the shown list is watched. A value MT5 has not delivered is a dash, and a
disconnect turns every price into a dash. The dot on the symbol's letter follows the chart legend's rule and wording: open,
closed (also when the last quote is 30 minutes behind the broker's clock) or unknown, and it names a symbol the broker does
not offer. A click on a heading sorts inside the sections, a second reverses and a third returns to the own order; while
sorted, rows cannot be moved. Settings in the header shows or hides each price column and is kept on this device. The
sort itself is not kept.

Open:

- EA 1.032 and history reader 1.009 are not compiled in this environment, and the prices have not been seen with a real
  terminal yet. How long MT5's own bar calls take for a symbol whose daily bars it has never loaded is not measured; that
  time still delays the history reader.
- At the drawer's narrowest width a symbol name longer than about seven letters can end in an ellipsis beside long prices;
  its full name is in the tooltip.

## Chart settings

Every chart has a chart id and belongs to a chart group, which is one tab (see
[Chart layouts and tabs](#chart-layouts-and-tabs)). The charts live in `better-charts.sqlite3`
and return on every launch. The same file holds the [watchlists](#watchlists) of each
account (schema 10). A chart uses a template; today there is one, Default, whose
values are the built-in ones (today's candle colours, the exchange time zone).

What a chart shows is the template, then the chart's own overrides for the account and
symbol it shows. Overrides store only the fields the user changed, so a later template
change still reaches untouched fields; a new chart has no overrides.

Settings are kept per bar type. Each bar type declares its own fields (checkbox, checkbox
with up/down colours, colour pair, colour, line width, choice, percent), so a new bar type
adds only its declaration. The type a chart draws is chosen from the button beside the
timeframes in the chart header and saved with the chart's settings, so it comes back for
the account and symbol it was chosen on. All twelve types are offered: Bars, Candles,
Hollow candles, Volume candles, Line, Line with markers, Step line, Area, Baseline,
Columns, High-low and Heikin Ashi. The candle series stays the anchor the price tags, the
countdown, the pointer readout and the drawings use, while a second series draws every
other type; Heikin Ashi is computed from the MT5 bars, and Baseline's base level is a
share of the visible price range. The legend and the price tags show the real MT5 prices,
except on Heikin Ashi, whose setting "Real prices on price scale (instead of Heikin-Ashi
price)" is off by default: the price axis then shows the Heikin Ashi close and the
legend prints the Heikin Ashi values; ticked, both stay on the real prices. That setting
is the first row of the Heikin Ashi section, before its candle colours. While it is
unticked, the Bid line and tag are drawn on the newest Heikin Ashi close and the Ask
line and tag the real spread above it, so the pair and the countdown under it
mark the close the axis shows rather than a real price it does not; the series draws no
last-value label of its own, and the Bid and ask setting still decides which of the lines
and tags are drawn. On a symbol whose candles are built from the last price it is the last
price that sits on that close, with the Bid and the Ask at their real distance from it.
Ticked, or on any other style, the pair shows the real quote. These twelve
are the standard types; the bar style menu offers four chart types beside them: Renko, Line break, Kagi and
Point & figure. While one of them is chosen the chart's bars are the bricks, lines or
columns computed in Rust from the broker's bars
(the `trading-core` `chart_types` module and Tauri command `compute_chart_type_bars`),
so the time axis, the legend, the drawings and the indicators run on them, with
synthetic times at least a second apart, second-precision time labels and no bar
countdown, and a live update is asked for again at most every 250 ms and never before the last
request is answered, so a slow answer is drawn instead of dropped. A tick-built chart that fills its
pane with older bars measures the gap once the chart type's bars are on screen, asks for the base bars
that draw the missing ones, and keeps asking while they draw no bar at all.
Their settings and defaults are Renko's box by ATR 14, fixed or percentage of the last
price with wicks on, Line break's 3 lines, Kagi's reversal by ATR 14, fixed or percentage
with the yang and yin colours and widths, and Point & figure's high/low or close source,
box by ATR 14, fixed or percentage, and reversal 3. An ATR amount is the Wilder ATR at
the last bar and a percentage amount that share of the last close, each rounded to one
significant figure.

The host reads a footprint for the chart's own bars when the chart asks
(`set_chart_footprint`, with a manual ticks-per-row or the automatic row size, value area
and imbalance percentages validated at the boundary) and publishes `chart-footprint` for
every bar whose whole range the tick read covered — complete bars only, oldest first, with
the bars it stopped inside named apart in `incomplete` and `incompleteBefore` — and
`chart-footprint-forming` after each whole re-read of the forming bar, `null` while it
holds none. The automatic row size is `0.2 × ATR(atrLength) / tick size` in the symbol's
ticks, resolved once per enable and per window load and documented as an approximation of
the charting platform's undocumented normalization. Prices and volumes in both events are
decimal strings, the way the wire carries them, and each row also carries its buy and sell
trade counts, and each bar its totals. The reads reuse the indicator-ticks route under the
reserved keys `chart-footprint` and `chart-footprint-live`, so a connected EA needs no
change. Nothing is published while the footprint is off, and a chart that has not asked for
one reads no tick. When the EA negotiates `tick_footprint_counts`, both reads ask for MT5's
counted pages (per-price totals) instead of the raw ticks; an EA that does not keeps the
raw tick path unchanged. On a tick-built interval (ticks, seconds or range) the host
computes each drawn bar's footprint from the very ticks that built it and names the
interval code as timeframe (a tick-built bar is always built of its whole ticks, so
nothing is incomplete). While that series is drawn the host reads no MT5 footprint for
the chart: the window's ticks are kept only while an observer of the active chart's
ticks needs them, so the opening draw drops the feed the window read filled, a quote
queues no read under `chart-footprint` or `chart-footprint-live`, and stopping the tick
interval reads the stored window again. Its bars' footprints never change, because the
ticks that built them are their only source. It publishes `chart-footprint` (closed bars)
for the whole window after the opening draw, after a rebuilt series (a range chart that
loaded older bars), when the footprint is turned on and when its settings change, and
`chart-footprint-closed` with only the bars a live or an older draw finished, right
before `chart-footprint-forming`; where the tick size or the settings differ from the
last `chart-footprint` of that chart, the whole window goes out instead. A consumer
merges the closed bars by `openMs` into the ones it holds and listens to all three
events before it turns the footprint on; MT5 timeframes keep publishing only
`chart-footprint` and `chart-footprint-forming`. It resolves the automatic row size from the bars of the opening (or
rebuilt) draw without changing the MT5 window's row size. The newest, unfinished bar never
counts towards an automatic row, and a range chart's row is a fifth of the range itself (Range
400: 80 ticks) whatever the ATR length, because every finished range bar spans exactly its range:
a range chart keeps the same rows after a restart. On the other intervals the ATR moves with the
finished bars loaded, so a later load can still resolve a slightly different automatic row; a manual
row never changes.

The `Volume footprint` bar style draws these rows. Its Symbol settings choose the row size
(Auto with an ATR length, or Manual ticks per row), the display (Cluster, or Profile with
cell widths proportional to their value), the type (Buy and Sell, Bid × Ask, Delta, Total
or Ladder), the values (Volume or Trade count), the four-shade gradient of each side, the
value area and its percentage, the imbalance percentage and highlight colours, stacked
levels, POC and the summary. Changing the row size, value area or imbalance percentage
sends a new request; the rest only redraws. The point of control and value area always
come from the host's volume rows, even in Trade count mode. Entering the style zooms to
120 px per bar and leaving it restores the previous spacing. A bar writes all its numbers
at one size, 14 px or the largest down to 8 px that fits both its row height and its
columns; only a number too wide at 8 px is left out. Stacked levels mark every run of at
least N consecutive rows imbalanced on one side as a band reaching right until a later
bar's range touches it. The legend warns about the bars before the first complete read.

`Summary table`, off at first and independent of `Show summary info`, writes the same numbers
as a table in a pane of its own under every indicator pane, one column per bar. Each row has a
checkbox: Volume, Volume change %, Buy, Sell, Delta and Delta % start on; Buy %, Sell %,
Session CVD, POC and Range start off. The numbers follow the Values setting. Session CVD is the
running sum of the deltas since the first bar of the broker day (each bar's own delta on D1 and
above). It shows a dash, never a partial total, when the day's first bar is not known to be
loaded, and from a bar without a footprint until the day ends. A bar without a footprint has an
empty column, and a column too narrow for a number keeps only its colour. The pane fits its rows
at 18 px each, up to half the chart. It can be dragged, but that height is not saved: it is
fitted again when the chart is resized, the number of rows changes or an indicator pane comes or
goes. It has no `A` / `L` buttons and takes no drawings. Two figures are left out: the lowest and
highest delta within a bar, because MT5's counted pages carry totals per price without the order
of the trades, and open interest, which MT5 does not provide.

The time zone is one of these settings: the footer clock and the dialog edit the same
value. The old per-symbol saved time zones were not carried over.

The Settings dialog opens from the chart's right-click menu ("Settings", after a divider
below "Reset chart view") and from the gear in the chart's bottom-right corner. It has a
Symbol tab whose section follows the current bar type, plus Timezone. Every edit shows on
the chart at once; OK saves the overrides; Cancel, × and Escape restore what the chart
showed when the dialog opened.

The dialog's Trading tab holds the chart's Phase 1 display options for positions and orders.
Positions and orders shows or hides the trading marks of the whole chart: the position and order
rows, their lines and zones, their labels and their hit targets all follow that one switch, so a
chart with it off paints no trading mark at all. Trading controls keeps the close, partial close
and cancel buttons always visible, or shows them only while the mouse rests on the position or
order (Visible on mouse over). Profit and loss value switches the amount on the position and
bracket labels, and the choice beside each of them (Money, Points or Percent) says how the amount
is written: points come from the symbol's point size and percent from the entry price. Extended
price lines across the entire chart width carries a position's or order's price lines over the
whole chart instead of stopping at its label. Order and position alignment puts the labels on the
left, in the center or on the right of the chart. Reverse position draws a ⇄ chip after a position's
✕ and ▾ chips, and the positions card offers the same reversal as a Reverse button beside Close,
enabled only for the symbol the chart shows. While the pointer rests on any of these chips, on an
order's cancel chip or on a level's remove chip, the chart host carries the native title hint naming
its action: Close position, Close part of position, Reverse position, Cancel order, Remove stop loss
or Remove take profit.

One-click trading is one app-wide switch, off by default and fail-closed: only an explicitly stored
true turns it on. It sits in App settings' Trading tab and in the Chart Settings Trading tab, and
switching it on asks for confirmation first. While it is off, every way of closing a position — the
chart's ✕ chip, the partial-close presets and the positions card's Close button — and every way of
reversing one asks before sending, in a dialog titled Close position, Close part of position or
Reverse position; the close dialogs say one-click trading skips the question.
While it is on, they send at once.

A reverse runs in two sequential legs. The position closes first and the opposite side opens only
once that close reports `filled`: a rejected or unknown close, a command error, a bridge disconnect
or a close that reports nothing in thirty seconds ends the reverse with nothing else sent, and the
position is left as it was. Only after the fill does the reverse re-read the live quote and account,
ask for an OrderCheck of the opposite side at the same volume with a market order kind, and submit
the order that check accepted. A check that fails, or a submit the bridge refuses, reports that the
position is closed but the opposite side failed and that no retry was sent. Before anything is sent
the reverse is refused while another command holds the closing slot, while the execution queue
reports work or its dispatch gate is disabled, while the account, the connection, the chart's symbol
or the position's market session does not match, or while no live bid and ask quote stands.

## Chart drawings

Drawings belong to one chart (its chart id) and the account and symbol it shows, and are
kept by the Rust side in the local
SQLite database `better-charts.sqlite3` (under the app data folder): one list per chart,
account and symbol, loaded when that window opens and saved again on every committed
change. A record holds only vector data — the shared fields (id, tool id, lock,
visibility, settings) plus the ordered anchor points a tool placed, each a time, a
price, or both, with prices kept as decimal text. No candle, tick or profile data is
stored; a tool asks for what it paints from the chart again. An unreadable list is
reported and never overwritten by the empty chart.

Pressing a drawing selects it (the drawing is highlighted), and a floating toolbar
appears over the chart: a drag grip that moves the toolbar inside the chart frame,
Settings, Lock/Unlock, Hide/Show and Remove. Lock makes the drawing ignore edit
gestures, and Delete/Backspace removes the selected drawing even while it is locked. The
toolbar is built once against the shared drawing interface (`ChartDrawings`, the selection
it reports, and each tool's declarations), so every tool that places drawings gets it
without its own code; the Arrow and Crosshair pointers place no drawings and therefore
never show it.

A tool that declares quick styles (`toolbarStyle`) gets more buttons between the grip and
Settings: the line colour, the fill colour and the text colour on the shared colour picker,
the line's width in CSS px (1-4) and its dash pattern (solid, dashed, dotted) on small menus,
each change saved on the drawing at once. Its last button, More, opens the paint order
(Bring to front, Bring forward, Send backward, Send to back, which move the drawing among
all the price pane's rows, indicators included, kept on the drawing's side of the price bars) and Clone, which copies the drawing over itself and selects the copy. A tool
that declares no quick styles keeps the five-button toolbar. A selected drawing whose tool
declares a text input edits that text in place: a press on its `+ Add text` cue opens a
floating input over the chart frame, where Enter saves the text and Escape or a press
elsewhere drops the edit.

The line, channel and pitchfork tools carry these options in their settings dialog:
- The horizontal line, the horizontal ray and the crossline have a Price label switch that tags their price
  on the price axis.
- The vertical line tags its time on the time axis (Time label). Its Extend switch, on by default, draws it
  through every indicator pane below the price pane, with no text there. Its Text orientation writes the label
  along the line, reading bottom to top, or upright.
- The trend line, the ray, the extended line and the info line have a Middle point, Price labels for both
  anchors, and a Left end and Right end that are either Normal or Arrow.
- The trend line, the ray and the extended line can show a stats card with seven measures, all off by default:
  price range, percent change, change in ticks, bars range, date/time range, distance and angle. The tick count
  is the change divided by the symbol's tick size, rounded to whole ticks, and in one unit of the quote's last
  decimal while the symbol names no tick size; it is left out while neither is known, and on an indicator pane.
  The card stands beside the left or right anchor or over the midpoint (Stats position, right by default). It
  shows while the drawing is selected, or always when Always show stats is on, and never while a drawing is
  being placed.
- The info line has the same Text tab as the trend line and the same Stats options. Its measures start on, its
  card is centred and always shown, and its ticks count in the same symbol tick size.
- The trend angle has Extend left/right, Middle point, Price labels and four stats measures (price range,
  percent, ticks and bars), and no line ends.
- The parallel channel has seven levels at coefficients -0.25 to 1.25, each with its own switch, colour, width
  and dash. Only 0, 0.5 (dashed) and 1 show by default.
- The flat top/bottom and disjoint channels have a Prices switch, with a font size (12 by default), that
  writes each anchor's price beside it.
- A pitchfork always draws its median, even one saved hidden.
- Drawing tools paint on every indicator pane, not only the price pane.

The "Fibonacci and Gann tools" group holds Fib retracement (Alt+F), Trend-based fib extension, Fib channel, Fib time
zone, Fib speed resistance fan, Trend-based fib time, Fib circles, Fib spiral, Fib speed resistance arcs, Fib wedge and
Pitchfan, then Gann box, Gann square fixed, Gann square and Gann fan. They need nothing from MT5.

- Every level row of the Style tab has its own switch, ratio and colour. A band is filled between neighbouring shown
  levels in the order of their ratios, so a level switched on later splits the band around it.
- "Fib levels based on log scale" spaces the levels by their height on the pane, so it changes nothing on a linear scale.
- The levels of the retracement and the extension can carry a text: written in the Style tab, or on the chart by a press
  on a level's text or on the "+ Add text" the selected drawing shows on the level under the pointer. Enter saves it.
- The side of a Gann square fixed is five times the distance between its two presses on the screen, so its shape follows
  the zoom. A Gann square keeps its two corners; its last press makes it square on the screen, and "Price per bar" above 0
  puts its end corner that many price units per bar from its start.
- The toolbar's line color, width and style buttons change every line of the drawing at once, its levels included, and
  read "Mixed" while the widths or the styles differ. The grid of the speed resistance fan and the angle lines of a Gann
  box take the color but keep their own width and style.
- Holding Shift while a Gann box is placed or a corner of it is dragged grows its bar count and its price height to the
  next value of the series 4.5, 9, 11.25, 18, 22.5, 36, 45 and its tenfolds. Holding it while a corner of a Gann square is
  dragged keeps the square's price per bar.

The "Forecasting and measuring tools" group holds Long position, Short position, Position forecast, Bars pattern,
Ghost feed and Sector; Anchored VWAP and Anchored volume profile beside the fixed range profile; and Price range,
Date range and Date and price range. Everything these tools compute is display only and never becomes an order input.

- One press places a position: its right edge, stop and target are completed from the visible chart. "Reverse" in the
  toolbar's More actions menu turns it into the opposite position with the same entry, right edge, settings and place
  in the paint order; the stop and the target keep their distances and change sides. The row is off while the drawing
  is locked and while a level would fall to zero or below.
- A selected position's stop and target drag from anywhere along the box's upper and lower edge, not only from their
  handles; a drag inside the box still moves the whole position.
- The first press on a position that is not selected selects it and drags it in the same gesture, from its body or an
  edge. Other drawings are still selected by one press and dragged by the next.
- A position has two background settings, Profit background color and Stop background color, and its toolbar has a button
  for each.
- Bars pattern copies the bars between its two presses; the drawing stores the two source bars beside the copy's own two
  points, so a pattern whose source bars are not loaded shows a message instead of bars. Mirrored, Flipped and the bar
  or line mode are settings.
- Ghost feed invents its candles from its settings and its points alone, so a repaint, a move or a restart shows the same
  ones. Average high-low is taken from the loaded bars when the drawing is placed and stays a setting afterwards. A
  second press at the last point ends the drawing.
- Anchored VWAP weights prices with tick volume, because that is the volume MT5 provides for these symbols. An anchor
  before the loaded history shows a message until those bars arrive.
- An anchored volume profile reaches from its anchor to the newest bar and follows it.

The "Brushes, arrows and shapes" group holds Brush, Highlighter, Arrow marker, Arrow, Arrow mark up,
Arrow mark down, Rectangle, Rotated rectangle, Path, Circle, Ellipse, Polyline, Triangle, Arc, Curve
and Double curve. The Brush and Highlighter draw while the button is held and stay picked, also left of the oldest
loaded bar, where a point is stored at the timeframe's step before that bar: once older bars load across a session
break, that part of the stroke moves to the times it was stored at. A stroke
of over 2000 points is thinned, never cut, and the Highlighter offers 8 to 96 px. The
toolbar of both brushes sets their line color and width, and the Brush's background color while its background
is on. Path and Polyline take a press per corner and end
on a second press at the last point — the Polyline also closes on its first point — or on Escape.
Rectangle has the shortcut Alt+Shift+R.

The "Text and notes" group holds Text, Note, Price note, Pin, Table, Callout, Comment, Price label, which writes the price of its
point in a bubble beside the point and follows that point while it is dragged, Signpost, a label on a pole that stands
on a bar, and Flag mark, a colored flag on its point. Text places a block
whose top left corner is its point and opens the editor there, so the text is typed in place: the block is padded by a
sixth of its font size, its size follows the text it holds (or the placeholder "Add text" while it is empty), and it
starts in the selection blue at 14 px, upright, unwrapped, with its background and its border off. Text wrap, off by
default, wraps the text at a width of 200 px, never below 100 px; a wrapped selected block shows a square handle at
the middle of its right edge, which drags that width. A selected or edited block is outlined 1.5 px in the selection
blue at 40% opacity. A text with nothing written in it is a draft: Escape on an empty text leaves no drawing and
nothing to undo, and clearing a saved text and pressing elsewhere removes the drawing, which undo brings back.
Note places a point and a label joined by a line, the label typed in place: a 2 px dot marks the point, the line is
1 px in the palette's text colour, and the label pads its text 8 px at the sides and 6 px above and below, its corners
round at 4 px, its text in that colour at 14 px, upright, left aligned and unwrapped, over a raised background and a
strong border, both on. The label stands on the side the line leaves the point by: to the right of a line within 45
degrees of horizontal, to the left of one within 45 degrees of the other way, centred above a line running up and
centred below one running down, a line at exactly 45 degrees taking the horizontal side. A press places the point and
a second press places the label and opens the editor there, the label staying hidden while the line follows the
pointer. A drag that starts on the label moves the label alone and one that starts anywhere else on the note moves
both its point and its label; the selected note shows a handle on each of them, and a held Shift snaps the anchor the
second press or a handle drag moves around the other one, 45 degrees at a time and at the length the pointer holds it
at. A note with nothing written in it is a draft, as a text is.
Price note takes the same two presses and Shift snap as a note and opens no editor: the label writes the price of
the first point with the pane's digits and follows it. The line is 1 px in the selection blue with a 2 px dot on
the point, and the label pads its price 8 px at the sides and 6 px above and below, its corners round at 4 px, the
price at 12 px in the bright text colour over a selection-blue background and border, both on; its text colour and
size are rows of their own. The drawing's own text runs along the line in the selection blue at 14 px, bottom
aligned and centred, showing the "+ Add text" cue while the drawing is selected and its text is empty, and the
toolbar holds the line, the label's fill, the text colour and the input of that text. A drag that starts on the
label moves the label point alone and one that starts on the line moves both; the selected drawing shows a handle on
each point, and the first point's price is tagged on the price axis. The label stays hidden while the line follows
the pointer.
Comment places a speech bubble whose bottom left corner is its point and opens the editor there too: the bubble
centres its unwrapped text, padding it 12 px at the sides and a 1.3rd of its font size above and below, its corners
round at half the height of a one-line bubble with the bottom left corner 2 px, its text bright at 16 px, upright,
over a selection-blue background and a 2 px selection-blue border, both on. An empty comment is no draft: it stays
and shows the placeholder "Comment".
Pin marks its point with a map pin whose tip is that point, 19 px wide and 26 px high, in the marker colour (the
selection blue by default) with a light round hole, and it opens the editor when it is placed too. Its text lives in a
card that shows only while the pointer rests on the pin, while the pin is selected or while the editor holds it: 236 px
wide, or the pane's width less 20 px when that is smaller, padded 12 px, its lines wrapped at the inner width and left
aligned, with the placeholder "Add text", the text in the palette's text colour at 14 px, upright, over a
raised background that is on and a strong border that is on. The card stands 13 px above the marker, bridged
by a caret 12 px wide and 10 px high whose fill reaches one border width into the card so the border runs not across
its base and whose two slanted sides alone are stroked, or below the tip when the pane has no room above, and it
slides in to keep 10 px
from the pane's sides while the caret stays on the point. The pointer on an open card counts as on the pin, and an
empty pin is no draft either: it stays, and shows no card unless it is edited. Callout takes the same two presses
as a note: the point the wedge touches, then the centre of its rounded box, whose editor opens on that centre. The
box stays centred on its point, its corners round at 8 px, its text centred and padded 10 px on every side, in the
bright text colour at 14 px, upright, wrapping as a text does, over a background of the selection blue at 70%
opacity and a 2 px selection-blue border, both on, and its placeholder is "Add text"; until the second press a 1 px
line in the border's colour follows the pointer. A wrapped selected callout shows the wrap grip of a text at the
middle of its right edge, whose drag sets the wrap width to twice the pointer's distance from the centre less both
paddings, never below 100 px. A press on the box moves its centre alone and a press on the wedge moves both its
point and its box, a still click on the box opens the editor, a selected callout shows a circle handle on the point
its wedge touches, and a callout with nothing written in it is a draft, as a text is. The chart tells a drawing whether the
pointer rests on it for a tool that asks for it: on every pointer move it keeps the topmost visible drawing of the
tool the pointer hits, locked ones included, and repaints only when that drawing changes.

Signpost places a label on a pole that stands on a bar: one press sets the time it stands at and opens the editor there,
and its Position row, -100 to 100 per cent in steps of 1 and 50 by default, sets how high the label stands. The pole
stands on the high of the bar under that time while the position is at or above zero and on its low below zero, and on
the middle of the pane where no bar lies under that time or the drawing is on an indicator's own pane; the label's
outer edge stands as far from that price as the position names of the room between that price and the pane's edge on its
side, the side swapping on an inverted price scale, and the label hangs from that edge toward its bar. That edge is kept
2 px inside the pane's top and bottom, and a label whose inner edge would reach over the pole's foot is pushed outward
until that inner edge stands on the foot. The pole is 1 px in the muted colour from 3 px off the bar's price to the
label's inner edge. The label is centred on the time and leaves the pane with its bar, as wide as its longest line and
wrapping at 134 px, padded 8 px at the sides and 6 px above and below, its corners round at 4 px, its text centred, in
the palette's text colour at 12 px, upright, over a raised background and a strong border, both on, with the
placeholder "Add text". A press on the label opens the editor, which stands on the middle of that outer edge, a press
within 3 px of the pole selects the drawing too, and the selected drawing's round handle at the middle of the outer
edge moves its time and its height: a spot on the pane, read as that middle, names the position of the bar there, at
or over whose high the spot stands above it. An empty signpost is a draft like an empty text: Escape on it leaves no
drawing and nothing to undo. A signpost carries no picture plate, because the icon set is not part of the app yet.

Table places a grid of text cells whose top left corner is its point: three columns of 120 px and three rows, each as
high as its text needs, over a raised background with 1 px borders, both on, in the palette's text colour at 14 px,
aligned left, centre or right for the whole table. A placement opens no editor, and an empty table stays. A still click
on a cell of the selected table edits that cell, outlined 2 px in the selection blue, its text wrapping at the column's
width and its row growing with it; Tab saves it and steps to the next cell, Shift+Tab to the previous one, going round
at either end. While the table is selected its empty cells show "Add text" at half opacity. A drag on an inner, right or
bottom edge, highlighted under the pointer, sets that column's width or that row's least height, never below one
character or one line. A drag on a corner scales the columns and the rows, each on its own axis, and keeps the opposite
corner in place; a left corner stands on a bar, so at the least width the right edge may move by part of a bar. The
toolbar's More menu adds a column to the right, adds a row below and removes a column or a row, at the cell edited last
while the table stayed selected and at the end otherwise; the last column and the last row cannot be removed. The cells
and the sizes are kept in one stored setting the dialog does not show, and its Defaults leave them as they are.

A drawing's settings dialog offers exactly the text rows its tool declares: a tool with a text of its own has them on
the Text tab, with an alignment menu only where the tool places its text by it, and a tool that only styles the text
it writes itself, as Price label and Gann square do, has them on the Inputs tab.

Every drawing tool also draws on an indicator's own pane (Volume, RSI, MACD): its anchors take that pane's values,
and it is picked, dragged, hidden by the pane's timeframes and removed there like a drawing on the price pane. Its
price labels, stats and Coordinates tab use the pane's decimals, and ticks are left out there. The record names the
pane by its indicator (`paneId`, schema version 8 of the chart database; a price-pane drawing carries none).
Removing the indicator removes the drawings of its pane. Known limits:
- The fixed range volume profile and the regression trend read the price bars, so they draw on the price pane only;
  a click on another pane says so and places nothing.
- A drawing stays on the pane it was placed on; it cannot be moved to another pane.

The Measure tool stands as a direct button before Zoom in and draws nothing that is kept: two clicks place a
temporary measurement between two corners, and so does a press dragged and released, with the measurement
following the pointer from the first corner to the second. Both corners sit on bars, their prices snapped by the
magnet, and the card lists their price range, percent range, bars range and date and time range, with ticks range
and volume only on the price pane. The measurement paints in the selection colour while its second price is at
or above its first and in the sell colour otherwise, its box filled at 20 percent, its card solid in the same
colour and its arrows one pane pixel wide. Shift with a press on the chart starts the tool while the pointer tool
is active, on empty space or while no drawing is selected, and never on an order or position line. A press on the
pane, a cancel, a reset and the bars of another timeframe clear it, and it is never saved.

The rail's buttons are 40 px high, 34 px in a window at most 760 px high and 28 px at most 640 px, and a rail menu
that would run off the bottom of the window opens higher, so every entry stays reachable.

The Zoom in tool closes the drawing tools of the rail and draws nothing that is kept: two clicks, or one drag, frame
an area of a pane, and the chart then shows the framed bars and that pane shows the framed prices. The frame stays on
its bars while the chart moves between the two clicks, corners within 3 px of each other frame nothing, and a press
on a drawing or an order line starts the frame instead of moving either. Zooming returns to the pointer whatever the
stay-in-drawing switch says.

The Zoom out button stands right after the Zoom in tool and is no tool itself: it shows only while the chart can
step a zoom back, and each press takes one step back, putting the view and the price scale that zoom replaced back
as they were. It leaves the rail again once no step is left to take back. Resetting the view, another symbol and
another timeframe drop the steps.

The drawing magnet sits in the tool rail beside the drawing tools and is no tool itself: it starts off and weak,
and its switch, its mode and its Snap to indicators choice are remembered. While it is on, a price placed or
dragged on a pane snaps to the nearest price that pane offers at the bar under the pointer, and only the price
moves — the drawing's time stays as the pointer has it. A weak magnet reaches 50 px (a price exactly 50 px away is
left alone) and a strong one snaps across the pane. The bar offers the prices its bar style draws: the whole bar
for candles, the high and low of a high-low bar, the high, low and close of a bar without an open, the close a
column stands on and the one price a line, area or baseline plots; a hidden bar offers none. With Snap to
indicators off only those prices count, and only on the price pane. With it on, the price pane also takes the
value at that slot of every visible plot of every indicator shown there, and an indicator's own pane takes the
values of that indicator's visible plots; a hidden indicator, a plot switched off and a plot without a value
there offer nothing, and so do levels and fills. A held Ctrl or Cmd inverts the magnet (a strong one while it is
off, off while it is on) and Shift switches it off, neither of them changing the saved settings. Moving a whole
drawing moves it with the raw pointer and does not snap, and a snapped price stays a drawing's price: it never
becomes an order's entry, stop or limit. A Brush or Highlighter stroke follows the raw pointer too, its first point
included.

The stay-in-drawing switch stands between the magnet and the lock. While it is on, a finished drawing keeps its
tool active instead of returning to the pointer, so the next press starts another drawing of that tool; a cancelled
placement and Escape still return to the pointer, and the switch is remembered between runs.

The lock stands under the magnet. Its menu holds Lock drawings, Lock indicators and Lock all, and its padlock button
switches the lock chosen last on and off; choosing Lock drawings or Lock indicators releases the other one, and Lock
all holds both. The choice and its state are remembered. While drawings are locked every one of them can still be
selected, restyled, hidden and removed, but no pointer drag moves or reshapes it, and the drag scrolls the chart as it
does beside a drawing; the lock of a single drawing stays its own. Starting a new drawing releases the drawings lock.
While indicators are locked their rows in the object tree neither drag nor move with Alt+Arrow, which is the only way
the app moves an indicator; the drawing rows and the price bars' row still move. Neither lock touches orders or
positions, so their lines on the chart drag as before.

The hide stands after the lock. Its menu holds Hide drawings, Hide indicators, Hide positions and orders and Hide all,
and its eye button switches the part chosen last on and off, drawing a crossed eye while it is on. Starting a drawing
while the drawings are hidden shows everything again. The mode is remembered between runs, the hidden state is not. A
staged order stays visible, and releasing a position or order line that was hidden during the drag changes nothing.
Ctrl+Alt+H switches the hide on every platform, and a text field, a dialog or an open menu keeps its keys.

The remove objects entry stands behind a separator of its own at the rail's end. Its head and arrow tab open a menu
holding Remove drawings, Remove indicators and Remove drawings and indicators, each naming the count it takes
(singular or plural) and disabled while it has nothing to remove; the counts follow the drawings on the chart and
the saved indicators while the menu is open. A locked drawing stays out of the drawing count unless the remembered
Always remove locked drawings switch is on, which keeps the menu open. A remove row closes the menu; removing
indicators also removes the drawings on their panes, and removing the drawings, the indicators or both is one undo
step.

The Undo and Redo buttons stand beside the Indicators button. The keys follow the operating system: Cmd+Z and
Cmd+Shift+Z on macOS, Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z elsewhere; a text field, a dialog or an open menu keeps
its own keys. One step is one action on the chart's drawings or its saved settings: placing, moving, editing,
ordering or removing a drawing, adding, changing or removing an indicator, resizing its pane, and every chart
setting that is saved. Removing an indicator and the drawings of its pane is one step, and undo puts the pane back
at its height and its place. A new action drops the steps that could be redone. The number of steps has no limit:
a step keeps only what it changed. A drawing an undo does not touch stays as it is, so a volume profile does not
load its data again. Known limits:
- The history lives in memory, per chart, account and symbol, so an app restart starts it again.
- Switching the symbol or the timeframe is not a step, and orders and positions are never undone.
- The keys are tested in the browser only. Whether the Edit menu of macOS takes Cmd+Z before the chart does is not
  verified in the desktop app.

A tool may upgrade the settings a drawing was saved with when the drawing loads. A parallel channel saved with an
edge and a midline opens with the levels they map to. An info line saved with its old card switches
(`showPercentRange`, `showDateRange`) opens with them under their current ids: a switch saved off stays off, and
one never saved starts on. The old tick-measure id is not mapped: an info line saved with it opens with the tick
switch at its default.

Settings are the tool's typed inputs (`int`, `float`, `bool`,
`string`, `textArea`, `color`, `source`, `timeframe`, `symbol`, `session`, `price`,
`time`, `enum`), rendered generically from the definitions a tool declares, one control
per kind, grouped in fieldsets as the definitions ask, and OK stays disabled while a
value fails its kind's rule. The Fixed Range Volume Profile declares its inputs and styles
(see above), so its dialog opens on the Inputs and Style tabs. Inputs and Style edits show on the drawing as
they are made (after a short pause) and are saved only on OK; every other way out restores the settings the
dialog opened with. A hidden drawing keeps its stored `visible` flag and is neither
painted nor hit; the toolbar's Hide/Show button sets that flag.

A strip down the chart's right edge holds the Trade panel, Watchlist and Object tree buttons, and the far
right of the chart header holds a Settings button that opens the chart's settings dialog. The watchlist and
the object tree close each other, either of them stands open beside the trade panel, and the chart shrinks
beside an open drawer instead of sitting under it. Dragging the open drawer's left edge (or its focused edge with the Left/Right arrow
keys) resizes it; the two places each keep a width of their own, which stays between its 340px default (the drawer
never narrows below it) and 480px, narrowed further where needed to leave the chart 400px (or to
88% of a window 900px or narrower, where the drawer overlays the chart), and is remembered across
restarts; releasing a drag that would leave it narrower than 50px closes the drawer, which
reopens at 340px. The Object tree lists every
drawing of the account and symbol, topmost first,
the way TradingView lists its objects. A click on a row selects that drawing on the chart,
hovering a row reveals Settings, Lock, Hide/Show and Remove buttons (the floating
toolbar's order), a double click or the Settings button opens the drawing's settings dialog, and Delete or Backspace removes the drawing of the focused row.
Arrow keys walk the rows. The price bars have a row of their own (the chart's symbol and
timeframe, e.g. "EURUSD, 1H", with a candlestick icon) at their place in the stacking order (every bar type draws there, Volume footprint included),
and a hover shows its one button, Hide/Show price bars. Hiding stops the chart drawing the
bars of its main series — the candles, bars or line the bar type chooses, and the last price
they label — while the drawings and indicators stay; the row then keeps its crossed eye in
sight and its dimmed name. The choice is saved per chart, account and symbol among the chart's
settings overrides, so the chart opens hidden again. Any row, the bars row included, drags
with the mouse or moves with Alt+ArrowUp / Alt+ArrowDown to change the order: the top row
paints on top, a drawing listed below the bars row paints under the candles, and a price-pane
indicator listed above the bars row paints over the candles while one listed under it paints
under them. The order and each drawing's side of the bars are saved. A locked or hidden drawing
keeps its toggle in sight, and a hidden row's name is dimmed while the row stays listed and
clickable. The dialog is the same one the floating toolbar opens, held by one provider above the
chart and the tree. The tree keeps no data window and no toolbar of its own (owner decision).

## Chart indicators

The Indicators button beside the bar-type control opens a dialog titled "Indicators" with a
search field (a case-insensitive part of the name or short name) and the list of indicator
names; choosing one, or Enter for the first match, attaches it with its defaults and closes
the dialog. TradingView's tabs and categories are left out (owner decision). The list is kept
alphabetical by title and holds all 33 built-in indicators, each computed from pure OHLCV:
Accumulation/Distribution, Average Directional Index, Average True Range, Awesome Oscillator,
Bollinger Bands (BB 20 close 2: basis, upper and lower, with the band between them filled),
Bollinger Bands %B and Bollinger Bands Width, Chaikin Money Flow, Commodity Channel Index,
Donchian Channels, Hull Moving Average, Ichimoku Cloud, Keltner Channels, MACD (MACD 12 26
close 9: a histogram coloured by sign and by whether it grew, the MACD and signal lines and a
zero line), Momentum, Money Flow Index, Moving Average Exponential (EMA 9 close), Moving
Average Simple (SMA 9 close), Moving Average Weighted, On Balance Volume, Parabolic SAR, Pivot
Points Standard (Traditional, Fibonacci or Camarilla, from the day, week or month before),
Previous Period High/Low, Rate Of Change, Relative Strength Index (RSI 14 close, with dashed 70
and 30 bands, a dotted 50 band and the background between 70 and 30), Smoothed Moving Average,
Standard Deviation, Stochastic, Stochastic RSI, Supertrend, Volume (Vol, or Vol SMA 20 while
its MA line is on: the bar's tick volume in columns coloured by whether the bar closed at or
above its open, with a Volume MA line, SMA or EMA, that is off until switched on in the Style
tab), Volume Weighted Average Price (anchored to the session, week or month, with a
standard-deviation band) and Williams %R.
Ichimoku Cloud is causal only: it plots Conversion, Base, the forward-displaced Leading Span A
and B and the Kumo cloud fill on existing bar timestamps, omitting the future-bar cloud
projection and the backward-shifted Lagging Span because `IndicatorFrame` maps only to existing
bar timestamps.
The chart no longer draws volume by itself; volume shows through the Volume indicator.
SMA, EMA and Bollinger Bands draw on the price pane; RSI, MACD and Volume each get a pane of their own under
it, about a ninth of the height, which closes when the indicator is removed. A pane resized by
dragging its separator keeps that height, relative to the price pane, with the saved indicator,
and the chart restores it on load. Every value is computed in the frontend from the bars the chart
draws, or from another timeframe read from the bridge, as Pine's `ta.sma`, `ta.stdev`, `ta.rsi` and
`ta.ema` compute them; a live tick redraws only the forming bar and never moves an indicator's state.
Indicator values are display-only and never reach order, account or journal data.

Every indicator carries a Calculation section after its own inputs: the timeframe it is calculated
on, and whether a chart bar waits for that timeframe to close. Chart, the default, calculates on the
bars the chart draws, a tick chart's N-tick bars included; every MT5 timeframe can be chosen, above or
below the chart's, and so can the four tick timeframes (1, 10, 100 and 1000 ticks). A timeframe whose
bars are shorter than a tick chart's own cannot be calculated on: every MT5 timeframe counts as longer
than any tick interval, and the tick choices that group no more ticks than the chart's own bars are
listed but disabled, with the reason. Another timeframe's candles are read through the
read-only `request_indicator_series` route, keyed per indicator, so a lower timeframe is possible at
all (an M5 chart reading M1) and a higher one gets the full depth a series grouped from the chart's
own bars cannot reach. Indicators of one chart that read the same timeframe share one read and its
candles, kept in memory until the chart's symbol or timeframe changes. A read can name another symbol
than the chart's when the connected EA negotiates `other_symbol_series`, and such a read asks for that
symbol's newest two candles once per closed bar of its timeframe, never on a tick. A higher timeframe's
newest candles are projected onto the chart's bars as grouped bars were; after that first read nothing
more is asked: its
forming bar and every bar that closes are grouped from the chart's own bars, which are the broker's. A
lower timeframe's candles are paged back over the chart's loaded range, and a chart bar shows the last lower
bar inside it; the forming lower bar is built from the chart's live bars, and a lower bar that closes asks
once for the newest two candles, so the broker's own candle replaces the one built from quotes. A tick timeframe reads
the chart symbol's raw ticks through the read-only `request_indicator_ticks` route, also keyed per
indicator, and builds a bar out of every group of N ticks: the first open, the highest high, the
lowest low, the last close and the number of ticks as its volume. The tick price is the tick's bid.
Ticks cover only a recent window, as on TradingView: the read asks for its newest window of the chart's
range and walks back, a window at a time, until it reaches the oldest loaded chart bar or spends its
200,000-tick budget, so chart bars older than the fetched ticks show no value. Each chart bar shows the
last N-tick bar whose final tick arrived inside it, and waiting for closes is on by default: a chart
bar then keeps the last N-tick bar that has all its ticks and ignores the forming one. A closed chart
bar reads only the ticks after the newest one held, and a live tick reads nothing. The wait switch keeps its
meaning on every timeframe: a chart bar keeps the last closed higher-timeframe value, and a lower
timeframe's forming chart bar keeps the last closed lower bar's. A series or a tick window the bridge
cannot read leaves the last good values on screen, retries nothing and shows no notice of its own;
until the first page arrives a higher timeframe still groups the chart's own bars, so nothing flickers
empty.

Volume's Style tab offers one Plot type icon button, on the Growing row beside its colour, which
opens a menu holding the Current value line switch and the eleven ways to draw the plot. Columns, the
default, draws the columns an attached Volume showed before the choice existed. The other choices
are Line, Line with breaks, Step line, Step line with breaks, Step line with diamonds, Histogram,
Cross, Area, Area with breaks and Circles; a type with breaks differs from its plain one only
where a plot has a missing value, which Volume never has. Current value line draws the horizontal
line at the last volume and is off by default. A bar that has just opened does not lower Volume's
scale, and the columns stand on the pane's foot.

Attached indicators are saved per chart, account and symbol in the chart's settings overrides
(id, indicator id, the settings the user changed, and `hidden: true` while hidden), so they
come back when that chart opens. A price-pane indicator also saves `belowBars: true` while the
object tree lists it under the price bars, and every document saved without that field keeps it
over the candles, where the chart has always painted it. Once the user moves a price-pane row, or adds
a price-pane indicator, it also saves `zOrder`, its whole-number height in the price pane's paint
order shared with the drawings (positive over the bars, negative under them); an entry without one
takes the height its list position and side give it, so older documents paint as before. An entry that does not read is dropped,
and one this build does not know stays saved and draws nothing.

The OHLC line writes the four values of the bar under the pointer, or of the last bar while the
pointer is off the chart or over no bar, in that bar's body colour as it is drawn, following the
bar style and its up and down colours; a style without them (Line, Line with markers, Step line,
Area, Baseline, High-low) keeps the label colour.

The chart settings dialog's Status line tab switches the title (name, symbol or both), the market
status dot, the chart values, the bar change against the previous close, the bar's tick volume,
the last day change, and the indicator titles, inputs and values, and draws a background behind
them, which is on by default and can be switched off on the Status line tab. The last day change
is the last price against the close of the newest loaded bar on an earlier broker day, so it is
not shown on timeframes above one day or while no earlier day is loaded. A tick-built chart
(ticks, seconds or range bars) rarely holds a bar of an earlier day, so it reads the last daily
candle before the newest bar's broker day from MetaTrader 5 instead, once per symbol and day; a
read MetaTrader 5 refuses or never answers is repeated every `initialHistorySyncTimeoutMs` (10 s)
until it is answered.

Under the OHLC line the legend lists one row per price-pane indicator: its short title, its input
values and each plot's value at the crosshair bar, or at the last bar while the pointer is off the
chart (e.g. "SMA 9 close 1.08520"); oscillators write two decimals. An indicator with a pane of
its own shows the same row at the top-left of that pane instead. A hovered row offers Hide/Show,
Settings, Remove and More ("…") buttons, and a double click on its title opens the settings. The
More button, and a right press on the indicator's Object tree row, open one actions menu at that
point: Visual order, whose submenu brings a price-pane indicator to the front, forwards it, sends it
backward or to the back of the price pane's paint order, past drawings and indicators alike, the commands that would leave the order as it is
greyed out (all four, with a title saying why, for an indicator with a pane of its own); Visibility
on intervals, which opens the settings dialog on its Visibility tab; Hide or Show; Remove, which
names the Del key that removes the selected indicator; then Object tree, which opens the tree's
drawer, in a section of its own, offered by the legend's menu only; and Settings. Every row starts
with the same icon column: Visual order, Hide or Show, Remove and Settings draw one there, and the
rows without one keep their words in line. The menu answers the keyboard the way a menu does: its
arrow keys, Home and End walk its rows, Left and Right move between it and its submenu,
Enter runs a row, and Escape closes it and gives the focus back to the More button or the row name;
a press outside it closes it. A hidden indicator's row is dimmed, and a chevron collapses the
price-pane rows to their count ("˅ 2"). The selected indicator's row keeps its buttons in sight and
is framed the way a hovered row is, without the pointer resting on it.
Each indicator pane draws its own top border, which stops at the price axis; the library's pane
separator and its hover band, which would cross the axis, are transparent, and a band of the
pane's width shows while the line between the panes is hovered or dragged.

The Indicators dialog sits at a fixed offset from the top of the window, like the settings
dialogs.

The Object tree groups its rows by chart pane, as TradingView's object tree does: a divider
separates the groups, which carry no visible heading. The first group holds every row of the price
pane in one list, topmost first: the drawings, the price-pane indicators by their legend names and
the price bars among them, so the bars row marks where the candles stand; then comes one group per
indicator with a pane of its own (RSI, MACD, Volume), in the order those panes stand under the
price pane, each holding that indicator's row and the drawings of its pane, which are ordered around
the indicator as the price pane's are around the bars: a drawing listed under the indicator paints behind
its plots. A row moves within its own group only. A row's buttons open the indicator's settings, hide
or show it and remove it, and a double click or Delete on its name does the same as in a drawing
row. A right press on a row opens the indicator's actions menu at the pointer, the menu the
legend row's More button opens less its Object tree row, which would point back at the drawer the
row is already in, and Escape closes it and gives the focus back to the row's name.
The price-pane rows are listed by height, the top one painting over the ones under it, whether it is
a drawing or an indicator: a drag, or Alt+ArrowUp / Alt+ArrowDown on a focused row, moves one row
among its pane's rows, keeps the focus on it, renumbers the pane's heights (saved on the drawings
and the indicators) and repaints the chart in that order, so a drawing moved under an indicator
paints under it and a reload keeps the order. A newly placed drawing or added price-pane indicator
starts on top of the pane. A row crossed
over the bars row paints over the candles and one crossed under it paints under them: a drag of the
bars row onto an indicator row, or Alt+Arrow on either of them, moves the two past each other, and
the chart paints the price-pane indicators the rows list over the bars row over the candles and the
rest under them. The actions menu's four paint-order commands, and the drawing toolbar's, move an
item to the first, the last or the row beside it among those rows on its side of the bars and save
the same heights. Own-pane groups keep their
order, and a row of a pane of its own never crosses the price bars or leaves its group.
A click on a row selects that indicator, and so does a click on its plotted lines, markers or
columns: within 4 CSS pixels of the ink a plot draws in the pane it draws in. Either way the row is
highlighted like a selected drawing row, the chart frames its legend row with its buttons in sight,
and every plot of it shows a selection handle on every 10th visible bar and at the last bar: a
hollow ring 9 CSS pixels across, stroked 1.5 CSS pixels in the selection blue and filled with the
pane background, so the line it marks does not show through it. The pointer over a plotted line shows the pointer cursor; a
click on a drawing picks the drawing where a plot line under it crosses it, and picks the plot
where a plot over it does.
Delete or Backspace removes the selected indicator while the focus is not in a text field, and
Escape, a click on empty chart space or a drawing's own selection clears it; selecting one clears the
other, so the chart holds one selection at a time.
The settings dialog is the drawing settings form with the indicator's Inputs and Style tabs;
OK stays disabled while a value is invalid and recomputes the indicator. Its Inputs and Style edits
show on the chart as they are made, after a short pause, and are stored only on OK; Cancel, the
close button, Escape and a backdrop click put the stored settings back. A plot or band switched off
in the Style tab hides only that line. Its Style tab ends with three display switches: Labels on
price scale, off by default (each visible plot's last value on the price scale), Values in status
line (the plot values in the legend row), and Inputs in status line (the inputs after the short
title there; the Object tree name keeps them either way), with the last two on by default. The
settings dialog also has the drawings' Visibility tab: an indicator limited to some timeframes is
not attached on the others, so its line, legend row and pane leave and come back with the
timeframe; the Object tree keeps listing it.

## Execution and configuration

`DISPATCH_ENABLED=true`; dispatch also needs app trading permission, handshake
`trading_enabled`, complete reconciliation and a working journal. EA rechecks
permissions. New submissions require an open broker session; modify/close/cancel
are exempt. No automatic retries; session loss/change drains the queue, and so does
a change of the MT5 trading permission, which the EA reports over the open
connection (`trading_permission`, EA 1.026): the gate takes the new value and needs a
fresh complete reconciliation, a reviewed OrderCheck goes back to editing, and the
chart keeps its window. Switching the permission inside a live session has not
been tried on a live terminal yet. Missing
broker records do not prove non-execution. Preview/check/reconciliation never send orders.

The setup guide's install and restart reuse the same execution queue guard: both
refuse while an order is queued or in flight, because a recompile drops the bridge
session and closing the terminal would lose the order.

Trading/MT5 auto-start default off; disabled auto-start skips startup process
inspection on every platform. Saved settings apply at once: the trading
permission takes effect immediately (turning it off refuses new submissions and
drops unsent queued orders; an in-flight order finishes); a new bridge address,
token or maximum frame size restarts the bridge listener so the EA reconnects,
and the save is refused while an order is queued or in flight; MT5 paths apply
at once; MT5 auto-start runs only at launch. Precedence:
process environment → first applicable `.env` → saved settings; only `MT5_` keys
load. Invalid configuration disables trading/auto-start. See [setup](../README.md#connect-to-metatrader-5).

Initial settings content uses React 19 `use()` with a stable store-owned request
promise and a narrow Suspense loading fallback. The modal shell and focus trap
stay available during loading; cached settings remain editable during refresh.
Request generations still reject stale results. Event-driven bridge, symbol
search, and execution progress retain explicit pending states.

The trading panel mounts its order-ticket and portfolio views on first open,
then keeps them mounted across toggles to preserve local UI state. Its code is
statically loaded. Ticket stores, lifecycle effects, chart gestures, and bridge
updates remain active before the panel opens.

The trading panel always shows Balance, Equity, Margin, Free margin, and Margin
level in aligned label/value rows, independently of open positions. Missing
account data shows placeholders; monetary values retain account currency and
precision, while margin level uses percent.

Long symbol-search result lists expose a visible scrollbar so every result is
reachable by scrolling or dragging the thumb. Scrollbars across the app use the
dark border palette color for slim thumbs, with transparent tracks and a subtly
lighter hover state.
Search favorite stars use a fixed-width column and a shared icon outline;
reserved scrollbar space prevents horizontal movement as rows are added or removed.

## Validation and plans

Windows release builds use the GUI subsystem; background process checks and stop
commands create no console window. Debug builds retain console output. macOS/Linux
launch helpers directly without opening a terminal emulator.

Production frontend console logging is removed. Actionable errors remain visible
in the UI; backend diagnostics and the durable execution journal remain active.

Earlier MVP was verified on a demo account. Current changes, packaged builds and
native Windows/Linux behavior need manual verification; browser E2E uses a Tauri
stub. Real-account testing is unvalidated. See [release checklist](RELEASING.md).
Release installers carry the licences of their libraries, and a release offers the sources of the AppImage's system
libraries and launcher.

The MetaEditor compile command and the attach-on-restart startup files were
verified by hand on macOS with the official MT5 application; the in-app restart
flow was checked there on 2026-12-09. Windows and Linux discovery, compile
commands and launches are covered by unit tests only; the restart closes MT5 with
`taskkill`/`pkill`, which may close it less gracefully than quitting it. The EA's
move onto an ordinary chart was verified in that same check (a quit and relaunch
kept the EA attached); Windows and Linux are unverified. The single-copy rule is
not yet verified on a real terminal.
