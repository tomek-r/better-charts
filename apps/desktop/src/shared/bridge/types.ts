export type BridgeState = 'disconnected' | 'connecting' | 'connected' | 'protocol_error';

/** Latest EA observation of the active symbol's broker trade session. */
export interface MarketSessionStatus {
  symbol: string;
  isOpen: boolean;
  /** Raw `ENUM_SYMBOL_TRADE_MODE` (`SYMBOL_TRADE_MODE_DISABLED = 0`). */
  tradeMode: number;
  /** Broker server time at which `isOpen` was evaluated (Unix milliseconds). */
  serverTimeMs: number;
}

export interface BridgeStatus {
  state: BridgeState;
  protocolVersion?: string;
  terminal?: string;
  account?: string;
  server?: string;
  lastHeartbeat?: string | number;
  message?: string;
  /** Absent until the first heartbeat carrying an observation (fail closed). */
  marketSession?: MarketSessionStatus;
  /** One session per followed symbol; absent from an older backend, empty until the first heartbeat. */
  marketSessions?: MarketSessionStatus[];
  /** Broker UTC offset in minutes from the latest heartbeat; absent or null = unknown (display only). */
  brokerUtcOffsetMinutes?: number | null;
  /** Periods advertised by the connected EA. */
  supportedTimeframes?: string[];
  /** Negotiated `partial_close` capability; absent or false = partial close is never offered. */
  partialClose?: boolean;
  /** Negotiated `other_symbol_series` capability; absent or false = an indicator series reads only the chart's symbol. */
  otherSymbolSeries?: boolean;
  /** Whether the history reader's connection is bound to the live EA session; false = no history reaches the chart until it binds. */
  historyReaderConnected?: boolean;
  /** Algo-trading permission the EA advertised for this session (display only); absent or false = disabled in MT5. */
  tradingEnabled?: boolean;
  /**
   * True only when the connection was refused because the installed bridge EA or history reader is not the
   * version the app requires, so reinstalling the bundled files fixes it. Absent or false for every other error.
   */
  componentOutdated?: boolean;
  /** The EA presented a token other than the one in App settings; installing through the guide hands it the current one. */
  tokenMismatch?: boolean;
}

export interface ExecutionSafetyStatus {
  journalState: 'ready' | 'error';
  commandCount: number;
  dispatchEnabled: boolean;
  message: string;
}

export type ReconciliationState = 'pending' | 'complete' | 'incomplete' | 'error' | 'unavailable';

export interface ReconciliationStatus {
  state: ReconciliationState;
  requestId: string | null;
  snapshotId: string | null;
  accountLogin: string | null;
  brokerServer: string | null;
  capturedAtMs: number | null;
  historyFromMs: number | null;
  historyToMs: number | null;
  sequenceBefore: number | null;
  sequenceAfter: number | null;
  positionCount: number;
  activeOrderCount: number;
  historyOrderCount: number;
  historyDealCount: number;
  message: string | null;
}

export type RecoveryStatus =
  'recovery_required' | 'validated_local' | 'broker_accepted' | 'partially_filled' | 'filled' | 'rejected';

export interface RecoveryEntry {
  commandId: string;
  accountLogin: string;
  brokerServer: string;
  state: string;
  recoveryStatus: RecoveryStatus;
  operation: {
    kind: 'place_order';
    symbol: string;
    side: RiskSide;
    orderKind: OrderKind;
    volume: string;
    entry: string;
    stopLoss: string;
    takeProfit?: string | null;
  };
  updatedAtMs: number;
  brokerOrderId?: string;
  dealId?: string;
  positionId?: string;
  retcode?: number;
}

export interface ExecutionRecoverySnapshot {
  safety: ExecutionSafetyStatus;
  entries: RecoveryEntry[];
}

/** camelCase payload of the `execution-command-update` Tauri event. */
export interface CommandUpdate {
  commandId: string;
  status: string;
  retcode?: number | null;
  brokerOrderId?: string | null;
  dealId?: string | null;
  positionId?: string | null;
  filledVolume?: string | null;
  message?: string | null;
  updatedAtMs: number;
  atUpdate: number;
}

/** camelCase payload of the `execution-command-error` Tauri event. */
export interface CommandError {
  commandId: string;
  code: string;
  message: string;
}

/** camelCase view returned by the `get_execution_queue_status` command. */
export interface ExecutionQueueView {
  pending: number;
  inFlight: string | null;
  dispatchEnabled: boolean;
}

export interface Candle {
  timeMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  tickVolume: number;
  spread: number;
  realVolume: number;
}

export interface MarketSnapshot {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol?: string;
  timeframe?: string;
  complete: boolean;
  candles: Candle[];
}

/**
 * One page of older candles, answered by `request_history_page` and published on
 * the `history-page` event. Kept apart from {@link MarketSnapshot} so a page of
 * old bars can never replace the live market snapshot.
 */
export interface HistoryPage {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  /** False when the broker had fewer candles left than the page asked for. */
  complete: boolean;
  /** Echo of the anchor the page was requested from. */
  beforeMs: number;
  candles: Candle[];
}

/**
 * Payload of the `history-unavailable` event: the EA could not synchronize the
 * requested series before its deadline, so no candles will arrive for it.
 */
export interface HistoryUnavailable {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
}

/**
 * Payload of the `indicator-series` event: one page of another timeframe's candles, answered by
 * `request_indicator_series` and routed by the caller's key. Kept apart from {@link HistoryPage}, so a read of
 * another timeframe can never stand in for a page of the chart's own series.
 */
export interface IndicatorSeriesPage {
  /** The open chart the event belongs to. */
  chartId?: string;
  /** The caller's routing id, echoed so parallel reads keep their own answers. */
  key: string;
  symbol: string;
  timeframe: string;
  /** False when fewer candles were available older than `beforeMs` than were asked for. */
  complete: boolean;
  /** Echo of the caller's anchor; null for the newest candles. */
  beforeMs: number | null;
  candles: Candle[];
}

/** Payload of the `indicator-series-unavailable` event: the bridge could not read that series. */
export interface IndicatorSeriesUnavailable {
  /** The open chart the event belongs to. */
  chartId?: string;
  key: string;
  symbol: string;
  timeframe: string;
  message: string;
}

/**
 * One raw tick of an {@link IndicatorTicksPage}: the prices stay the decimal strings the wire carries, because
 * only the calculation turns them into numbers.
 */
export interface IndicatorTick {
  timeMs: number;
  bid: string;
  ask: string;
  last: string;
  volume: number;
  /**
   * MT5's TICK_FLAG_* bits of the tick, which name the side a deal traded on; absent on pages from an older
   * app build and on ticks the chart synthesizes itself.
   */
  flags?: number;
}

/**
 * Payload of the `indicator-ticks` event: one page of the chart symbol's raw ticks, answered by
 * `request_indicator_ticks` and routed by the caller's key.
 */
export interface IndicatorTicksPage {
  /** The open chart the event belongs to. */
  chartId?: string;
  /** The caller's routing id, echoed so parallel reads keep their own answers. */
  key: string;
  symbol: string;
  fromMs: number;
  toMs: number;
  /** False when the page bound truncated the range: `ticks` is then its oldest continuous prefix only. */
  complete: boolean;
  ticks: IndicatorTick[];
}

/** Payload of the `indicator-ticks-unavailable` event: the bridge could not read that range's ticks. */
export interface IndicatorTicksUnavailable {
  /** The open chart the event belongs to. */
  chartId?: string;
  key: string;
  symbol: string;
  message: string;
}

/**
 * One bar of a tick chart, its prices as the wire's decimal strings: the host groups it from the chart
 * symbol's raw ticks, and the chart draws it exactly as it comes.
 */
export interface ChartTickBar {
  /** The bar's opening time, epoch milliseconds. */
  timeMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  /** The ticks the bar groups: its own count, not a volume the broker reported. */
  tickVolume: number;
}

/**
 * Payload of the `chart-tick-bars` event: one draw of the host's tick read, answered by
 * `show_chart_tick_bars` (the pane the read opened with) and by `request_older_chart_tick_bars` (the
 * bars of the page a scroll past the oldest bar asked for).
 */
export interface ChartTickBarsEvent {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  interval: string;
  /**
   * `opening` for the pane the read filled, `older` for the bars of an older page, `rebuilt` for a range read's
   * whole series after an older page, which replaces the chart's bars, `live` for the bars MT5's ticks after a
   * quote changed, from the chart's newest bar on; the chart replaces its bars from the first of them.
   */
  phase: 'opening' | 'older' | 'rebuilt' | 'live';
  /**
   * The bars the draw builds, oldest first; an ended opening short of a whole bar carries its ticks as one
   * forming bar, and none when it found no tick.
   */
  bars: ChartTickBar[];
  /** Whether the chart may ask for older bars after these. */
  more: boolean;
}

/**
 * A reconnect could not reopen the selection the user was viewing, so the
 * bridge requested `shownSymbol` (the EA's chart symbol) in its place.
 */
export interface SelectionFallback {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  shownSymbol: string;
}

export interface BarUpdate {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  candle: Candle;
}

export interface TickProfileBin {
  low: string;
  high: string;
  /** Decimal-string weights: total = 1 per valid tick, bid/ask = per-side flags. */
  total: string;
  bid: string;
  ask: string;
}

export interface ProfileLevels {
  poc: string;
  vah: string;
  val: string;
}

/** Where a profile's volumes come from; bar profiles are an approximation. */
export type ProfileSource = 'ticks' | 'bars';

export interface ProfileResult {
  /** The open chart the event belongs to. */
  chartId?: string;
  /**
   * `bars`: approximate profile built from OHLC bars because the tick load was too large. Its `bid` series holds
   * DOWN volume and its `ask` series UP volume (a bar has no quote sides).
   */
  source: ProfileSource;
  /** Timeframe code of the bars behind a `bars` profile (e.g. "M1"); null for ticks. */
  barTimeframe: string | null;
  /**
   * Open time (UTC ms) of the oldest bar behind a `bars` profile when the broker's history starts inside the
   * requested range, so the profile does not cover its beginning. null when the whole range is covered (always for
   * ticks).
   */
  coveredFromMs: number | null;
  symbol: string;
  fromMs: number;
  endMs: number;
  complete: boolean;
  rejectedTicks: number;
  actualRows: number;
  totalWeight: number;
  /** POC/VAH/VAL of the TOTAL profile. */
  poc: string;
  vah: string;
  val: string;
  /** Per-mode levels; null = empty mode. */
  bidLevels: ProfileLevels | null;
  askLevels: ProfileLevels | null;
  bins: TickProfileBin[];
}

/**
 * A live result of the window `liveKey` names: the profile the host folded up to the newest instant it holds,
 * published while the window stays open.
 */
export interface LiveProfileResult extends ProfileResult {
  liveKey: string;
}

export interface ProfileProgress {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  fromMs: number;
  endMs: number;
  completedPages: number;
  pendingPages: number;
  loadedTicks: number;
}

export interface ProfileCancelled {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  fromMs: number;
  endMs: number;
}

export interface ProfileError {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  fromMs: number;
  endMs: number;
  message: string;
}

export interface BrokerSymbol {
  symbol: string;
  description: string;
  digits: number;
  tickSize: string;
  pointSize: string;
  contractSize: string;
  /** Per-lot tick estimates in tickValueCurrency, supplied by MT5. */
  tickValueProfit?: string | null;
  tickValueLoss?: string | null;
  tickValueCurrency?: string | null;
  /** SYMBOL_CURRENCY_PROFIT: the currency a price move's profit is computed in; null/absent = unknown (EAs before 1.015). */
  currencyProfit?: string | null;
  /** SYMBOL_EXCHANGE: the venue the symbol trades on; null/absent = not reported (EAs before 1.016, or no exchange). */
  exchange?: string | null;
  /** SYMBOL_ISIN; null/absent = not reported (EAs before 1.016, or a symbol without an ISIN). */
  isin?: string | null;
  /** SYMBOL_CURRENCY_BASE: the symbol's base currency; null/absent = not reported (EAs before 1.016). */
  currencyBase?: string | null;
  /** Raw SYMBOL_TRADE_CALC_MODE, telling forex from CFD etc.; null/absent = not reported (EAs before 1.016). */
  calcMode?: number | null;
  /** Raw SYMBOL_SECTOR; null/absent = not reported (EAs before 1.016). */
  sector?: number | null;
  /**
   * The price MT5 builds the symbol's bars from (SYMBOL_CHART_MODE); absent only in a symbol
   * saved by an earlier version of the app, which reads as the bid.
   */
  priceBasis?: 'bid' | 'last' | null;
  volumeMin: string;
  volumeMax: string;
  volumeStep: string;
  stopsLevel: number;
  freezeLevel: number;
  fillingMode: number;
  orderMode: number;
  expirationMode: number;
  tradeExecution: number;
  tradeMode: number;
}

export interface SymbolSearchResult {
  source: 'live' | 'cached';
  query: string;
  symbols: BrokerSymbol[];
}

export interface QuoteSnapshot {
  symbol: string;
  timeMs: number;
  bid: string;
  ask: string;
  last: string;
  volume: number;
  volumeReal: string;
  flags: number;
}

/**
 * One listed symbol's live quote as `watch_quotes` and the `watch-quotes` event carry it. Prices stay the
 * wire's decimal strings; null means MT5 has not delivered the field.
 */
export interface WatchQuote {
  readonly symbol: string;
  readonly lastPrice: string | null;
  readonly timeMs: number | null;
  readonly isOpen: boolean;
  readonly change: string | null;
  readonly changePercent: string | null;
}

/**
 * Payload of the `watch-quotes` event: after each request the first event holds every listed symbol, later
 * ones only the symbols that changed; `unavailable` names the symbols the broker does not have.
 */
export interface WatchQuotesEvent {
  readonly quotes: readonly WatchQuote[];
  readonly unavailable: readonly string[];
}

export interface AccountSnapshot {
  accountLogin: string;
  brokerServer: string;
  currency: string;
  /** ACCOUNT_CURRENCY_DIGITS; older peers default to two decimals. */
  currencyDigits?: number;
  balance: string;
  equity: string;
  margin: string;
  freeMargin: string;
  marginLevel: string;
  leverage: number;
  marginMode: number;
  tradeAllowed: boolean;
  expertAllowed: boolean;
  /** Raw ACCOUNT_TRADE_MODE enum (0 demo / 1 contest / 2 real); optional for older backends. */
  accountTradeMode?: number;
  /** "demo" | "contest" | "real" | "unknown"; optional for older backends. */
  accountTradeModeName?: string;
  /** ACCOUNT_MARGIN_SO_CALL: percent or account currency per `marginLevelsUnit`; null/absent = not reported. */
  marginCallLevel?: string | null;
  /** ACCOUNT_MARGIN_SO_SO, same unit as `marginCallLevel`; null/absent = not reported. */
  stopOutLevel?: string | null;
  /** Raw ACCOUNT_MARGIN_SO_MODE (0 percent / 1 money); null/absent = not reported. */
  marginLevelsMode?: number | null;
  /** "percent" | "money" | "unknown"; absent from older backends. */
  marginLevelsUnit?: string;
  /** ACCOUNT_COMPANY, the broker's company name; null/absent = not reported. */
  accountCompany?: string | null;
  /** ACCOUNT_NAME, the holder's name; null/absent = not reported. */
  accountName?: string | null;
}

export type RiskSide = '' | 'buy' | 'sell';

export interface RiskPreview {
  symbol: string;
  side: RiskSide;
  draftVersion: number;
  entry: string;
  stopLoss: string;
  takeProfit?: string | null;
  riskBudget: string;
  volume: string;
  estimatedRisk: string;
  estimatedReward?: string | null;
  estimatedMargin: string;
  rr?: string | null;
  currency: string;
  quotedAtMs: number;
}

export type OrderKind = 'market' | 'limit' | 'stop' | 'stop_limit';

/** Order time-in-force; absent on the wire = gtc (today's behavior). */
export type TimeInForce = 'gtc' | 'day' | 'ioc' | 'fok';

export interface OrderCheckResult {
  draftVersion: number;
  draftId: string;
  accountLogin: string;
  brokerServer: string;
  symbol: string;
  side: RiskSide;
  orderKind: OrderKind;
  volume: string;
  requestedEntry: string;
  checkPrice: string;
  stopLoss: string | null;
  takeProfit: string | null;
  /** Wire echoes (camelCase); optional so older/stub results stay valid. */
  timeInForce?: string | null;
  limitPrice?: string | null;
  checkPassed: boolean;
  retcode: number;
  lastError: number;
  balance: string;
  equity: string;
  profit: string;
  margin: string;
  freeMargin: string;
  marginLevel: string;
  comment: string;
  checkedAtMs: number;
  /** Estimated margin the order adds once filled (order priced in isolation); null/absent = unknown. */
  marginAtFill?: string | null;
  /** Account free margin minus `marginAtFill`; may be negative; null/absent = unknown. */
  freeMarginAfterFill?: string | null;
  /** Projected margin level in percent after the fill; null/absent = unknown. */
  marginLevelAfterFill?: string | null;
  /** Position against the broker's margin-call / stop-out thresholds; absent = unknown. */
  marginRisk?: MarginRisk;
}

export type MarginRisk = 'ok' | 'below_margin_call' | 'below_stop_out' | 'unknown';

export interface OrderCheckError {
  draftVersion: number;
  draftId: string;
  code: string;
  message: string;
}

export interface RiskPreviewError {
  draftVersion: number;
  message: string;
}

export interface OpenPosition {
  ticket: string;
  positionId: string;
  symbol: string;
  timeMs: number;
  magic: string;
  side: string;
  volume: string;
  priceOpen: string;
  priceCurrent: string;
  profit: string;
  swap: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  stopLossProfit?: string | null;
  takeProfitProfit?: string | null;
  /** Broker minimum lot and lot step for the symbol; absent = partial close is not offered. */
  volumeMin?: string | null;
  volumeStep?: string | null;
}

export interface PendingOrder {
  orderId: string;
  symbol: string;
  timeSetupMs: number;
  expirationMs?: number | null;
  magic: string;
  orderType: string;
  state: string;
  volumeInitial: string;
  volumeCurrent: string;
  priceOpen: string;
  priceCurrent: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  stopLossProfit?: string | null;
  takeProfitProfit?: string | null;
}

export interface PortfolioSnapshot {
  accountLogin: string;
  /** The server the account belongs to; absent when the bridge reports none, so the login alone binds it. */
  brokerServer?: string;
  capturedAtMs: number;
  positions: OpenPosition[];
  orders: PendingOrder[];
}

export type PendingModificationKind = 'positionModify' | 'positionClose' | 'orderCancel' | 'orderModify';

/** Local draft captured from a chart drag intent. Position SL/TP drags and
 * pending Limit/Stop Limit price drags dispatch immediately while the owner's
 * dispatch gate is enabled (`sent` marks the accepted modify; the draft stays
 * so the overlay keeps staging the new level). Other drags remain chart-side. */
export interface PendingModification {
  kind: PendingModificationKind;
  summary: string;
  /** Position/order id the draft acts on (the chart drag payload target). */
  targetId?: string;
  stopLoss?: string;
  takeProfit?: string;
  /** New pending-order price for an `orderModify` draft. */
  price?: string;
  /** True once an auto-dispatched `positionModify` drag was accepted (accepted = journaled/queued — the command may still be pending or broker-rejected; execution updates are the source of truth). */
  sent?: boolean;
  /** True when a draft action was dropped (single-flight) or rejected — nothing reached MT5; the draft must read NOT SENT with retry copy. */
  sendFailed?: boolean;
}

export interface MT5BridgeSettings {
  token: string;
  address: string;
  maxFrameBytes: number;
  tradingEnabled: boolean;
  autoStartMt5: boolean;
  terminalPath: string;
  winePrefix: string;
  wineBinary: string;
  configPath: string;
}

/** One MT5 installation the setup guide offers, as `list_mt5_installations` reports it. */
export interface Mt5InstallationView {
  /** Windows path of `terminal64.exe`, in the form the install command accepts back. */
  terminalPath: string;
  /** Name of the install folder, e.g. `MetaTrader 5`. */
  label: string;
  /** Whether the `MT5_*` environment variables configured this installation. */
  configured: boolean;
  /** Every `MQL5` folder the installation uses; empty when it has not created one yet. */
  dataFolders: Mt5DataFolderView[];
}

/** One `MQL5` folder of an installation. */
export interface Mt5DataFolderView {
  /** Host path of the folder, which the install command accepts back verbatim. */
  mql5Path: string;
  /** `portable`: inside the install folder; `standard`: in the user profile. */
  layout: 'portable' | 'standard';
  /** Whether the bridge EA's source sits in `Experts/Advisors` below this folder, where restart loads it from. */
  expertAdvisorInstalled: boolean;
}

/** The bundled file, named by the role it plays in MT5. */
export type Mt5InstallFile = 'expertAdvisor' | 'historyReader';

/** What the install step did to one file. */
export type Mt5InstallOutcome = 'installed' | 'updated' | 'unchanged';

/** MetaEditor's result for one file. */
export interface Mt5CompiledView {
  errors: number;
  warnings: number;
  /** The log's error and warning lines, already capped by the compiler. */
  messages: string[];
}

/** What happened to one bundled file. */
export interface Mt5FileReport {
  file: Mt5InstallFile;
  /** Host path of the installed copy. */
  path: string;
  outcome: Mt5InstallOutcome;
  /** Null only while the file carries no result: each file compiles on its own, so its errors never stop the other. */
  compiled: Mt5CompiledView | null;
}

/** `install_to_mt5` report: what installing and compiling the two bundled files produced. */
export interface Mt5InstallReport {
  /** One entry per installed file, the bridge EA first as the install step writes it. */
  files: Mt5FileReport[];
}

/** What the process inspection found; `unknown` is a failed inspection, never a stopped terminal. */
export type TerminalProcess = 'running' | 'not_running' | 'unknown';

/** `get_mt5_backend_status`: the MetaTrader 5 process, apart from the bridge connection. */
export interface Mt5BackendStatus {
  /** Legacy flag: `unknown` reads as false. Prefer `terminalProcess`. */
  running: boolean;
  terminalProcess: TerminalProcess;
  configured: boolean;
  autoStartEnabled: boolean;
}

/** `restart_mt5_with_ea` report: the terminal is starting again with the EA attached. */
export interface Mt5RestartReport {
  /** True once MT5 was relaunched; the session itself arrives later as a bridge status. */
  restarted: boolean;
}

/** How wide one footprint row is: the chart's own count of the symbol's ticks, or the host's automatic one. */
export type ChartFootprintRowSize = { kind: 'auto'; atrLength: number } | { kind: 'manual'; ticksPerRow: number };

/**
 * What the chart asks the host to publish a footprint of its own bars for, sent to `set_chart_footprint`. The two
 * percentages travel as numbers, which the host's own request reader accepts.
 */
export interface ChartFootprintRequest {
  rowSize: ChartFootprintRowSize;
  /** The share of a bar's volume the value area covers, in percent: above 0, at most 100. */
  vaPercent: number;
  /** The percentage of opposite volume a row needs to count as an imbalance; above 0. */
  imbalancePercent: number;
}

/**
 * One price row of a bar's footprint: its row number, the price range it spans, the volume each side traded and the
 * number of trades each side took. Prices and volumes are the decimal strings trading-core serializes; the
 * chart-footprint adapter reads them into the numbers the renderer draws with.
 */
export interface ChartFootprintRow {
  /** The row's number: the ticks `row * ticksPerRow` up to the next row's, negative below price zero. */
  row: number;
  downPrice: string;
  upPrice: string;
  buyVolume: string;
  sellVolume: string;
  /**
   * The number of buy trades the row counted: one per tick of the bar the trade-only rule keeps, so a trade is a tick
   * and not a lot of volume.
   */
  buyTrades: number;
  /** The number of sell trades the row counted, by the same rule. */
  sellTrades: number;
  buyImbalance: boolean;
  sellImbalance: boolean;
}

/** One bar's footprint, as the host computes it from all of the bar's ticks. */
export interface BarFootprint {
  /** The bar's opening time, epoch milliseconds. */
  openMs: number;
  /** The bar's rows, lowest price first, contiguous from the lowest price it reached to the highest. */
  rows: ChartFootprintRow[];
  buyVolume: string;
  sellVolume: string;
  /** The number of buy trades the bar counted, the sum of its rows' buy trades. */
  buyTrades: number;
  /** The number of sell trades the bar counted, the sum of its rows' sell trades. */
  sellTrades: number;
  /** The row with the largest total volume, as a row number; null when the bar traded nothing. */
  poc: number | null;
  /** The highest row of the value area, as a row number. */
  vah: number | null;
  /** The lowest row of the value area, as a row number. */
  val: number | null;
  /** Whether the volumes are the lots MT5 reports, or the trades it counts when it reports no volume. */
  volume: 'real' | 'ticks';
}

/** Payload of `chart-footprint`: the loaded window's complete bars, oldest first. */
export interface ChartFootprintEvent {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  /** The row width the host resolved, in the symbol's ticks. */
  ticksPerRow: number;
  /** One footprint per bar whose ticks the host read whole; a bar it did not is not listed. */
  bars: BarFootprint[];
  /**
   * The opening time of the newest bar the host stopped reading inside, so the chart can say that
   * ticks before it are incomplete; null when every bar of the window was read whole.
   */
  incompleteBefore: number | null;
  /** The opening time of every bar the host stopped reading inside, ascending. */
  incomplete: number[];
}

/**
 * Payload of `chart-footprint-closed`: the bars a live or older draw of a tick, seconds or range chart finished,
 * oldest first; a finished bar without a footprint is left out. The host sends it only after the
 * `chart-footprint` window with the same rows, and right before the `chart-footprint-forming` event of the same draw.
 */
export interface ChartFootprintClosedEvent {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  /** The row width the host resolved, in the symbol's ticks. */
  ticksPerRow: number;
  /** One footprint per bar the draw finished; a bar it holds no footprint for is not listed. */
  bars: BarFootprint[];
}

/** Payload of `chart-footprint-forming`: the forming bar after each whole re-read of its ticks. */
export interface ChartFootprintFormingEvent {
  /** The open chart the event belongs to. */
  chartId?: string;
  symbol: string;
  timeframe: string;
  ticksPerRow: number;
  /** The forming bar's footprint; null while the host holds no whole ticks for it. */
  bar: BarFootprint | null;
}
