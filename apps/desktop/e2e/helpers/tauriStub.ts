import { expect, type Page } from '@playwright/test';
import {
  REQUIRED_MT5_VERSIONS,
  VERIFIED_MT5_VERSIONS_KEY,
} from '../../src/features/settings/setup/verifiedMt5Versions';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  Candle,
  ChartFootprintEvent,
  ChartFootprintFormingEvent,
  CommandUpdate,
  IndicatorTick,
} from '../../src/shared/bridge/types';
import { seedStoredValue } from './pageStorage';
import { STUB_NOW } from './stubClock';

/**
 * Deterministic in-page Tauri v2 stub for execution-flow E2E tests.
 *
 * `installTauriStub` runs via `page.addInitScript` BEFORE any app script loads
 * and provides every `@tauri-apps/api` seam this app touches:
 *
 *  - `window.__TAURI_INTERNALS__.invoke(cmd, args)` — scripted per-command
 *    responses (deep-cloned, no shared state), a full invocation log, and
 *    deterministic rejections via `failures` / unknown-command errors. The
 *    latter rejects instead of resolving `undefined`, but the app catches invoke
 *    rejections into its own error state — an unscripted command surfaces in a
 *    test only where that test asserts the command's UI effect.
 *  - `window.__TAURI_INTERNALS__.transformCallback/unregisterCallback` — the
 *    numeric callback registry behind `listen()`;
 *  - `window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener` — required by
 *    `@tauri-apps/api/event`'s `_unlisten` (StrictMode runs effect cleanups, so
 *    this path executes on every test load).
 *
 * Commands whose results the app consumes as bridge EVENTS are handled
 * reactively: the stub pushes the matching event synchronously with payloads
 * echoed from the request args, so the whole draft pipeline runs against the
 * camelCase shapes in `src/shared/bridge/types.ts`:
 *
 *  - `request_risk_preview`  → `risk-preview` event
 *  - `request_order_check`   → `order-check-result` event
 *  - `request_history`       → `market-snapshot` event (feeds the chart adapter), or
 *                              `history-unavailable` with `historyUnavailable`
 *  - `request_history_page`  → `history-page` event (lazy-loaded older candles)
 *  - `request_indicator_series` → `indicator-series` event with the recorded candles of that
 *                              timeframe, or `indicator-series-unavailable` after
 *                              `setIndicatorSeriesUnavailable`
 *  - `request_indicator_ticks`  → `indicator-ticks` event with the recorded ticks inside the
 *                              requested range, or `indicator-ticks-unavailable` after
 *                              `setIndicatorTicksUnavailable`
 *  - `show_chart_tick_bars`  → `chart-tick-bars` event with the newest pane of bars the recorded ticks build —
 *                              the `paneBars` bars the request names, a whole pane when it names none — at the
 *                              price basis the request names (`last` prices only the ticks that report a trade,
 *                              `bid` / null the bid, else the last), `request_older_chart_tick_bars` for a range
 *                              read one rebuilt series after paging older ticks back until it holds `olderBars`
 *                              bars more than it drew, or the page before them for other intervals, and
 *                              `stop_chart_tick_bars` answers null after forgetting the read. After the opening
 *                              draw, every `quote-update` reads the recorded ticks
 *                              the host has not taken yet and publishes the bars they changed, as the host does
 *                              per quote
 *  - `set_chart_footprint`   → answers null, records the call, and after an enable publishes the
 *                              `chartFootprintEvent` / `chartFootprintFormingEvent` a spec recorded
 *  - `search_symbols`        → `symbol-search-result` event, answered from `brokerSymbols`
 *
 * Tests push further bridge events (`execution-command-update`,
 * `execution-command-error`, …) with `pushEvent`/`pushCommandUpdate`, which
 * dispatch through the same listener registry `listen()` registered into.
 *
 * No real network or Tauri shell is ever involved.
 */

export interface TauriStubOptions {
  /**
   * Count of generated synthetic candles (default 10, which many E2E
   * assertions are pinned to). Same deterministic shape, walking back from
   * STUB_NOW; serves the default snapshot and every unrecorded history reply.
   */
  syntheticBars?: number;
  /** Command → JSON-serializable response; merged over the scripted defaults. */
  responses?: Record<string, unknown>;
  /** Command → message; `invoke(cmd)` rejects with `new Error(message)`. */
  failures?: Record<string, string>;
  /** Command → message; `invoke(cmd)` rejects with the bare string, as a Tauri command returning `Err(String)` does. */
  stringRejections?: Record<string, string>;
  /** Event names whose registration fails, after other listeners may succeed. */
  listenerFailures?: string[];
  /** Delay automatic market-snapshot replies to exercise overlapping selection requests. */
  historyDelayMs?: number;
  /** Answer every `request_history` with `history-unavailable` (the EA's synchronization timeout) instead of a snapshot. */
  historyUnavailable?: boolean;
  /** Real timeframe-specific timestamps for chart remapping regressions. */
  historyByTimeframe?: Record<string, Candle[]>;
  /** Optional metadata delivered alongside history, as in the real bridge. */
  symbolInfo?: BrokerSymbol;
  /**
   * The broker symbol list `search_symbols` answers from: a query returns the
   * symbols whose name contains it, case-insensitively, like the live bridge.
   * Unset, `search_symbols` resolves null and publishes no result.
   */
  brokerSymbols?: BrokerSymbol[];
  /**
   * Fields merged over the reactive `order-check-result` payload — e.g. a
   * failed check carrying the broker's own `comment`/`retcode`.
   */
  orderCheckResult?: Record<string, unknown>;
  /** Fields merged over the default `get_account_snapshot` (e.g. margin stop-out thresholds). */
  accountOverrides?: Record<string, unknown>;
  /** Delay the broker check event while the command itself resolves normally. */
  orderCheckDelayMs?: number;
  /**
   * Full older-history pages the stub serves before reporting the end of
   * history. Each `request_history_page` returns `pageBars` candles, and every
   * request after this many answers `complete: false` with no candles.
   */
  olderHistoryPages?: number;
  /** Candles per older-history page (default 10, as the deterministic window). */
  olderHistoryBars?: number;
  /**
   * Delay before the `history-page` event, overriding `historyDelayMs`. Lets a
   * test make a page land strictly after a selection change.
   */
  olderHistoryDelayMs?: number;
  /**
   * Recorded history per symbol+timeframe (ascending, full depth). A matching
   * request is served the way the bridge does: `request_history` answers the
   * latest `bars` candles, `request_history_page` the `bars` candles strictly
   * older than `beforeMs`, ending with `complete: false` and no candles once
   * the recording is exhausted. Unmatched requests keep the deterministic
   * synthetic behaviour. The FIRST entry is primary: it seeds the default
   * snapshot, the market session symbol/clock and the quote.
   */
  recordedHistory?: RecordedHistory[];
  /**
   * Recorded raw ticks per symbol, ascending, which `request_indicator_ticks`
   * answers from: the ticks inside the requested half-open range, oldest first,
   * `complete: false` once the page bound cut them. The chart's own tick bars are
   * grouped from the same recording, as the host groups them.
   */
  recordedTicks?: RecordedTicks[];
  /**
   * Bars the chart's tick read opens with, cutting its opening pane short of the pane the chart asked
   * for so a spec can watch the chart fill the rest with pages of its own. Unset, the opening fills the pane.
   */
  chartTickOpeningBars?: number;
  /** Advertise the negotiated `partialClose` capability in the default bridge status. */
  partialClose?: boolean;
  /** Operating system reported in the default app settings (default `linux`). */
  platform?: 'windows' | 'macos' | 'linux';
  /** Bars of the primary recording seeding `get_market_snapshot` (the configured history depth). */
  recordedSnapshotBars?: number;
  /** Holds `save_app_settings` open this long, to observe a dialog while it saves. */
  saveDelayMs?: number;
  /** Holds `install_to_mt5` open this long, to observe the buttons while the install runs. */
  installDelayMs?: number;
  /** Holds `restart_mt5_with_ea` open this long, to observe the buttons while MT5 reopens. */
  restartDelayMs?: number;
  /**
   * Drawings the backend already holds, keyed by `chartScopeKey(accountKey, symbol)` as an earlier
   * run of the app saved them. Written before the app loads; a reload in the same test keeps
   * whatever the app saved afterwards.
   */
  chartDrawings?: Record<string, unknown[]>;
  /**
   * Scopes whose saved file the backend cannot read: `load_chart_drawings` rejects for
   * them, the way a corrupt file does.
   */
  unreadableChartDrawings?: string[];
  /**
   * The saved chart groups the app starts from, as `load_chart_groups` answers them. Written before
   * the app loads; a reload in the same test keeps whatever the app saved afterwards. Unset, one
   * active group `stub-group` named null on the `single` layout with null sizes, the crosshair its
   * only sync switch, holding `STUB_CHART_ID` on the default template without selections.
   */
  chartGroups?: StubChartGroup[];
  /**
   * The saved watchlists the app starts from, keyed by the account key the frontend scopes with, as
   * `load_watchlists` answers them. Written before the app loads; a reload in the same test keeps
   * whatever the app saved afterwards. An account unset here starts on one empty active `Watchlist`.
   */
  watchlists?: Record<string, StubWatchlist[]>;
  /**
   * Chart setting overrides the backend already holds, keyed by `chartScopeKey(accountKey, symbol)`
   * as an earlier run of the app saved them. Written before the app loads; a reload in the
   * same test keeps whatever the app saved afterwards.
   */
  chartSettingOverrides?: Record<string, object>;
  /** The settings of every chart's template; unset, the model's defaults, so the exchange time zone. */
  chartTemplateSettings?: object;
  /**
   * The window footprint `set_chart_footprint` publishes after the chart turns it on: the payload of
   * `chart-footprint`, answered with the host's own bars as later renderer tests read them.
   */
  chartFootprintEvent?: ChartFootprintEvent;
  /**
   * The forming footprint `set_chart_footprint` publishes after the chart turns it on: the payload of
   * `chart-footprint-forming`.
   */
  chartFootprintFormingEvent?: ChartFootprintFormingEvent;
  /**
   * Leaves the MT5 file versions unverified, as a device whose last bridge check has not passed: its launch
   * then waits for the bridge's answer behind the loading screen. Unset, the device is seeded with the
   * versions this app requires, the way a device that passed that check carries them.
   */
  mt5VersionsUnverified?: boolean;
}

/** The symbol and timeframe one chart shows one account, as `load_chart_groups` carries it. */
export interface StubChartSelection {
  symbol: string;
  timeframe: string;
}

/** One chart of a saved group, as `load_chart_groups` carries it. */
export interface StubChartGroupChart {
  chartId: string;
  templateId: string;
  /** What the chart shows each account, keyed by the account key the frontend scopes with. */
  selections: Record<string, StubChartSelection>;
}

/** The switches a saved group syncs its charts on, as the wire carries them. */
export interface StubChartSync {
  symbol: boolean;
  interval: boolean;
  crosshair: boolean;
  time: boolean;
  dateRange: boolean;
}

/** One saved chart group, as `load_chart_groups` answers it and `readChartGroups` reads it. */
export interface StubChartGroup {
  groupId: string;
  /** The tab's name, or null for the symbol of the chart the group shows. */
  name: string | null;
  layoutId: string;
  /** The saved sizes of the layout's charts, or null for its even ones. */
  layoutSizes: object | null;
  sync: StubChartSync;
  activeChartId: string;
  isActive: boolean;
  charts: StubChartGroupChart[];
}

/** The chart the stub's saved groups hold, which is the one the app draws. */
export const STUB_CHART_ID = 'stub-chart';

/** Session key of the drawings the stub's backend holds, so a page reload keeps them. */
const STUB_CHART_DRAWINGS_KEY = '__stubChartDrawings';

/** Session key of the chart setting overrides the stub's backend holds, so a page reload keeps them. */
const STUB_CHART_SETTING_OVERRIDES_KEY = '__stubChartSettingOverrides';

/** Session key of the chart groups the stub's backend holds, so a page reload keeps them. */
const STUB_CHART_GROUPS_KEY = '__stubChartGroups';

/** Session key of the watchlists the stub's backend holds, so a page reload keeps them. */
const STUB_WATCHLISTS_KEY = '__stubWatchlists';

/** One row of a saved watchlist, as `load_watchlists` carries it. */
export type StubWatchlistEntry =
  { kind: 'symbol'; symbol: string } | { kind: 'section'; title: string; isCollapsed: boolean };

/** One saved watchlist, as `load_watchlists` answers it, per account key. */
export interface StubWatchlist {
  watchlistId: string;
  name: string;
  isActive: boolean;
  entries: StubWatchlistEntry[];
}

export interface RecordedHistory {
  symbol: string;
  timeframe: string;
  candles: Candle[];
  /** Delivered as `symbol-info` with this symbol's history (price digits etc.). */
  symbolInfo?: BrokerSymbol;
}

/** Raw ticks of one symbol, as `request_indicator_ticks` answers them. */
export interface RecordedTicks {
  symbol: string;
  /** Ascending by `timeMs`, the order the wire delivers them in. */
  ticks: IndicatorTick[];
}

export interface RecordedInvoke {
  cmd: string;
  args: Record<string, unknown>;
}

export { STUB_NOW };

/**
 * Starts the page's controllable clock at the current time and pauses it `aheadMs` later, so the
 * spec drives time with `runFor`. The page clock stays on the desktop's real date, apart from the
 * broker clock of `STUB_NOW`.
 */
export async function pausePageClockAhead(page: Page, aheadMs = 60_000): Promise<void> {
  const installedAt = Date.now();
  await page.clock.install({ time: installedAt });
  await page.clock.pauseAt(installedAt + aheadMs);
}

/** Five-minute bar length in milliseconds, the interval `windowCandles` uses. */
export const STUB_M5_INTERVAL_MS = 300_000;

/**
 * Deterministic window candles ending `endOffsetBars` intervals before the fixed
 * stub clock. `base` marks a timeframe's series, so a page wrongly merged into
 * the wrong selection shows up in the oldest bar's price.
 */
export function windowCandles(count: number, base = 1.085, endOffsetBars = 0): Candle[] {
  const lastOpen =
    Math.floor(STUB_NOW / STUB_M5_INTERVAL_MS) * STUB_M5_INTERVAL_MS - endOffsetBars * STUB_M5_INTERVAL_MS;
  return Array.from({ length: count }, (_, index) => ({
    timeMs: lastOpen - (count - 1 - index) * STUB_M5_INTERVAL_MS,
    open: base.toFixed(4),
    high: (base + 0.001).toFixed(4),
    low: (base - 0.001).toFixed(4),
    close: (base + 0.0005).toFixed(4),
    tickVolume: 120,
    spread: 2,
    realVolume: 120,
  }));
}

/** A live EURUSD quote at `timeMs`; `last` follows the bid. */
export const eurusdQuote = (timeMs: number, bid = '1.0852', ask = '1.0854') => ({
  symbol: 'EURUSD',
  timeMs,
  bid,
  ask,
  last: bid,
  volume: 10,
  volumeReal: '0',
  flags: 0,
});

/** The forming M5 bar the price-axis specs push, anchored at STUB_NOW. */
export const eurusdFormingBar = {
  timeMs: STUB_NOW,
  open: '1.0854',
  high: '1.0858',
  low: '1.0848',
  close: '1.0852',
  tickVolume: 130,
  spread: 2,
  realVolume: 130,
};

/**
 * Type-only view of the stub's Tauri global for `page.evaluate` callbacks that wrap
 * `invoke` (erased at compile time, so it is safe inside serialised page code).
 */
export type StubInternals = {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
};

/**
 * The contract figures a standard 5-digit FX instrument ships with: every fixture starts from
 * them, so a spec overrides only what its money math pins.
 */
export const SYMBOL_CONTRACT_FIGURES = {
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100000',
  tickValueProfit: '1.00000',
  tickValueLoss: '1.00000',
  tickValueCurrency: 'USD',
  volumeMin: '0.01',
  volumeMax: '100',
  volumeStep: '0.01',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 0,
  orderMode: 0,
  expirationMode: 0,
  tradeExecution: 0,
  tradeMode: 0,
};

/** A standard 5-digit FX instrument; `overrides` adjusts only what a spec cares about. */
export function brokerSymbolFixture(
  symbol: string,
  description: string,
  overrides: Partial<BrokerSymbol> = {},
): BrokerSymbol {
  return {
    symbol,
    description,
    digits: 5,
    ...SYMBOL_CONTRACT_FIGURES,
    currencyProfit: 'USD',
    currencyBase: 'USD',
    exchange: null,
    isin: null,
    calcMode: 0,
    sector: null,
    priceBasis: 'bid',
    ...overrides,
  };
}

/** Open EURUSD buy position; `overrides` carries the raw bridge fields a spec cares about (e.g. `volume_min`). */
export function openPositionFixture(overrides: Record<string, unknown> = {}) {
  return {
    ticket: '1001',
    positionId: '885001',
    symbol: 'EURUSD',
    timeMs: STUB_NOW,
    magic: 0,
    side: 'buy',
    volume: '1.00',
    priceOpen: '1.0840',
    priceCurrent: '1.0852',
    profit: '1.20',
    swap: '0.00',
    stopLoss: '1.0800',
    takeProfit: '1.0900',
    ...overrides,
  };
}

/**
 * The account the stub answers `get_account_snapshot` with, which a spec also seeds an
 * `account-snapshot` event with. Passed into the page rather than closed over, because the stub
 * function is serialized and cannot see module constants.
 */
export const STUB_ACCOUNT_SNAPSHOT: AccountSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  accountName: 'Demo Trader',
  accountTradeMode: 0,
  accountTradeModeName: 'demo',
  currency: 'USD',
  currencyDigits: 2,
  balance: '10000.00',
  equity: '10000.00',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
  marginCallLevel: '100.00',
  stopOutLevel: '50.00',
  marginLevelsMode: 0,
  marginLevelsUnit: 'percent',
};

/** camelCase payload of `execution-command-update` (shared/bridge/types.ts with the ids/timestamps optional). */
export type CommandUpdateInput = Omit<CommandUpdate, 'commandId' | 'updatedAtMs' | 'atUpdate'> &
  Partial<Pick<CommandUpdate, 'commandId' | 'updatedAtMs' | 'atUpdate'>>;

/** camelCase payload of `execution-command-error` (mirror of shared/bridge/types.ts). */
export interface CommandErrorInput {
  commandId?: string;
  code: string;
  message: string;
}

export async function installTauriStub(
  page: Pick<Page, 'addInitScript'>,
  options: TauriStubOptions = {},
): Promise<void> {
  // A normal test device has passed the bridge's version check, so its chart is uncovered at once; only a
  // device whose check has not passed yet starts without the versions this app requires.
  if (options.mt5VersionsUnverified !== true) {
    await seedStoredValue(page, VERIFIED_MT5_VERSIONS_KEY, JSON.stringify(REQUIRED_MT5_VERSIONS));
  }
  const stubArgument = {
    opts: options,
    now: STUB_NOW,
    stubChartId: STUB_CHART_ID,
    chartStorage: {
      drawings: STUB_CHART_DRAWINGS_KEY,
      settingOverrides: STUB_CHART_SETTING_OVERRIDES_KEY,
      groups: STUB_CHART_GROUPS_KEY,
      watchlists: STUB_WATCHLISTS_KEY,
    },
    accountSnapshot: STUB_ACCOUNT_SNAPSHOT,
  };
  await page.addInitScript(({ opts, now: NOW, stubChartId, chartStorage, accountSnapshot }: typeof stubArgument) => {
    const w = window as unknown as Record<string, unknown>;

    /** The most charts one saved group holds: one per pane of the widest layout, as the app's own bound. */
    const MAX_GROUP_CHARTS = 8;
    /** The id, layout and template the backend's own empty state starts a saved group from. */
    const DEFAULT_GROUP_ID = 'stub-group';
    const DEFAULT_GROUP_LAYOUT_ID = 'single';
    const DEFAULT_CHART_TEMPLATE_ID = 'default';
    /** What the chart group commands refuse with: an unsaved chart, a group no longer open, a full group. */
    const CHART_NOT_SAVED = 'This chart is no longer saved';
    const GROUP_NOT_OPEN = 'This chart group is no longer open';
    const GROUP_FULL = 'A chart group cannot hold more charts';
    /** What closing the active tab refuses with, and reordering a list that no longer names the open tabs. */
    const ACTIVE_TAB_CANNOT_CLOSE = 'The tab on screen cannot be closed';
    const STALE_TAB_ORDER = 'The tabs changed meanwhile, so their order was not saved';
    /** The first numbered id an id generator tries after the base id itself. */
    const FIRST_SUFFIXED_ID_NUMBER = 2;
    /** What `show_charts` refuses an open list with: a repeated chart, a count out of bounds. */
    const CHART_LISTED_TWICE = 'a chart is listed twice';
    const OPEN_CHARTS_COUNT = 'between 1 and 8 charts can be open';
    /** The chart `show_charts` makes active has to be one of the charts it lists. */
    const ACTIVE_CHART_NOT_OPEN = 'the active chart is not open';
    /** What `take_over_closed_chart_work` refuses a chart no open group holds with. */
    const TAKE_OVER_CHART_NOT_OPEN = 'Chart is not open';
    /** The fields `save_chart_group` replaces on the group it names; the `groupId` only names it. */
    const SAVED_GROUP_FIELDS = ['name', 'layoutId', 'layoutSizes', 'sync', 'activeChartId'];
    /** The chart group commands, answered from the page's own store. */
    const CHART_GROUP_COMMANDS = [
      'load_chart_groups',
      'save_chart_selection',
      'save_chart_group',
      'create_chart',
      'show_charts',
      'create_chart_group',
      'activate_chart_group',
      'reorder_chart_groups',
      'close_chart_group',
      'close_chart',
      'take_over_closed_chart_work',
    ];
    /** The chart bar cache commands, answered from the page's own store. */
    const CACHED_BARS_COMMANDS = ['load_cached_bars', 'save_cached_bars'];
    /** The storage key the chart bar cache is kept under, beside the saved chart groups. */
    const CACHED_BARS_STORAGE_KEY = `${chartStorage.groups}-cached-bars`;
    /** The storage key the closed chart groups are kept under, beside the saved chart groups. */
    const CLOSED_GROUPS_STORAGE_KEY = `${chartStorage.groups}-closed`;
    /** The watchlist commands, answered from the page's own store. */
    const WATCHLIST_COMMANDS = [
      'load_watchlists',
      'create_watchlist',
      'rename_watchlist',
      'activate_watchlist',
      'delete_watchlist',
      'save_watchlist_entries',
    ];
    /** The id the backend's own empty state starts an account's watchlists from. */
    const DEFAULT_WATCHLIST_ID = 'watchlist-1';
    /** The name the backend gives the one empty list an account starts with. */
    const DEFAULT_WATCHLIST_NAME = 'Watchlist';
    /** What the watchlist commands refuse with: a list that is gone, and the last list of an account. */
    const WATCHLIST_NOT_SAVED = 'This watchlist is no longer saved';
    const LAST_WATCHLIST_UNDELETABLE = 'The last watchlist cannot be deleted';

    // A test seeds the drawings an earlier run saved. Filling only an empty store
    // keeps a reload in the same test on what the app has saved since.
    if (opts.chartDrawings && sessionStorage.getItem(chartStorage.drawings) === null) {
      sessionStorage.setItem(chartStorage.drawings, JSON.stringify(opts.chartDrawings));
    }
    // The chart setting overrides follow the same rule: seeded once, then whatever the app saves.
    if (opts.chartSettingOverrides && sessionStorage.getItem(chartStorage.settingOverrides) === null) {
      sessionStorage.setItem(chartStorage.settingOverrides, JSON.stringify(opts.chartSettingOverrides));
    }
    // The saved chart groups follow it too: the groups a test names, else the empty backend's own,
    // and from then on whatever the app saves.
    if (sessionStorage.getItem(chartStorage.groups) === null) {
      sessionStorage.setItem(chartStorage.groups, JSON.stringify(opts.chartGroups ?? defaultStubChartGroups()));
    }
    // The saved watchlists are seeded once the same way: the lists a test names, then whatever the app saves.
    if (opts.watchlists && sessionStorage.getItem(chartStorage.watchlists) === null) {
      sessionStorage.setItem(chartStorage.watchlists, JSON.stringify(opts.watchlists));
    }

    const safety = {
      journalState: 'ready',
      commandCount: 3,
      dispatchEnabled: true,
      message: 'Owner-approved dispatch is active for this session.',
    };

    // Deterministic, valid candles (finite OHLC, high >= low, volume >= 0).
    // Base price PER SYMBOL so tests can see stale data/scales after a symbol
    // switch — EURUSD keeps the exact 1.085 series every existing assertion
    // is pinned to.
    const candleAt = (symbol: unknown, i: number, timeMs: number): Record<string, unknown> => {
      const nasdaq = symbol === 'NAS100';
      const base = nasdaq ? 30432 : 1.085;
      const amplitude = nasdaq ? 4 : 0.0004;
      const digits = nasdaq ? 2 : 4;
      const open = base + Math.sin(i) * amplitude;
      return {
        timeMs,
        open: open.toFixed(digits),
        high: (open + amplitude * 1.75).toFixed(digits),
        low: (open - amplitude * 1.75).toFixed(digits),
        close: (open + amplitude * 0.5).toFixed(digits),
        tickVolume: 120 + i,
        spread: 8,
        realVolume: 120 + i,
      };
    };
    const candlesFor = (symbol: unknown): Array<Record<string, unknown>> => {
      const out: Array<Record<string, unknown>> = [];
      const count = opts.syntheticBars ?? 10;
      for (let i = 0; i < count; i += 1) {
        out.push(candleAt(symbol, i, NOW - (count - i) * 300_000));
      }
      return out;
    };
    const candles = candlesFor('EURUSD');

    /**
     * Older candles for one page: the same deterministic shape walking back from
     * the caller's anchor, so a prepended page is distinguishable from the
     * window by its timestamps alone.
     */
    const olderCandlesFor = (symbol: unknown, beforeMs: number, count: number): unknown[] => {
      const out: Array<Record<string, unknown>> = [];
      for (let i = count; i >= 1; i -= 1) {
        out.push(candleAt(symbol, i, beforeMs - i * 300_000));
      }
      return out;
    };
    /** The host sends its candles with MT5's snake_case fields, unlike the event around them. */
    function wireCandleOf(candle: Candle): Record<string, unknown> {
      return {
        time_ms: candle.timeMs,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        tick_volume: candle.tickVolume,
        spread: candle.spread,
        real_volume: candle.realVolume,
      };
    }
    /** Pages already served, per symbol+timeframe, so exhaustion is reachable. */
    const pagesServed = new Map<string, number>();

    const recorded = (symbol: unknown, timeframe: unknown) =>
      opts.recordedHistory?.find((r) => r.symbol === symbol && r.timeframe === timeframe);
    const primary = opts.recordedHistory?.[0];
    const primaryLast = primary?.candles.at(-1);

    /** The one installation the stub machine reports, at the MetaQuotes default folder. */
    const defaultInstallations = [
      {
        terminalPath: 'C:\\Program Files\\MetaTrader 5\\terminal64.exe',
        label: 'MetaTrader 5',
        configured: false,
        dataFolders: [
          {
            mql5Path: '/mt5/drive_c/Program Files/MetaTrader 5/MQL5',
            layout: 'portable',
            expertAdvisorInstalled: true,
          },
        ],
      },
    ];

    const responses: Record<string, unknown> = {
      get_app_settings: {
        mt5BridgeSettings: {
          token: 'demo-settings-token',
          address: '127.0.0.1:8765',
          // Mirrors config/bridge.json's default; kept literal so the stub does not
          // inherit the value it is supposed to stand in for.
          maxFrameBytes: 8388608,
          tradingEnabled: false,
          autoStartMt5: false,
          terminalPath: '',
          winePrefix: '',
          wineBinary: '',
          configPath: '',
        },
        configured: true,
        firstLaunch: false,
        platform: 'linux',
        overriddenKeys: [],
        detectedFields: [],
        configurationError: null,
      },
      save_app_settings: 'reactive',
      get_tick_store_brokers: [],
      clear_tick_store: 'reactive',
      clear_broker_ticks: 'reactive',
      get_tick_store_limit: null,
      set_tick_store_limit: 'reactive',
      get_bridge_status: {
        state: 'connected',
        protocolVersion: '2.1',
        supportedTimeframes: [
          'M1',
          'M2',
          'M3',
          'M4',
          'M5',
          'M6',
          'M10',
          'M12',
          'M15',
          'M20',
          'M30',
          'H1',
          'H2',
          'H3',
          'H4',
          'H6',
          'H8',
          'H12',
          'D1',
          'W1',
          'MN1',
        ],
        terminal: 'MetaTrader 5 (demo)',
        account: '50123456',
        server: 'Broker-Demo',
        lastHeartbeat: NOW,
        tradingEnabled: true,
        message: 'Bridge connected — market data is flowing.',
        marketSession: { symbol: 'EURUSD', isOpen: true, tradeMode: 4, serverTimeMs: NOW },
        // Literal: this function is serialized into the page and cannot see module constants.
        brokerUtcOffsetMinutes: 180,
      },
      get_market_snapshot: { symbol: 'EURUSD', timeframe: 'M5', complete: true, candles },
      // No auto-fill race: a fixed quote seeds Entry deterministically (market
      // ticket follows the quote — the price row is disabled for market orders).
      get_quote_snapshot: {
        symbol: 'EURUSD',
        timeMs: NOW,
        bid: '1.0846',
        ask: '1.0850',
        last: '1.0848',
        volume: 10,
        volumeReal: '0',
        flags: 0,
      },
      get_account_snapshot: { ...accountSnapshot, ...opts.accountOverrides },
      get_portfolio_snapshot: { accountLogin: '50123456', capturedAtMs: NOW, positions: [], orders: [] },
      get_execution_safety_status: safety,
      get_reconciliation_status: {
        state: 'complete',
        requestId: 'req-0001',
        snapshotId: 'snap-0001',
        accountLogin: '50123456',
        brokerServer: 'Broker-Demo',
        capturedAtMs: NOW,
        historyFromMs: NOW - 600_000,
        historyToMs: NOW,
        sequenceBefore: 1,
        sequenceAfter: 1,
        positionCount: 0,
        activeOrderCount: 0,
        historyOrderCount: 0,
        historyDealCount: 0,
        message: null,
      },
      get_execution_recovery_snapshot: { safety, entries: [] },
      get_mt5_backend_status: {
        running: true,
        terminalProcess: 'running',
        configured: true,
        autoStartEnabled: false,
      },
      get_execution_queue_status: { pending: 0, inFlight: null, dispatchEnabled: true },
      'plugin:window|is_maximized': false,
      'plugin:window|is_fullscreen': false,
      'plugin:window|minimize': null,
      'plugin:window|toggle_maximize': null,
      'plugin:window|close': null,
      'plugin:window|start_dragging': null,
      'plugin:window|internal_toggle_maximize': null,
      'plugin:window|set_theme': null,
      'plugin:window|theme': null,
      'plugin:window|set_background_color': null,
      search_symbols: opts.brokerSymbols ? 'reactive' : null,
      request_tick_profile: null,
      cancel_tick_profile: null,
      release_live_tick_profile: null,
      start_mt5_backend: null,
      stop_mt5_backend: null,
      // Setup guide: one portable installation on this machine, the folder its picker
      // starts in, and a clean report for installing both bundled files. A test
      // overrides any of them to script a machine with no MT5, a non-default folder,
      // several data folders, or a compile failure.
      list_mt5_installations: defaultInstallations,
      choose_mt5_installation: defaultInstallations,
      mt5_picker_start_folder: 'C:\\Program Files',
      install_to_mt5: {
        files: [
          {
            file: 'expertAdvisor',
            path: '/mt5/drive_c/Program Files/MetaTrader 5/MQL5/Experts/Advisors/BetterChartsBridge.mq5',
            outcome: 'updated',
            compiled: { errors: 0, warnings: 0, messages: [] },
          },
          {
            file: 'historyReader',
            path: '/mt5/drive_c/Program Files/MetaTrader 5/MQL5/Experts/Advisors/BetterChartsHistoryReader.mq5',
            outcome: 'installed',
            compiled: { errors: 0, warnings: 0, messages: [] },
          },
        ],
      },
      // The terminal always starts again on the scripted machine; a test scripts a
      // refused restart through `failures` instead.
      restart_mt5_with_ea: { restarted: true },
      submit_order: null,
      close_position: 'reactive',
      cancel_order: null,
      // Not reachable from the UI yet (draft card is chart-event-only), but
      // scripted so the command inventory stays complete.
      modify_order: null,
      // Chart type bars: a page that never picks a chart type asks for none, and a test that needs
      // bricks or lines scripts its own through `responses`.
      compute_chart_type_bars: [],
      // The saved chart groups: the tabs, their charts and each chart's selection, answered from the
      // page's own store so a reload keeps what the app saved.
      load_chart_groups: 'reactive',
      save_chart_selection: 'reactive',
      save_chart_group: 'reactive',
      create_chart: 'reactive',
      show_charts: 'reactive',
      create_chart_group: 'reactive',
      activate_chart_group: 'reactive',
      reorder_chart_groups: 'reactive',
      close_chart_group: 'reactive',
      close_chart: 'reactive',
      take_over_closed_chart_work: 'reactive',
      // The chart's cached bars: one entry per chart and account, answered from the page's own store so a
      // reopened chart starts on the bars it saved.
      load_cached_bars: 'reactive',
      save_cached_bars: 'reactive',
      // The account's watchlists: its lists and their rows, answered from the page's own store so a reload in
      // the same test keeps what the app saved.
      load_watchlists: 'reactive',
      create_watchlist: 'reactive',
      rename_watchlist: 'reactive',
      activate_watchlist: 'reactive',
      delete_watchlist: 'reactive',
      save_watchlist_entries: 'reactive',
      // The quote feed of the list the panel shows: the stub records the request, the spec pushes its quotes.
      watch_quotes: null,
      // Event-result commands: resolve the invoke AND push the matching event.
      project_risk_preview: null,
      request_risk_preview: 'reactive',
      request_order_check: 'reactive',
      request_history: 'reactive',
      request_history_page: 'reactive',
      // The chart footprint: the host records the request and, once on, publishes what its tick read
      // holds; the stub replays the payloads a spec recorded.
      set_chart_footprint: 'reactive',
      request_indicator_series: 'reactive',
      request_indicator_ticks: 'reactive',
      // The chart's tick read: the host groups the recorded ticks itself and publishes only the bars.
      show_chart_tick_bars: 'reactive',
      request_older_chart_tick_bars: 'reactive',
      stop_chart_tick_bars: null,
      show_mouse_pointer: null,
      ...opts.responses,
    };
    if (primary && primaryLast) {
      // Recorded data is far from the fixed stub clock; align session and quote with it.
      const status = responses.get_bridge_status as { marketSession: Record<string, unknown> };
      status.marketSession = { ...status.marketSession, symbol: primary.symbol, serverTimeMs: primaryLast.timeMs };
      responses.get_market_snapshot = {
        symbol: primary.symbol,
        timeframe: primary.timeframe,
        complete: true,
        candles: primary.candles.slice(-(opts.recordedSnapshotBars ?? primary.candles.length)),
      };
      responses.get_quote_snapshot = {
        ...(responses.get_quote_snapshot as Record<string, unknown>),
        symbol: primary.symbol,
        timeMs: primaryLast.timeMs,
        bid: primaryLast.close,
        ask: primaryLast.close,
        last: primaryLast.close,
      };
    }
    if (opts.partialClose !== undefined) {
      responses.get_bridge_status = { ...(responses.get_bridge_status as object), partialClose: opts.partialClose };
    }
    if (opts.platform !== undefined) {
      responses.get_app_settings = { ...(responses.get_app_settings as object), platform: opts.platform };
    }
    const failures: Record<string, string> = { ...opts.failures };
    const stringRejections: Record<string, string> = { ...opts.stringRejections };
    /** Commands a test holds open, to observe the UI they block. */
    const delays: Record<string, number | undefined> = {
      save_app_settings: opts.saveDelayMs,
      install_to_mt5: opts.installDelayMs,
      restart_mt5_with_ea: opts.restartDelayMs,
    };

    const callbacks = new Map<number, (data: unknown) => unknown>();
    const listeners = new Map<string, number[]>();
    const invocations: Array<{ cmd: string; args: Record<string, unknown> }> = [];
    let nextCallbackId = 1;
    /** Counts the command ids the reactive `close_position` answers, so each close is a command of its own. */
    let closeSeq = 0;
    /** Switched by a test that wants the series route to answer `indicator-series-unavailable`. */
    let indicatorSeriesUnavailable = false;
    /** Switched by a test that wants the tick route to answer `indicator-ticks-unavailable`. */
    let indicatorTicksUnavailable = false;
    /**
     * The id of the newest `search_symbols`: the bridge holds one search, so a query arriving
     * before it is answered replaces it and only the newest answers. Its answer is posted through
     * a MessageChannel task rather than a timer, because a spec that pauses the page clock
     * (`page.clock`) holds every timer and would never see its search answered, while the channel
     * posts through as it always does.
     */
    let newestSymbolSearch = 0;

    /** One stored JSON map of the page's own backend state, empty when nothing was written yet. */
    function storedBy(key: string): Record<string, unknown> {
      const raw = sessionStorage.getItem(key);
      if (raw === null) {
        return {};
      }
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch (error) {
        if (!(error instanceof SyntaxError)) {
          throw error;
        }
        return {};
      }
    }

    /** The drawings the stub's backend holds right now, keyed by chart, account and symbol. */
    function storedChartDrawings(): Record<string, unknown[]> {
      return storedBy(chartStorage.drawings) as Record<string, unknown[]>;
    }

    /** The chart setting overrides the stub's backend holds right now, keyed the same way. */
    function storedChartSettings(): Record<string, unknown> {
      return storedBy(chartStorage.settingOverrides);
    }

    // ---- the chart bar cache: one entry per chart and account, ready for a reopened chart ----

    /** The cached bars the stub's backend holds right now, keyed by chart and account. */
    function cachedBarsInStore(): Record<string, StubCachedBars> {
      return storedBy(CACHED_BARS_STORAGE_KEY) as Record<string, StubCachedBars>;
    }

    /** Writes the cached bars back, so a reload in the same test keeps what the app saved. */
    function storeCachedBars(cachedBars: Record<string, StubCachedBars>): void {
      sessionStorage.setItem(CACHED_BARS_STORAGE_KEY, JSON.stringify(cachedBars));
    }

    /** The key one chart's cached bars sit under: its chart and its account, kept apart by a newline. */
    function cachedBarsKeyOf(args: Record<string, unknown>): string {
      return `${String(args.chartId)}\n${String(args.accountKey)}`;
    }

    /** Keeps the bars `save_cached_bars` was given under the chart and account it names. */
    function saveCachedBars(args: Record<string, unknown>): void {
      const cachedBars = cachedBarsInStore();
      cachedBars[cachedBarsKeyOf(args)] = {
        symbol: String(args.symbol),
        interval: String(args.interval),
        bars: Array.isArray(args.bars) ? args.bars : [],
      };
      storeCachedBars(cachedBars);
    }

    /** The bars saved for a chart and account while they match `symbol` and `interval`, else null. */
    function loadCachedBars(args: Record<string, unknown>): unknown[] | null {
      const cached = cachedBarsInStore()[cachedBarsKeyOf(args)];
      if (cached === undefined) {
        return null;
      }
      if (cached.symbol !== String(args.symbol) || cached.interval !== String(args.interval)) {
        return null;
      }
      return cached.bars;
    }

    /** Drops the cached bars of every chart in `chartIds`, once their group closes. */
    function forgetCachedBarsOf(chartIds: readonly string[]): void {
      const cachedBars = cachedBarsInStore();
      const closingChartIds = new Set(chartIds);
      for (const key of Object.keys(cachedBars)) {
        if (closingChartIds.has(key.split('\n')[0])) {
          delete cachedBars[key];
        }
      }
      storeCachedBars(cachedBars);
    }

    /** The chart bar cache commands, answered from the page's own store as the app's backend answers them. */
    function runCachedBars(cmd: string, args: Record<string, unknown>): unknown {
      if (cmd === 'load_cached_bars') {
        return loadCachedBars(args);
      }
      saveCachedBars(args);
      return null;
    }

    // ---- the saved chart groups: the tabs, their charts and each chart's selection ----

    /** The sync switches a group starts with: the crosshair its only one. */
    function crosshairOnlySync(): StubChartSync {
      return { symbol: false, interval: false, crosshair: true, time: false, dateRange: false };
    }

    /** One chart on the default template with no selections, as the backend creates a chart. */
    function newStubChart(chartId: string): StubChartGroupChart {
      return { chartId, templateId: DEFAULT_CHART_TEMPLATE_ID, selections: {} };
    }

    /** An active group on the single layout with one chart, the crosshair its only sync. */
    function activeSingleChartGroup(groupId: string, chartId: string): StubChartGroup {
      return {
        groupId,
        name: null,
        layoutId: DEFAULT_GROUP_LAYOUT_ID,
        layoutSizes: null,
        sync: crosshairOnlySync(),
        activeChartId: chartId,
        isActive: true,
        charts: [newStubChart(chartId)],
      };
    }

    /** The groups of a backend with nothing saved: one active tab, its single chart, the crosshair its only sync. */
    function defaultStubChartGroups(): StubChartGroup[] {
      return [activeSingleChartGroup(DEFAULT_GROUP_ID, stubChartId)];
    }

    /** The saved chart groups the stub's backend holds right now, as `load_chart_groups` answers them. */
    function groupsInStore(): StubChartGroup[] {
      const raw = sessionStorage.getItem(chartStorage.groups);
      return raw === null ? defaultStubChartGroups() : (JSON.parse(raw) as StubChartGroup[]);
    }

    /** Writes the saved chart groups back, so a reload in the same test keeps what the app saved. */
    function storeGroups(groups: StubChartGroup[]): void {
      sessionStorage.setItem(chartStorage.groups, JSON.stringify(groups));
    }

    /** The closed chart groups the stub's backend holds right now, oldest close first. */
    function closedGroupsInStore(): StubChartGroup[] {
      const raw = sessionStorage.getItem(CLOSED_GROUPS_STORAGE_KEY);
      return raw === null ? [] : (JSON.parse(raw) as StubChartGroup[]);
    }

    /** Writes the closed chart groups back, so a later take-over keeps their ids and charts. */
    function storeClosedGroups(groups: StubChartGroup[]): void {
      sessionStorage.setItem(CLOSED_GROUPS_STORAGE_KEY, JSON.stringify(groups));
    }

    /** The group `groupId` names, or a refusal for one the app no longer has open. */
    function groupOf(groups: StubChartGroup[], groupId: unknown): StubChartGroup {
      const group = groups.find((entry) => entry.groupId === String(groupId));
      if (group === undefined) {
        throw new Error(GROUP_NOT_OPEN);
      }
      return group;
    }

    /** Replaces the fields `save_chart_group` was given on the group it names, the rest as saved. */
    function saveChartGroup(args: Record<string, unknown>): void {
      const groups = groupsInStore();
      const group = groupOf(groups, args.groupId);
      for (const field of SAVED_GROUP_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(args, field)) {
          Object.assign(group, { [field]: args[field] });
        }
      }
      storeGroups(groups);
    }

    /** Saves one chart's symbol and timeframe for one account, refusing a chart no group holds. */
    function saveChartSelection(args: Record<string, unknown>): void {
      const chartId = String(args.chartId);
      const groups = groupsInStore();
      const chart = groups.flatMap((group) => group.charts).find((entry) => entry.chartId === chartId);
      if (chart === undefined) {
        throw new Error(CHART_NOT_SAVED);
      }
      chart.selections[String(args.accountKey)] = { symbol: String(args.symbol), timeframe: String(args.timeframe) };
      storeGroups(groups);
    }

    /** The first numbered id for `prefix` that `used` does not hold, after the base id itself. */
    function firstUnusedNumberedId(prefix: string, used: ReadonlySet<string>): string {
      let number = FIRST_SUFFIXED_ID_NUMBER;
      while (used.has(`${prefix}-${number}`)) {
        number += 1;
      }
      return `${prefix}-${number}`;
    }

    /** The first id that no open or closed chart uses: a chart id stays unique across every group. */
    function unusedChartId(groups: StubChartGroup[]): string {
      const used = new Set(
        [...groups, ...closedGroupsInStore()].flatMap((group) => group.charts.map((chart) => chart.chartId)),
      );
      return firstUnusedNumberedId(stubChartId, used);
    }

    /** The first id no open or closed group uses, so a new tab or chart never repeats one. */
    function unusedGroupId(groups: StubChartGroup[]): string {
      const used = new Set([...groups, ...closedGroupsInStore()].map((group) => group.groupId));
      return firstUnusedNumberedId(DEFAULT_GROUP_ID, used);
    }

    /** Appends a chart on the default template to one group, refusing a group that already holds its full set. */
    function createGroupChart(args: Record<string, unknown>): StubChartGroupChart {
      const groups = groupsInStore();
      const group = groupOf(groups, args.groupId);
      if (group.charts.length >= MAX_GROUP_CHARTS) {
        throw new Error(GROUP_FULL);
      }
      const chart = newStubChart(unusedChartId(groups));
      group.charts.push(chart);
      storeGroups(groups);
      return chart;
    }

    /** Appends an active group on the single layout with one chart, making it the only active tab. */
    function createChartGroup(): StubChartGroup {
      const groups = groupsInStore();
      const group = activeSingleChartGroup(unusedGroupId(groups), unusedChartId(groups));
      for (const saved of groups) {
        saved.isActive = false;
      }
      groups.push(group);
      storeGroups(groups);
      return group;
    }

    /** Makes one open group the only active tab, refusing a group no longer open. */
    function activateChartGroup(args: Record<string, unknown>): void {
      const groups = groupsInStore();
      const active = groupOf(groups, args.groupId);
      for (const group of groups) {
        group.isActive = group === active;
      }
      storeGroups(groups);
    }

    /** Reorders the open groups as `groupIds` lists them, refusing a list that is not every open group once. */
    function reorderChartGroups(args: Record<string, unknown>): void {
      const groups = groupsInStore();
      const groupIds = Array.isArray(args.groupIds) ? args.groupIds.map((groupId) => String(groupId)) : [];
      const openIds = new Set(groups.map((group) => group.groupId));
      const listsEveryOpenGroupOnce =
        groupIds.length === openIds.size &&
        new Set(groupIds).size === groupIds.length &&
        groupIds.every((groupId) => openIds.has(groupId));
      if (!listsEveryOpenGroupOnce) {
        throw new Error(STALE_TAB_ORDER);
      }
      storeGroups(groupIds.map((groupId) => groupOf(groups, groupId)));
    }

    /** Closes one open group, keeping it for a take-over, refusing the active tab and a group no longer open. */
    function closeChartGroup(args: Record<string, unknown>): void {
      const groups = groupsInStore();
      const closing = groupOf(groups, args.groupId);
      if (closing.isActive) {
        throw new Error(ACTIVE_TAB_CANNOT_CLOSE);
      }
      storeGroups(groups.filter((group) => group !== closing));
      storeClosedGroups([...closedGroupsInStore(), closing]);
      forgetCachedBarsOf(closing.charts.map((chart) => chart.chartId));
    }

    /** Moves one chart out of an open group into a closed tombstone group, keeping its saved work. */
    function closeGroupChart(args: Record<string, unknown>): void {
      const groups = groupsInStore();
      const group = groupOf(groups, args.groupId);
      const chartIndex = group.charts.findIndex((chart) => chart.chartId === String(args.chartId));
      if (chartIndex < 0) {
        throw new Error(CHART_NOT_SAVED);
      }
      if (group.charts.length < 2) {
        throw new Error('The last chart of a tab cannot be closed');
      }
      const [closedChart] = group.charts.splice(chartIndex, 1);
      if (group.activeChartId === closedChart.chartId) {
        group.activeChartId = group.charts[Math.min(chartIndex, group.charts.length - 1)].chartId;
      }
      storeGroups(groups);
      storeClosedGroups([
        ...closedGroupsInStore(),
        {
          ...group,
          groupId: unusedGroupId(groups),
          isActive: false,
          activeChartId: closedChart.chartId,
          charts: [closedChart],
        },
      ]);
      forgetCachedBarsOf([closedChart.chartId]);
    }

    /** The open charts `show_charts` lists, refusing a list the app's own backend refuses, and changes none. */
    function showOpenCharts(args: Record<string, unknown>): void {
      const raw = args.chartIds;
      const chartIds = Array.isArray(raw) ? raw.map((chartId) => String(chartId)) : [];
      if (chartIds.length === 0 || chartIds.length > MAX_GROUP_CHARTS) {
        throw new Error(OPEN_CHARTS_COUNT);
      }
      if (new Set(chartIds).size !== chartIds.length) {
        throw new Error(CHART_LISTED_TWICE);
      }
      if (!chartIds.includes(String(args.activeChartId))) {
        throw new Error(ACTIVE_CHART_NOT_OPEN);
      }
    }

    /** The scope key of one chart id under the account and symbol `args` names. */
    function scopeKeyOfChart(chartId: string, args: Record<string, unknown>): string {
      return chartScopeKeyOf({ chartId, accountKey: args.accountKey, symbol: args.symbol });
    }

    /** Whether one stored drawing list or setting-override map holds at least one entry. */
    function holdsStoredEntry(entry: unknown): boolean {
      return entry !== undefined && entry !== null && Object.keys(entry as object).length > 0;
    }

    /** Whether one scope holds a drawing or a setting override, which a take-over must leave untouched. */
    function scopeHoldsChartWork(
      drawings: Record<string, unknown>,
      settings: Record<string, unknown>,
      scopeKey: string,
    ): boolean {
      return holdsStoredEntry(drawings[scopeKey]) || holdsStoredEntry(settings[scopeKey]);
    }

    /** The charts of one closed group in take-over order: its active chart first, then the rest by position. */
    function chartsInTakeOverOrder(group: StubChartGroup): StubChartGroupChart[] {
      const activeChart = group.charts.find((chart) => chart.chartId === group.activeChartId);
      if (activeChart === undefined) {
        return group.charts;
      }
      return [activeChart, ...group.charts.filter((chart) => chart !== activeChart)];
    }

    /** The chart of the most recently closed group holding work for the scope, or undefined when none holds any. */
    function newestClosedChartWithWork(
      args: Record<string, unknown>,
      drawings: Record<string, unknown>,
      settings: Record<string, unknown>,
    ): StubChartGroupChart | undefined {
      for (const group of [...closedGroupsInStore()].reverse()) {
        const holdingChart = chartsInTakeOverOrder(group).find((chart) =>
          scopeHoldsChartWork(drawings, settings, scopeKeyOfChart(chart.chartId, args)),
        );
        if (holdingChart !== undefined) {
          return holdingChart;
        }
      }
      return undefined;
    }

    /** Moves the stored entry of `fromKey` onto `toKey` in one store, saving it once a non-empty entry moves. */
    function moveChartWorkEntry(
      store: Record<string, unknown>,
      storageKey: string,
      fromKey: string,
      toKey: string,
    ): void {
      const entry = store[fromKey];
      if (!holdsStoredEntry(entry)) {
        return;
      }
      store[toKey] = entry;
      delete store[fromKey];
      sessionStorage.setItem(storageKey, JSON.stringify(store));
    }

    /**
     * Moves the saved work of the newest closed chart holding some onto the open chart `args` names, answering
     * false while that chart holds work already or no closed chart holds any, refusing a chart no open group holds.
     */
    function takeOverClosedChartWork(args: Record<string, unknown>): boolean {
      const chartId = String(args.chartId);
      const chartIsOpen = groupsInStore().some((group) => group.charts.some((chart) => chart.chartId === chartId));
      if (!chartIsOpen) {
        throw new Error(TAKE_OVER_CHART_NOT_OPEN);
      }
      const targetKey = chartScopeKeyOf(args);
      const drawings = storedChartDrawings();
      const settings = storedChartSettings();
      if (scopeHoldsChartWork(drawings, settings, targetKey)) {
        return false;
      }
      const sourceChart = newestClosedChartWithWork(args, drawings, settings);
      if (sourceChart === undefined) {
        return false;
      }
      const sourceKey = scopeKeyOfChart(sourceChart.chartId, args);
      moveChartWorkEntry(drawings, chartStorage.drawings, sourceKey, targetKey);
      moveChartWorkEntry(settings, chartStorage.settingOverrides, sourceKey, targetKey);
      return true;
    }

    /** The chart group commands, answered from the page's own store as the app's backend answers them. */
    function runChartGroups(cmd: string, args: Record<string, unknown>): unknown {
      if (cmd === 'load_chart_groups') {
        return groupsInStore();
      }
      if (cmd === 'save_chart_selection') {
        saveChartSelection(args);
        return null;
      }
      if (cmd === 'save_chart_group') {
        saveChartGroup(args);
        return null;
      }
      if (cmd === 'show_charts') {
        showOpenCharts(args);
        return null;
      }
      if (cmd === 'create_chart_group') {
        return createChartGroup();
      }
      if (cmd === 'activate_chart_group') {
        activateChartGroup(args);
        return null;
      }
      if (cmd === 'reorder_chart_groups') {
        reorderChartGroups(args);
        return null;
      }
      if (cmd === 'close_chart_group') {
        closeChartGroup(args);
        return null;
      }
      if (cmd === 'close_chart') {
        closeGroupChart(args);
        return null;
      }
      if (cmd === 'take_over_closed_chart_work') {
        return takeOverClosedChartWork(args);
      }
      return createGroupChart(args);
    }

    /** The chart, account and symbol the chart commands address, kept apart. */
    function chartScopeKeyOf(args: Record<string, unknown>): string {
      return `${String(args.chartId)}\n${String(args.accountKey)}\n${String(args.symbol)}`;
    }

    /** The chart a chart command names, or undefined when it names none. */
    function chartIdValueOf(rawChartId: unknown): string | undefined {
      if (rawChartId === undefined || rawChartId === null || rawChartId === '') {
        return undefined;
      }
      return String(rawChartId);
    }

    /** The chart an answer belongs to: absent when its command named none, so that answer stays as it was. */
    function chartIdOf(rawChartId: unknown): { chartId?: string } {
      const chartId = chartIdValueOf(rawChartId);
      return chartId === undefined ? {} : { chartId };
    }

    /** Candle deliveries (snapshots and older pages), for harnesses that verify data volume. */
    const deliveries: Array<{ event: string; symbol: unknown; timeframe: unknown; candles: number }> = [];

    function emit(event: string, payload: unknown): void {
      if (event === 'market-snapshot' || event === 'history-page') {
        const p = payload as { symbol?: unknown; timeframe?: unknown; candles?: unknown[] };
        deliveries.push({ event, symbol: p.symbol, timeframe: p.timeframe, candles: p.candles?.length ?? 0 });
      }
      for (const id of [...(listeners.get(event) ?? [])]) {
        const handler = callbacks.get(id);
        // Tauri delivers Event<T> = { event, id, payload }; the app reads payload.
        if (handler) {
          handler({ event, id, payload });
        }
      }
      // The host reads MT5's ticks after each accepted quote, and publishes the bars those ticks changed.
      if (event === 'quote-update') {
        publishLiveDrawOf(payload);
      }
    }

    function transformCallback(callback: (data: unknown) => unknown, once = false): number {
      const id = nextCallbackId;
      nextCallbackId += 1;
      callbacks.set(
        id,
        once
          ? (data) => {
              callbacks.delete(id);
              return callback(data);
            }
          : callback,
      );
      return id;
    }

    // ---- the chart's tick bars: the host's own read, emulated from the recorded ticks ----
    // The block below is a deliberately independent stub copy of the host's tick bars.
    // jscpd:ignore-start

    const MILLISECONDS_PER_SECOND = 1000;
    /** The seconds of a broker day: a seconds bar's block grid counts from each day's own start. */
    const SECONDS_PER_DAY = 86_400;
    /** The most bars one read draws at once: the host's own bound on the pane the chart asks for. */
    const MAX_PANE_BARS = 500;
    /** What the host refuses a range read with while it knows no tick size of the symbol. */
    const RANGE_TICK_SIZE_UNKNOWN = 'range tick size unknown';

    /** How an interval groups the symbol's ticks, as the chart asks for it. */
    type StubTickGrouping = { kind: 'ticks' | 'seconds' | 'range'; count: number };

    /** One recorded tick the host prices, with the decimal string its price came from. */
    type PricedChartTick = { timeMs: number; price: number; priceText: string };

    /** One bar of a tick chart, its prices the recorded decimal strings the host serializes. */
    type StubChartTickBar = {
      timeMs: number;
      open: string;
      high: string;
      low: string;
      close: string;
      tickVolume: number;
    };

    /** What one window of the host's read draws, and the ticks short of a group it holds back. */
    type ChartTickWindow = {
      bars: StubChartTickBar[];
      /** The ticks the newest drawn bar groups, which a live draw extends it with. */
      newestTicks: PricedChartTick[];
      heldTicks: PricedChartTick[];
      oldestMs: number;
    };

    /** The chart's tick read, as the host holds it: a later show keeps it while its bars stay, and stop forgets it. */
    type HeldChartTickRead = {
      /** The chart that asked for the read, when it named one: every answer it draws carries it back. */
      chartId?: string;
      symbol: unknown;
      interval: unknown;
      /** The price basis the read started on, which every page it reads is priced on. */
      priceBasis: StubPriceBasis;
      grouping: StubTickGrouping;
      /** The bars the chart shows at once, which its opening and every older page hold at most. */
      paneBars: number;
      /** The oldest instant the read covers: an older page reads the ticks before it. */
      cursor: number;
      /** The ticks short of a group the read holds back, which its next older page completes. */
      heldTicks: PricedChartTick[];
      /** The second of the oldest bar drawn so far, which an older page's bars land before. */
      oldestSecond: number;
      /** The newest instant the read has taken: what a range read's series covers up to. */
      newestMs: number;
      /** The instant the read's next live call starts at: the one after the newest tick it has taken. */
      liveEndMs: number;
      /** The newest bar drawn so far, as the instant it is timed at, which a live draw replaces in place. */
      newestBarMs: number;
      /** The ticks the newest drawn bar groups, which a live N-tick or seconds draw extends it with. */
      newestBarTicks: PricedChartTick[];
      /** The ticks a range read's series is folded from, the live ticks it has taken included. */
      coveredTicks: PricedChartTick[];
      /** Whether the opening draw reached the chart: no live draw lands before it. */
      openingEmitted: boolean;
    };

    /** One chart's tick reads: the read it shows and, while that one opens, the read of the interval before. */
    type ChartTickReads = {
      read: HeldChartTickRead;
      /** The read of the interval the chart showed before, kept while its bars are still the ones on screen. */
      outgoing: HeldChartTickRead | null;
    };

    /**
     * The tick reads the host holds, per chart: a show keeps the read of the chart that asked, so two charts
     * reading their own bars keep one each. A read no chart named sits under the empty key.
     */
    const chartTickReads = new Map<string, ChartTickReads>();

    /** The key a chart's reads sit under: the chart its command named, or the empty one when it named none. */
    function chartReadKeyOf(args: Record<string, unknown>): string {
      return chartIdValueOf(args.chartId) ?? '';
    }

    /** The read `key` shows now, or undefined while its chart has asked for none. */
    function chartTickReadOf(key: string): HeldChartTickRead | undefined {
      return chartTickReads.get(key)?.read;
    }

    /** Shows `read` as `key`'s tick read from now on, keeping the read of the interval it still draws as outgoing. */
    function showChartTickRead(key: string, read: HeldChartTickRead): void {
      chartTickReads.set(key, { read, outgoing: outgoingReadBefore(key, read) });
    }

    /** Replaces `key`'s read as a page of its ticks lands, leaving the outgoing read it follows as it was. */
    function keepChartTickRead(key: string, read: HeldChartTickRead): void {
      chartTickReads.set(key, { read, outgoing: chartTickReads.get(key)?.outgoing ?? null });
    }

    /** Replaces `key`'s outgoing read as a live draw extends the bars its chart still draws. */
    function keepOutgoingChartTickRead(key: string, read: HeldChartTickRead): void {
      const shown = chartTickReadOf(key);
      if (shown === undefined) {
        return;
      }
      chartTickReads.set(key, { read: shown, outgoing: read });
    }

    /** The read the chart may keep drawing while `read` opens: the one on screen, once it emitted its opening. */
    function outgoingReadBefore(key: string, read: HeldChartTickRead): HeldChartTickRead | null {
      const shown = chartTickReadOf(key);
      if (shown === undefined || !shown.openingEmitted || shown.symbol !== read.symbol) {
        return null;
      }
      return shown;
    }

    /**
     * Drops `key`'s outgoing read once the read on screen has emitted its opening: its bars and live tail are
     * its own then.
     */
    function forgetOutgoingOnceOpened(key: string): void {
      const held = chartTickReads.get(key);
      if (held === undefined || !held.read.openingEmitted) {
        return;
      }
      chartTickReads.set(key, { read: held.read, outgoing: null });
    }

    /** The price basis a read may be asked for: `null` follows the symbol's MT5 chart mode. */
    type StubPriceBasis = 'bid' | 'last' | null;

    /** MT5's `TICK_FLAG_LAST`: the tick carries a last trade. */
    const TICK_FLAG_LAST = 8;
    /** MT5's `TICK_FLAG_BUY` and `TICK_FLAG_SELL`: a deal's tick, which carries the last price it traded at. */
    const DEAL_TICK_FLAGS = 32 | 64;

    /** Whether `tick` reports a last trade, which a last-priced read builds its bars from. */
    function reportsLastTrade(tick: IndicatorTick): boolean {
      const flags = tick.flags ?? 0;
      return (flags & TICK_FLAG_LAST) !== 0 || tick.volume > 0 || (flags & DEAL_TICK_FLAGS) !== 0;
    }

    /** The tick priced at `priceText`, or null while that price is not positive. */
    function pricedAt(tick: IndicatorTick, priceText: string): PricedChartTick | null {
      const price = Number(priceText);
      return price > 0 ? { timeMs: tick.timeMs, price, priceText } : null;
    }

    /**
     * The price the host reads a tick at under `basis`: a last-priced read takes only the ticks that report a trade,
     * at their last; every other basis reads the bid while positive, else the last.
     */
    function pricedTickOf(tick: IndicatorTick, basis: StubPriceBasis): PricedChartTick | null {
      if (basis === 'last') {
        return reportsLastTrade(tick) ? pricedAt(tick, tick.last) : null;
      }
      return Number(tick.bid) > 0 ? pricedAt(tick, tick.bid) : pricedAt(tick, tick.last);
    }

    /** The recorded ticks of `symbol` the host prices under `basis`, oldest first. */
    function pricedTicksOf(symbol: unknown, basis: StubPriceBasis): PricedChartTick[] {
      const recordedTicks = opts.recordedTicks?.find((record) => record.symbol === symbol)?.ticks ?? [];
      const priced: PricedChartTick[] = [];
      for (const tick of recordedTicks) {
        const pricedTick = pricedTickOf(tick, basis);
        if (pricedTick !== null) {
          priced.push(pricedTick);
        }
      }
      return priced;
    }

    /** The tick size the stub's backend knows for `symbol`: its reported spec's, or the symbol list's. */
    function symbolTickSizeOf(symbol: unknown): number | undefined {
      const reported = opts.symbolInfo?.symbol === symbol ? opts.symbolInfo : undefined;
      const listed = opts.brokerSymbols?.find((entry) => entry.symbol === symbol);
      const tickSize = Number((reported ?? listed)?.tickSize);
      return Number.isFinite(tickSize) && tickSize > 0 ? tickSize : undefined;
    }

    /** The grouping asked for: one bar per `count` ticks, per `count` seconds, or per `count` ticks of price. */
    function chartGroupingOf(rawGrouping: unknown): StubTickGrouping {
      const asked = (rawGrouping ?? {}) as { kind?: unknown; count?: unknown };
      const count = Math.max(1, Math.floor(Number(asked.count)) || 1);
      if (asked.kind === 'seconds') {
        return { kind: 'seconds', count };
      }
      return { kind: asked.kind === 'range' ? 'range' : 'ticks', count };
    }

    /** The price basis a read is asked for: `last` or `bid` when the chart chose one, else the symbol's chart mode. */
    function priceBasisOf(rawPriceBasis: unknown): StubPriceBasis {
      if (rawPriceBasis === 'last' || rawPriceBasis === 'bid') {
        return rawPriceBasis;
      }
      return null;
    }

    /** The bars the chart asked its read to show at once, which the host bounds: absent, a whole pane of them. */
    function paneBarsOf(rawPaneBars: unknown): number {
      const asked = Math.floor(Number(rawPaneBars));
      if (!Number.isFinite(asked) || asked < 1) {
        return MAX_PANE_BARS;
      }
      return Math.min(MAX_PANE_BARS, asked);
    }

    /** The start of the `secondsPerBar` block holding `second`, counted from its own broker day. */
    function blockStartOf(second: number, secondsPerBar: number): number {
      const dayStart = Math.floor(second / SECONDS_PER_DAY) * SECONDS_PER_DAY;
      return dayStart + Math.floor((second - dayStart) / secondsPerBar) * secondsPerBar;
    }

    /** The second a bar is drawn at: its own, or the one after the bar drawn before it. */
    function barSecondAfter(previousSecond: number | null, second: number): number {
      return previousSecond === null ? second : Math.max(second, previousSecond + 1);
    }

    /** One bar of `ticks`, opening and closing on its edge ticks and its high and low by numeric compare. */
    function chartBarOf(ticks: PricedChartTick[], barSecond: number): StubChartTickBar {
      let highest = ticks[0];
      let lowest = ticks[0];
      for (const tick of ticks) {
        highest = tick.price > highest.price ? tick : highest;
        lowest = tick.price < lowest.price ? tick : lowest;
      }
      return {
        timeMs: barSecond * MILLISECONDS_PER_SECOND,
        open: ticks[0].priceText,
        high: highest.priceText,
        low: lowest.priceText,
        close: ticks[ticks.length - 1].priceText,
        tickVolume: ticks.length,
      };
    }

    /**
     * The N-tick bars `ticks` build, grouped from the newest end: their bars, the ticks of the newest bar, and the
     * ticks short of a group held back.
     */
    function tickWindowOf(ticks: PricedChartTick[], ticksPerBar: number): ChartTickWindow {
      const shortOfGroup = ticks.length % ticksPerBar;
      const grouped = ticks.slice(shortOfGroup);
      const bars: StubChartTickBar[] = [];
      let previousSecond: number | null = null;
      for (let start = 0; start < grouped.length; start += ticksPerBar) {
        const group = grouped.slice(start, start + ticksPerBar);
        const second = barSecondAfter(previousSecond, Math.floor(group[0].timeMs / MILLISECONDS_PER_SECOND));
        bars.push(chartBarOf(group, second));
        previousSecond = second;
      }
      return {
        bars,
        newestTicks: grouped.slice(-ticksPerBar),
        heldTicks: ticks.slice(0, shortOfGroup),
        oldestMs: ticks[0]?.timeMs ?? 0,
      };
    }

    /** The seconds bars `ticks` build, one per block, holding back the block a mid-block start left short. */
    function secondWindowOf(ticks: PricedChartTick[], secondsPerBar: number, paneBars: number): ChartTickWindow {
      const blocks: Array<{ start: number; ticks: PricedChartTick[] }> = [];
      for (const tick of ticks) {
        const start = blockStartOf(Math.floor(tick.timeMs / MILLISECONDS_PER_SECOND), secondsPerBar);
        const newestBlock = blocks[blocks.length - 1];
        if (newestBlock === undefined || newestBlock.start !== start) {
          blocks.push({ start, ticks: [tick] });
          continue;
        }
        newestBlock.ticks.push(tick);
      }
      // A read starts mid-stream, so the oldest block it reaches is short of ticks: the page before completes it.
      const shortBlock = blocks[0];
      const drawn = blocks.slice(1).slice(-paneBars);
      return {
        bars: drawn.map((block) => chartBarOf(block.ticks, block.start)),
        newestTicks: blocks[blocks.length - 1]?.ticks ?? [],
        heldTicks: shortBlock?.ticks ?? [],
        oldestMs: ticks[0]?.timeMs ?? 0,
      };
    }

    /** The newest ticks one draw of `grouping` may read: a pane of N-tick bars' worth, or every seconds tick. */
    function newestTicksOf(
      pricedTicks: PricedChartTick[],
      grouping: StubTickGrouping,
      paneBars: number,
    ): PricedChartTick[] {
      if (grouping.kind === 'seconds') {
        return pricedTicks;
      }
      return pricedTicks.slice(-paneBars * grouping.count);
    }

    /** The bars `pricedTicks` build for `grouping`, and the ticks short of a group the draw holds back. */
    function chartWindowOf(
      pricedTicks: PricedChartTick[],
      grouping: StubTickGrouping,
      paneBars: number,
    ): ChartTickWindow {
      if (pricedTicks.length === 0) {
        return { bars: [], newestTicks: [], heldTicks: [], oldestMs: 0 };
      }
      if (grouping.kind === 'seconds') {
        return secondWindowOf(pricedTicks, grouping.count, paneBars);
      }
      return tickWindowOf(pricedTicks, grouping.count);
    }

    /** The window a read opens with: the newest `paneBars` of `pricedTicks`' bars. */
    function openingWindowOf(
      pricedTicks: PricedChartTick[],
      grouping: StubTickGrouping,
      paneBars: number,
    ): ChartTickWindow {
      return chartWindowOf(newestTicksOf(pricedTicks, grouping, paneBars), grouping, paneBars);
    }

    /** Whether `symbol` holds ticks priced under `basis` older than `cursorMs`, which an older page would read. */
    function hasOlderTicks(symbol: unknown, cursorMs: number, basis: StubPriceBasis): boolean {
      return pricedTicksOf(symbol, basis).some((tick) => tick.timeMs < cursorMs);
    }

    /** `bars` moved back so the newest of them lands before the bar the chart already draws at `nextSecond`. */
    function barsBefore(bars: StubChartTickBar[], nextSecond: number): StubChartTickBar[] {
      const newest = bars[bars.length - 1];
      const nextMs = nextSecond * MILLISECONDS_PER_SECOND;
      if (newest === undefined || newest.timeMs < nextMs) {
        return bars;
      }
      const shiftMs = newest.timeMs - nextMs + MILLISECONDS_PER_SECOND;
      return bars.map((bar) => ({ ...bar, timeMs: bar.timeMs - shiftMs }));
    }

    /** The payload one draw of the chart's tick read publishes. */
    function chartTickBarsEventOf(
      read: HeldChartTickRead,
      phase: 'opening' | 'older' | 'rebuilt' | 'live',
      bars: StubChartTickBar[],
      more: boolean,
    ): Record<string, unknown> {
      return { ...chartIdOf(read.chartId), symbol: read.symbol, interval: read.interval, phase, bars, more };
    }

    // ---- a range read's bars: bars of price, grouped from the recorded ticks the way the host groups them ----
    // The stub cannot import the app's own fold (it runs in the page), so the rule is mirrored here in short.

    /** The range a read measures its bars with: how many ticks of price one spans, and the price one moves. */
    type StubRange = { readonly rangeTicks: number; readonly tickSize: number };

    /** One bar of a range series while its prices are still numbers, which the wire carries as decimal strings. */
    type RangeBar = { timeMs: number; open: number; high: number; low: number; close: number; volume: number };

    /** What a range series holds: its bars, and the index of the first tick each of them grouped. */
    type RangeSeries = { readonly bars: RangeBar[]; readonly firstTickIndex: number[] };

    /** The way a price leaves a range: upwards by the bar's low, downwards by its high. */
    const RANGE_UPWARDS = 1;
    const RANGE_DOWNWARDS = -1;

    type RangeDirection = typeof RANGE_UPWARDS | typeof RANGE_DOWNWARDS;

    /** The whole ticks between `from` and `to`, so a float's last bit never breaks a bar a tick early. */
    function priceTicksBetween(from: number, to: number, tickSize: number): number {
      return Math.round((to - from) / tickSize);
    }

    /** The price one range spans: the ticks a bar counts, each as wide as the symbol's own tick size. */
    function rangeSpanOf(range: StubRange): number {
      return range.rangeTicks * range.tickSize;
    }

    /** When a bar whose own second is `second` is drawn: then, unless the bar before it already has that second. */
    function rangeBarMsAfter(previousMs: number | undefined, second: number): number {
      const tickMs = second * MILLISECONDS_PER_SECOND;
      return previousMs === undefined ? tickMs : Math.max(tickMs, previousMs + MILLISECONDS_PER_SECOND);
    }

    /** One bar of a range series, timed after the bar before it and remembering the tick that opened it. */
    function pushRangeBar(series: RangeSeries, bar: Omit<RangeBar, 'timeMs'>, second: number, tickIndex: number): void {
      const previous = series.bars[series.bars.length - 1];
      series.bars.push({ ...bar, timeMs: rangeBarMsAfter(previous?.timeMs, second) });
      series.firstTickIndex.push(tickIndex);
    }

    /** The bar a range's first tick opens: its own price is all of its open, high, low and close. */
    function openedRangeBar(price: number): Omit<RangeBar, 'timeMs'> {
      return { open: price, high: price, low: price, close: price, volume: 1 };
    }

    /** The bar with one more tick folded into its high, low, close and count. */
    function extendedRangeBar(bar: RangeBar, price: number): RangeBar {
      return {
        ...bar,
        high: Math.max(bar.high, price),
        low: Math.min(bar.low, price),
        close: price,
        volume: bar.volume + 1,
      };
    }

    /** The bar a break's tick opens on `bound`, its own price reaching the other end of it. */
    function rangeTickBar(bound: number, price: number): Omit<RangeBar, 'timeMs'> {
      return { open: bound, high: Math.max(bound, price), low: Math.min(bound, price), close: price, volume: 1 };
    }

    /** How many whole ranges the break from `edge` to `price` stepped over, past the one it closed on. */
    function rangesSteppedOf(edge: number, price: number, range: StubRange): number {
      return Math.ceil(Math.abs(priceTicksBetween(edge, price, range.tickSize)) / range.rangeTicks) - 1;
    }

    /**
     * Closes `forming` on the range edge `price` broke and opens the tick's own bar on the bound it reached, as the
     * host groups range bars: the ranges the break stepped over get no bar at all, because nothing traded there.
     */
    function breakRange(
      series: RangeSeries,
      forming: RangeBar,
      price: number,
      second: number,
      direction: RangeDirection,
      range: StubRange,
      tickIndex: number,
    ): void {
      const span = rangeSpanOf(range);
      const edge = direction === RANGE_UPWARDS ? forming.low : forming.high;
      const steps = rangesSteppedOf(edge, price, range);
      // Bounds sit on the tick grid, as the app snaps them, so a float's last bit never leaves a bar's low over its open.
      const bound = (ranges: number): number =>
        Number((Math.round((edge + direction * ranges * span) / range.tickSize) * range.tickSize).toFixed(12));
      const closingEdge = bound(1);
      series.bars[series.bars.length - 1] =
        direction === RANGE_UPWARDS
          ? { ...forming, high: closingEdge, close: closingEdge }
          : { ...forming, low: closingEdge, close: closingEdge };
      pushRangeBar(series, rangeTickBar(bound(steps), price), second, tickIndex);
    }

    /** Folds one priced range tick into `series`, in place and in the order the recorded ticks arrived. */
    function foldRangePrice(series: RangeSeries, tick: PricedChartTick, range: StubRange, tickIndex: number): void {
      const second = Math.floor(tick.timeMs / MILLISECONDS_PER_SECOND);
      const forming = series.bars[series.bars.length - 1];
      if (forming === undefined) {
        pushRangeBar(series, openedRangeBar(tick.price), second, tickIndex);
        return;
      }
      const upwards = priceTicksBetween(forming.low, tick.price, range.tickSize) > range.rangeTicks;
      const downwards = !upwards && priceTicksBetween(tick.price, forming.high, range.tickSize) > range.rangeTicks;
      if (!upwards && !downwards) {
        series.bars[series.bars.length - 1] = extendedRangeBar(forming, tick.price);
        return;
      }
      breakRange(series, forming, tick.price, second, upwards ? RANGE_UPWARDS : RANGE_DOWNWARDS, range, tickIndex);
    }

    /** The bars `ticks` build for `range`, oldest first, and the tick each of them was opened from. */
    function rangeSeriesOf(ticks: PricedChartTick[], range: StubRange): RangeSeries {
      const series: RangeSeries = { bars: [], firstTickIndex: [] };
      for (let index = 0; index < ticks.length; index += 1) {
        foldRangePrice(series, ticks[index], range, index);
      }
      return series;
    }

    /** One range bar as the wire carries it: its prices as the decimal strings the host serializes. */
    function wireBarOfRange(bar: RangeBar): StubChartTickBar {
      return {
        timeMs: bar.timeMs,
        open: String(bar.open),
        high: String(bar.high),
        low: String(bar.low),
        close: String(bar.close),
        tickVolume: bar.volume,
      };
    }

    /** The instant the oldest tick of the newest `paneBars` bars sits at, which older pages read before. */
    function rangePaneStartMs(series: RangeSeries, ticks: PricedChartTick[], paneBars: number): number {
      const startIndex = Math.max(0, series.bars.length - paneBars);
      return ticks[series.firstTickIndex[startIndex]]?.timeMs ?? ticks[ticks.length - 1]?.timeMs ?? 0;
    }

    /** The ticks of `ticks` from `fromMs` through `toMs`: the series a range read's bars are folded from. */
    function ticksCoveredOf(ticks: PricedChartTick[], fromMs: number, toMs: number): PricedChartTick[] {
      return ticks.filter((tick) => tick.timeMs >= fromMs && tick.timeMs <= toMs);
    }

    /**
     * The read a range chart opens with, and the newest pane of its series, which its older pages page back from:
     * `paneBars` is what the chart asked to show at once, and `openingBars` the bars this opening draws of it.
     */
    function openingRangeReadOf(
      request: Record<string, unknown>,
      grouping: StubTickGrouping,
      ticks: PricedChartTick[],
      range: StubRange,
      basis: StubPriceBasis,
      paneBars: number,
      openingBars: number,
    ): { read: HeldChartTickRead; bars: StubChartTickBar[] } {
      const series = rangeSeriesOf(ticks, range);
      const newestMs = Number(request.newestMs ?? 0);
      const read: HeldChartTickRead = {
        chartId: chartIdValueOf(request.chartId),
        symbol: request.symbol,
        interval: request.interval,
        priceBasis: basis,
        grouping,
        paneBars,
        cursor: rangePaneStartMs(series, ticks, openingBars),
        heldTicks: [],
        oldestSecond: 0,
        newestMs,
        liveEndMs: newestMs + 1,
        newestBarMs: series.bars[series.bars.length - 1]?.timeMs ?? newestMs,
        newestBarTicks: [],
        coveredTicks: ticks,
        openingEmitted: false,
      };
      showChartTickRead(chartReadKeyOf(request), read);
      return { read, bars: series.bars.slice(-openingBars).map(wireBarOfRange) };
    }

    /**
     * The draw a range read rebuilds once an older ask reads back past its oldest tick: the whole series of
     * every tick the read now covers — the live ones it has taken included — which replaces the chart's bars.
     * It steps back by the ticks still wanted at a time until the series holds `olderBars` bars more than the ticks
     * already covered, and the read ends once none is left.
     */
    function rebuiltRangeDrawOf(
      key: string,
      read: HeldChartTickRead,
      range: StubRange,
      olderBars: number,
    ): Record<string, unknown> {
      const priced = pricedTicksOf(read.symbol, read.priceBasis);
      const olderTicks = priced.filter((tick) => tick.timeMs < read.cursor);
      let cursor = read.cursor;
      let covered = ticksCoveredOf(priced, cursor, read.newestMs);
      let series = rangeSeriesOf(covered, range);
      const drawnBars = series.bars.length;
      let olderEnd = olderTicks.length;
      while (olderEnd > 0 && series.bars.length - drawnBars < olderBars) {
        const pageStart = Math.max(0, olderEnd - Math.max(1, olderBars - (series.bars.length - drawnBars)));
        cursor = olderTicks[pageStart]?.timeMs ?? cursor;
        olderEnd = pageStart;
        covered = ticksCoveredOf(priced, cursor, read.newestMs);
        series = rangeSeriesOf(covered, range);
      }
      const newestBarMs = series.bars[series.bars.length - 1]?.timeMs ?? read.newestBarMs;
      keepChartTickRead(key, { ...read, cursor, heldTicks: [], coveredTicks: covered, newestBarMs });
      const bars = series.bars.map(wireBarOfRange);
      return chartTickBarsEventOf(read, 'rebuilt', bars, hasOlderTicks(read.symbol, cursor, read.priceBasis));
    }

    // ---- a read's live bars: the ticks MT5 recorded after a quote, as the host groups them ----

    /** One bar a live draw builds: the second it is timed at, and the ticks it groups. */
    type LiveBarGroup = { readonly second: number; readonly ticks: PricedChartTick[] };

    /** What a live draw leaves behind: the bars it draws, and the read as it stands after them. */
    type LiveTickDraw = { readonly read: HeldChartTickRead; readonly bars: StubChartTickBar[] };

    /** The ticks a live read takes: the recorded ones after the read's end, through the quote's own instant. */
    function liveTicksOf(read: HeldChartTickRead, quoteMs: number): PricedChartTick[] {
      return pricedTicksOf(read.symbol, read.priceBasis).filter(
        (tick) => tick.timeMs >= read.liveEndMs && tick.timeMs <= quoteMs,
      );
    }

    /** The groups a live N-tick draw builds: its newest drawn bar filled to a whole group, then one per group. */
    function liveTickGroupsOf(read: HeldChartTickRead, ticks: PricedChartTick[]): LiveBarGroup[] {
      const grouped = [...read.newestBarTicks, ...ticks];
      const groups: LiveBarGroup[] = [];
      for (let start = 0; start < grouped.length; start += read.grouping.count) {
        const group = grouped.slice(start, start + read.grouping.count);
        const previous = groups[groups.length - 1];
        const second =
          previous === undefined
            ? read.newestBarMs / MILLISECONDS_PER_SECOND
            : barSecondAfter(previous.second, Math.floor(group[0].timeMs / MILLISECONDS_PER_SECOND));
        groups.push({ second, ticks: group });
      }
      return groups;
    }

    /** The groups a live seconds draw builds: the ticks of each block, its newest drawn block extended. */
    function liveSecondGroupsOf(read: HeldChartTickRead, ticks: PricedChartTick[]): LiveBarGroup[] {
      const newestSecond = read.newestBarMs / MILLISECONDS_PER_SECOND;
      const groups: LiveBarGroup[] = [{ second: newestSecond, ticks: [...read.newestBarTicks] }];
      for (const tick of ticks) {
        const blockStart = blockStartOf(Math.floor(tick.timeMs / MILLISECONDS_PER_SECOND), read.grouping.count);
        const newest = groups[groups.length - 1];
        if (blockStart <= newest.second) {
          newest.ticks.push(tick);
          continue;
        }
        groups.push({ second: blockStart, ticks: [tick] });
      }
      return groups;
    }

    /** The read as a live draw leaves it: it has taken `ticks`, and its next read starts after the quote. */
    function readAfterLiveDraw(read: HeldChartTickRead, ticks: PricedChartTick[], quoteMs: number): HeldChartTickRead {
      return { ...read, newestMs: ticks[ticks.length - 1].timeMs, liveEndMs: quoteMs + 1 };
    }

    /** The live draw of a count-based read: its newest drawn bar filled, then a bar for every group after it. */
    function liveGroupDrawOf(read: HeldChartTickRead, ticks: PricedChartTick[], quoteMs: number): LiveTickDraw {
      const groups = read.grouping.kind === 'seconds' ? liveSecondGroupsOf(read, ticks) : liveTickGroupsOf(read, ticks);
      const newest = groups[groups.length - 1];
      return {
        bars: groups.map((group) => chartBarOf(group.ticks, group.second)),
        read: {
          ...readAfterLiveDraw(read, ticks, quoteMs),
          newestBarMs: newest.second * MILLISECONDS_PER_SECOND,
          newestBarTicks: newest.ticks,
        },
      };
    }

    /**
     * The live draw of a range read: its whole covered series folded again with the ticks it just took, from the
     * newest bar it drew on — the range fold is path-dependent, so the ticks under that bar decide how it extends.
     */
    function liveRangeDrawOf(
      read: HeldChartTickRead,
      ticks: PricedChartTick[],
      range: StubRange,
      quoteMs: number,
    ): LiveTickDraw {
      const coveredTicks = [...read.coveredTicks, ...ticks];
      const series = rangeSeriesOf(coveredTicks, range);
      const newestBarMs = series.bars[series.bars.length - 1]?.timeMs ?? read.newestBarMs;
      return {
        bars: series.bars.filter((bar) => bar.timeMs >= read.newestBarMs).map(wireBarOfRange),
        read: { ...readAfterLiveDraw(read, ticks, quoteMs), newestBarMs, coveredTicks },
      };
    }

    /** The live draw `ticks` make of `read`, or null for a range read that knows no tick size to measure it in. */
    function liveDrawOf(read: HeldChartTickRead, ticks: PricedChartTick[], quoteMs: number): LiveTickDraw | null {
      if (read.grouping.kind !== 'range') {
        return liveGroupDrawOf(read, ticks, quoteMs);
      }
      const tickSize = symbolTickSizeOf(read.symbol);
      if (tickSize === undefined) {
        return null;
      }
      return liveRangeDrawOf(read, ticks, { rangeTicks: read.grouping.count, tickSize }, quoteMs);
    }

    /** Publishes a read's opening draw, from which on the read takes the ticks each later quote brings. */
    function publishOpeningDraw(key: string, read: HeldChartTickRead, bars: StubChartTickBar[]): void {
      const more = hasOlderTicks(read.symbol, read.cursor, read.priceBasis);
      const draw = chartTickBarsEventOf(read, 'opening', bars, more);
      // Async emit, like the host's own read: the command resolves before its bars land.
      setTimeout(() => {
        read.openingEmitted = true;
        forgetOutgoingOnceOpened(key);
        emit('chart-tick-bars', draw);
      }, opts.historyDelayMs ?? 0);
    }

    /**
     * Publishes what the ticks behind a quote changed, as the host does once it accepts a quote: every read a
     * chart holds takes the ticks MT5 recorded since its last read, and draws the bars from its newest one on.
     * A read whose interval the chart no longer draws is its outgoing one, which keeps following until the new
     * read's opening lands.
     */
    function publishLiveDrawOf(payload: unknown): void {
      for (const key of [...chartTickReads.keys()]) {
        publishLiveDrawOfChart(key, payload);
      }
    }

    /** Publishes the live draw one chart's read makes of `payload`, if the quote's ticks move any bar of it. */
    function publishLiveDrawOfChart(key: string, payload: unknown): void {
      const held = chartTickReads.get(key);
      if (held === undefined) {
        return;
      }
      const liveIsOutgoing = held.outgoing !== null;
      const read = held.outgoing ?? held.read;
      if (!read.openingEmitted) {
        return;
      }
      const quote = payload as { symbol?: unknown; timeMs?: unknown };
      if (quote.symbol !== read.symbol) {
        return;
      }
      const quoteMs = Number(quote.timeMs ?? 0);
      const ticks = liveTicksOf(read, quoteMs);
      if (ticks.length === 0) {
        return;
      }
      const draw = liveDrawOf(read, ticks, quoteMs);
      if (draw === null) {
        return;
      }
      if (liveIsOutgoing) {
        keepOutgoingChartTickRead(key, draw.read);
      } else {
        keepChartTickRead(key, draw.read);
      }
      const more = hasOlderTicks(draw.read.symbol, draw.read.cursor, draw.read.priceBasis);
      const live = chartTickBarsEventOf(draw.read, 'live', draw.bars, more);
      // The host's live tail reads the few ticks after a quote without the history delay, and lands
      // asynchronously on the next zero-delay turn.
      setTimeout(() => emit('chart-tick-bars', live), 0);
    }

    // jscpd:ignore-end

    // ---- the account's watchlists: its lists and the rows each of them holds ----

    /** Every account's watchlists the stub's backend holds right now, keyed by the account key. */
    function watchlistsInStore(): Record<string, StubWatchlist[]> {
      return storedBy(chartStorage.watchlists) as Record<string, StubWatchlist[]>;
    }

    /** Writes the watchlists back, so a reload in the same test keeps what the app saved. */
    function storeWatchlists(byAccount: Record<string, StubWatchlist[]>): void {
      sessionStorage.setItem(chartStorage.watchlists, JSON.stringify(byAccount));
    }

    /** The lists the backend starts an account on: one empty list named Watchlist, active. */
    function startingWatchlists(): StubWatchlist[] {
      return [{ watchlistId: DEFAULT_WATCHLIST_ID, name: DEFAULT_WATCHLIST_NAME, isActive: true, entries: [] }];
    }

    /** The lists of one account, an account it has never answered for starting on its own empty list. */
    function accountWatchlists(byAccount: Record<string, StubWatchlist[]>, accountKey: unknown): StubWatchlist[] {
      const saved = byAccount[String(accountKey)];
      if (saved !== undefined) {
        return saved;
      }
      const started = startingWatchlists();
      byAccount[String(accountKey)] = started;
      storeWatchlists(byAccount);
      return started;
    }

    /** Where the list a command names stands in `saved`; a list the account no longer has refuses. */
    function watchlistIndexOf(saved: readonly StubWatchlist[], watchlistId: unknown): number {
      const index = saved.findIndex((list) => list.watchlistId === String(watchlistId));
      if (index < 0) {
        throw new Error(WATCHLIST_NOT_SAVED);
      }
      return index;
    }

    /** The first id no list of the account uses, so a created list never repeats one. */
    function unusedWatchlistId(saved: readonly StubWatchlist[]): string {
      return firstUnusedNumberedId('watchlist', new Set(saved.map((list) => list.watchlistId)));
    }

    /** The rows a command carries, refusing a symbol or section title listed twice, as the backend saves them. */
    function watchlistRowsOf(raw: unknown): StubWatchlistEntry[] {
      const rows = Array.isArray(raw) ? (raw as StubWatchlistEntry[]) : [];
      const symbols = new Set<string>();
      const titles = new Set<string>();
      for (const row of rows) {
        if (row.kind === 'symbol') {
          refuseTwice(symbols, row.symbol, 'is already in this watchlist');
        } else {
          refuseTwice(titles, row.title.trim(), 'is already a section of this watchlist');
        }
      }
      return rows;
    }

    /** Refuses `label` when `labels` holds it already, with the words the backend refuses it in. */
    function refuseTwice(labels: Set<string>, label: string, sentence: string): void {
      if (labels.has(label)) {
        throw new Error(`${label} ${sentence}`);
      }
      labels.add(label);
    }

    /** Appends a list of the name and rows the command carries, making it the only active one. */
    function createWatchlist(args: Record<string, unknown>): StubWatchlist {
      const byAccount = watchlistsInStore();
      const saved = accountWatchlists(byAccount, args.accountKey);
      const created: StubWatchlist = {
        watchlistId: unusedWatchlistId(saved),
        name: String(args.name),
        isActive: true,
        entries: watchlistRowsOf(args.entries),
      };
      for (const list of saved) {
        list.isActive = false;
      }
      saved.push(created);
      storeWatchlists(byAccount);
      return created;
    }

    /** Drops one saved list, refusing the last one and activating the next list, else the one before. */
    function deleteWatchlist(args: Record<string, unknown>): void {
      const byAccount = watchlistsInStore();
      const saved = accountWatchlists(byAccount, args.accountKey);
      const index = watchlistIndexOf(saved, args.watchlistId);
      if (saved.length < 2) {
        throw new Error(LAST_WATCHLIST_UNDELETABLE);
      }
      const [removed] = saved.splice(index, 1);
      if (removed.isActive) {
        saved[Math.min(index, saved.length - 1)].isActive = true;
      }
      storeWatchlists(byAccount);
    }

    /** Renames the list a command names, refusing the list its account no longer has. */
    function renameWatchlist(args: Record<string, unknown>): void {
      const byAccount = watchlistsInStore();
      const saved = accountWatchlists(byAccount, args.accountKey);
      saved[watchlistIndexOf(saved, args.watchlistId)].name = String(args.name);
      storeWatchlists(byAccount);
    }

    /** Makes the list a command names the only active one of its account. */
    function activateWatchlist(args: Record<string, unknown>): void {
      const byAccount = watchlistsInStore();
      const saved = accountWatchlists(byAccount, args.accountKey);
      const active = saved[watchlistIndexOf(saved, args.watchlistId)];
      for (const list of saved) {
        list.isActive = list === active;
      }
      storeWatchlists(byAccount);
    }

    /** Replaces the rows of the list a command names with the rows it carries. */
    function saveWatchlistEntries(args: Record<string, unknown>): void {
      const byAccount = watchlistsInStore();
      const saved = accountWatchlists(byAccount, args.accountKey);
      saved[watchlistIndexOf(saved, args.watchlistId)].entries = watchlistRowsOf(args.entries);
      storeWatchlists(byAccount);
    }

    /** The watchlist commands, answered from the page's own store as the app's backend answers them. */
    function runWatchlists(cmd: string, args: Record<string, unknown>): unknown {
      if (cmd === 'load_watchlists') {
        return accountWatchlists(watchlistsInStore(), args.accountKey);
      }
      if (cmd === 'create_watchlist') {
        return createWatchlist(args);
      }
      if (cmd === 'rename_watchlist') {
        renameWatchlist(args);
        return null;
      }
      if (cmd === 'activate_watchlist') {
        activateWatchlist(args);
        return null;
      }
      if (cmd === 'delete_watchlist') {
        deleteWatchlist(args);
        return null;
      }
      saveWatchlistEntries(args);
      return null;
    }

    function runReactive(cmd: string, args: Record<string, unknown>): unknown {
      if (CHART_GROUP_COMMANDS.includes(cmd)) {
        return runChartGroups(cmd, args);
      }
      if (CACHED_BARS_COMMANDS.includes(cmd)) {
        return runCachedBars(cmd, args);
      }
      if (WATCHLIST_COMMANDS.includes(cmd)) {
        return runWatchlists(cmd, args);
      }
      if (cmd === 'close_position') {
        // The host answers a close with the id of the command it registered; a fresh one per close keeps them apart.
        return `cmd-close-${++closeSeq}`;
      }
      if (cmd === 'project_risk_preview') {
        // Canned native projection for UI flow coverage; Rust tests cover math.
        return {
          ...args,
          riskBudget: args.riskAmount,
          volume: typeof args.targetVolume === 'string' ? args.targetVolume : '0.50',
          stopLoss: typeof args.targetVolume === 'string' ? '1.0800' : args.stopLoss,
          estimatedRisk: '100',
          estimatedMargin: '100',
          estimatedReward: null,
          rr: null,
          currency: String((responses.get_account_snapshot as { currency?: string })?.currency ?? 'USD'),
          quotedAtMs: NOW,
        };
      }
      if (cmd === 'request_risk_preview') {
        // Echo = symbol/side/draftVersion/entry/SL/TP only; the figures below are
        // fixed stub values (pipeline coverage, not risk-math). The optional
        // equityAllocationPercent is a decimal-string desktop sizing cap;
        // production Rust applies it to the latest account, defaulting to 100.
        // Optional riskPercent supersedes the display-rounded riskAmount there;
        // canonical percentage arithmetic is covered by Rust tests.
        emit('risk-preview', {
          symbol: args.symbol,
          side: args.side,
          draftVersion: args.draftVersion,
          entry: args.entry,
          stopLoss: args.stopLoss,
          takeProfit: args.takeProfit,
          riskBudget: '25.00',
          volume: '0.10',
          estimatedRisk: '12.50',
          estimatedReward: '25.00',
          estimatedMargin: '105.00',
          rr: '2.00',
          currency: String((responses.get_account_snapshot as { currency?: string })?.currency ?? 'USD'),
          quotedAtMs: NOW,
        });
        return null;
      }
      if (cmd === 'request_order_check') {
        const result = {
          draftVersion: args.draftVersion,
          draftId: 'draft-001',
          accountLogin: args.accountLogin,
          brokerServer: args.brokerServer,
          symbol: args.symbol,
          side: args.side,
          orderKind: args.orderKind,
          volume: args.volume,
          requestedEntry: String(args.entry),
          checkPrice: String(args.entry),
          stopLoss: args.stopLoss === null || args.stopLoss === undefined ? null : String(args.stopLoss),
          takeProfit: args.takeProfit === null || args.takeProfit === undefined ? null : String(args.takeProfit),
          limitPrice: args.limitPrice === null || args.limitPrice === undefined ? null : String(args.limitPrice),
          timeInForce: args.timeInForce ?? null,
          checkPassed: true,
          retcode: 10009,
          lastError: 0,
          balance: '10000.00',
          equity: '9987.50',
          profit: '-12.50',
          margin: '105.00',
          freeMargin: '9895.00',
          marginLevel: '9511.90',
          // Projection after the fill against the default account above:
          // free 9500 - 105, equity 9987.50 / (500 + 105) * 100.
          marginAtFill: '105.00',
          freeMarginAfterFill: '9395.00',
          marginLevelAfterFill: '1650.83',
          marginRisk: 'ok',
          comment: 'Done',
          checkedAtMs: NOW,
          ...opts.orderCheckResult,
        };
        if (opts.orderCheckDelayMs !== undefined) {
          setTimeout(() => emit('order-check-result', result), opts.orderCheckDelayMs);
        } else {
          emit('order-check-result', result);
        }
        return null;
      }
      if (cmd === 'request_history') {
        const market = responses.get_market_snapshot as {
          symbol?: string;
          timeframe?: string;
          candles?: unknown;
        };
        // Async emit (setTimeout0) models the real bridge: the market-snapshot
        // event lands AFTER invoke resolves, so the pending waiter is still live
        // while the history coordinator is still waiting. Each selection
        // should issue exactly one request_history.
        setTimeout(() => {
          if (opts.historyUnavailable) {
            // The EA could not synchronize the series: a correlated error, no candles.
            emit('history-unavailable', {
              ...chartIdOf(args.chartId),
              symbol: args.symbol ?? market.symbol,
              timeframe: args.timeframe ?? market.timeframe,
            });
            return;
          }
          const rec = recorded(args.symbol ?? market.symbol, args.timeframe ?? market.timeframe);
          emit('market-snapshot', {
            ...chartIdOf(args.chartId),
            symbol: args.symbol ?? market.symbol,
            timeframe: args.timeframe ?? market.timeframe,
            complete: true,
            candles: rec
              ? rec.candles.slice(-Math.max(1, Math.floor(Number(args.bars)) || opts.recordedSnapshotBars || 1))
              : (opts.historyByTimeframe?.[String(args.timeframe ?? market.timeframe)] ??
                candlesFor(args.symbol ?? market.symbol)),
          });
          const info = rec?.symbolInfo ?? opts.symbolInfo;
          if (info?.symbol === (args.symbol ?? market.symbol)) {
            emit('symbol-info', info);
          }
        }, opts.historyDelayMs ?? 0);
        return null;
      }
      if (cmd === 'request_history_page') {
        const beforeMs = Number(args.beforeMs ?? 0);
        const rec = recorded(args.symbol, args.timeframe);
        if (rec) {
          const want = Math.max(1, Math.floor(Number(args.bars)) || opts.recordedSnapshotBars || 1);
          const older = rec.candles.filter((c) => c.timeMs < beforeMs).slice(-want);
          setTimeout(
            () => {
              emit('history-page', {
                ...chartIdOf(args.chartId),
                symbol: args.symbol,
                timeframe: args.timeframe,
                complete: older.length > 0,
                beforeMs,
                candles: older,
              });
            },
            opts.olderHistoryDelayMs ?? opts.historyDelayMs ?? 0,
          );
          return null;
        }
        const key = `${String(args.symbol)}|${String(args.timeframe)}`;
        const served = pagesServed.get(key) ?? 0;
        const limit = opts.olderHistoryPages ?? 0;
        const bars = opts.olderHistoryBars ?? 10;
        const exhausted = served >= limit;
        pagesServed.set(key, served + 1);
        // Async emit, like request_history: the page lands after invoke resolves.
        setTimeout(
          () => {
            emit('history-page', {
              ...chartIdOf(args.chartId),
              symbol: args.symbol,
              timeframe: args.timeframe,
              complete: !exhausted,
              beforeMs,
              candles: exhausted ? [] : olderCandlesFor(args.symbol, beforeMs, bars),
            });
          },
          opts.olderHistoryDelayMs ?? opts.historyDelayMs ?? 0,
        );
        return null;
      }
      if (cmd === 'request_indicator_series') {
        // A page of the recorded series of that timeframe, or none when the test recorded no such series.
        const timeframe = String(args.timeframe);
        const beforeMs = args.beforeMs === null || args.beforeMs === undefined ? null : Number(args.beforeMs);
        const want = Math.max(1, Math.floor(Number(args.bars)) || 1);
        const older = (recorded(args.symbol, timeframe)?.candles ?? []).filter(
          (candle) => beforeMs === null || candle.timeMs < beforeMs,
        );
        // Read here, not in the delayed answer, so a refusal the test switches off after the request still refuses it.
        const refused = indicatorSeriesUnavailable;
        // Async emit, like the other history answers: the request resolves before its page lands.
        setTimeout(() => {
          if (refused) {
            emit('indicator-series-unavailable', {
              ...chartIdOf(args.chartId),
              key: args.key,
              symbol: args.symbol,
              timeframe,
              message: 'history page synchronization timed out',
            });
            return;
          }
          emit('indicator-series', {
            ...chartIdOf(args.chartId),
            key: args.key,
            symbol: args.symbol,
            timeframe,
            complete: older.length >= want,
            beforeMs,
            candles: older.slice(-want).map(wireCandleOf),
          });
        }, opts.historyDelayMs ?? 0);
        return null;
      }
      if (cmd === 'request_indicator_ticks') {
        // The recorded ticks inside the requested half-open range, oldest first, as the bridge pages them.
        const fromMs = Number(args.fromMs ?? 0);
        const toMs = Number(args.toMs ?? 0);
        const maxTicks = Math.max(1, Math.floor(Number(args.maxTicks)) || 1);
        const recordedTicks = opts.recordedTicks?.find((record) => record.symbol === args.symbol)?.ticks ?? [];
        const insideRange = recordedTicks.filter((tick) => tick.timeMs >= fromMs && tick.timeMs < toMs);
        // Read here, not in the delayed answer, so a refusal the test switches off after the request still refuses it.
        const refused = indicatorTicksUnavailable;
        // Async emit, like the other history answers: the request resolves before its page lands.
        setTimeout(() => {
          if (refused) {
            emit('indicator-ticks-unavailable', {
              ...chartIdOf(args.chartId),
              key: args.key,
              symbol: args.symbol,
              message: 'tick history synchronization timed out',
            });
            return;
          }
          emit('indicator-ticks', {
            ...chartIdOf(args.chartId),
            key: args.key,
            symbol: args.symbol,
            fromMs,
            toMs,
            complete: insideRange.length <= maxTicks,
            ticks: insideRange.slice(0, maxTicks),
          });
        }, opts.historyDelayMs ?? 0);
        return null;
      }
      if (cmd === 'show_chart_tick_bars') {
        const key = chartReadKeyOf(args);
        const grouping = chartGroupingOf(args.grouping);
        const newestMs = Number(args.newestMs ?? 0);
        const basis = priceBasisOf(args.priceBasis);
        const paneBars = paneBarsOf(args.paneBars);
        // A short opening draws only the bars a spec cut it to, leaving the chart to fill the rest of the pane itself.
        const openingBars = Math.min(paneBars, opts.chartTickOpeningBars ?? paneBars);
        const priced = pricedTicksOf(args.symbol, basis).filter((tick) => tick.timeMs <= newestMs);
        if (grouping.kind === 'range') {
          const tickSize = symbolTickSizeOf(args.symbol);
          if (tickSize === undefined) {
            // A range bar is measured in the symbol's own tick size, which only its reported spec carries.
            throw new Error(RANGE_TICK_SIZE_UNKNOWN);
          }
          const range = { rangeTicks: grouping.count, tickSize };
          const { read, bars } = openingRangeReadOf(args, grouping, priced, range, basis, paneBars, openingBars);
          publishOpeningDraw(key, read, bars);
          return null;
        }
        const window = openingWindowOf(priced, grouping, openingBars);
        const heldTicks = window.heldTicks;
        // A read that ends short of a whole bar draws the ticks it holds as that forming bar, and holds none.
        const drawsHeldTicks = window.bars.length === 0 && heldTicks.length > 0;
        const firstHeldTick = heldTicks[0];
        const firstHeldSecond = firstHeldTick === undefined ? 0 : firstHeldTick.timeMs / MILLISECONDS_PER_SECOND;
        const heldBarSecond =
          grouping.kind === 'seconds' ? blockStartOf(firstHeldSecond, grouping.count) : firstHeldSecond;
        const bars = drawsHeldTicks ? [chartBarOf(heldTicks, heldBarSecond)] : window.bars;
        const read: HeldChartTickRead = {
          chartId: chartIdValueOf(args.chartId),
          symbol: args.symbol,
          interval: args.interval,
          priceBasis: basis,
          grouping,
          paneBars,
          cursor: window.oldestMs,
          heldTicks: drawsHeldTicks ? [] : heldTicks,
          oldestSecond: bars[0] === undefined ? 0 : bars[0].timeMs / MILLISECONDS_PER_SECOND,
          newestMs,
          liveEndMs: newestMs + 1,
          newestBarMs: bars[bars.length - 1]?.timeMs ?? newestMs,
          newestBarTicks: drawsHeldTicks ? heldTicks : window.newestTicks,
          coveredTicks: [],
          openingEmitted: false,
        };
        showChartTickRead(key, read);
        publishOpeningDraw(key, read, bars);
        return null;
      }
      if (cmd === 'request_older_chart_tick_bars') {
        const key = chartReadKeyOf(args);
        const read = chartTickReadOf(key);
        if (read === undefined) {
          return null;
        }
        if (read.grouping.kind === 'range') {
          const tickSize = symbolTickSizeOf(read.symbol);
          if (tickSize === undefined) {
            throw new Error(RANGE_TICK_SIZE_UNKNOWN);
          }
          // The rebuilt series replaces the chart's bars, so it answers every older ask with the whole series.
          const olderBars = Math.max(1, Math.floor(Number(args.olderBars)) || 1);
          const draw = rebuiltRangeDrawOf(key, read, { rangeTicks: read.grouping.count, tickSize }, olderBars);
          setTimeout(() => emit('chart-tick-bars', draw), opts.historyDelayMs ?? 0);
          return null;
        }
        // The page before the cursor completes the ticks the read holds short of a group.
        const older = pricedTicksOf(read.symbol, read.priceBasis).filter((tick) => tick.timeMs < read.cursor);
        const joined = [...newestTicksOf(older, read.grouping, read.paneBars), ...read.heldTicks];
        const window = chartWindowOf(joined, read.grouping, read.paneBars);
        const bars = barsBefore(window.bars, read.oldestSecond);
        const cursor = joined[0]?.timeMs ?? read.cursor;
        const oldestSecond = bars[0] === undefined ? read.oldestSecond : bars[0].timeMs / MILLISECONDS_PER_SECOND;
        keepChartTickRead(key, { ...read, cursor, heldTicks: window.heldTicks, oldestSecond });
        // An empty draw ends the chart's paging: it has nothing older left to read.
        const more = bars.length > 0 && hasOlderTicks(read.symbol, cursor, read.priceBasis);
        const draw = chartTickBarsEventOf(read, 'older', bars, more);
        setTimeout(() => emit('chart-tick-bars', draw), opts.historyDelayMs ?? 0);
        return null;
      }
      if (cmd === 'set_chart_footprint') {
        // The call itself is in the invocation log; an enable answers with the payloads a spec
        // recorded, asynchronously like the host's own reads, and a disable publishes nothing.
        const enabled = args.settings !== null && args.settings !== undefined;
        if (enabled) {
          setTimeout(() => {
            if (opts.chartFootprintEvent !== undefined) {
              emit('chart-footprint', opts.chartFootprintEvent);
            }
            if (opts.chartFootprintFormingEvent !== undefined) {
              emit('chart-footprint-forming', opts.chartFootprintFormingEvent);
            }
          }, 0);
        }
        return null;
      }
      if (cmd === 'search_symbols') {
        // The bridge holds one search: a newer query replaces an unanswered one, so only the newest answers.
        // The answer is posted through a MessageChannel task, not a timer: a spec that pauses the
        // page clock holds setTimeout, so a timer's search would never be answered.
        newestSymbolSearch += 1;
        const searchId = newestSymbolSearch;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          if (searchId === newestSymbolSearch) {
            const query = String(args.query ?? '')
              .trim()
              .toLowerCase();
            const limit = Math.max(1, Math.floor(Number(args.limit)) || 20);
            const symbols = (opts.brokerSymbols ?? [])
              .filter((entry) => entry.symbol.toLowerCase().includes(query))
              .slice(0, limit);
            emit('symbol-search-result', { query: args.query, source: 'live', symbols });
          }
          channel.port1.close();
          channel.port2.close();
        };
        channel.port2.postMessage(null);
        return null;
      }
      throw new Error(`E2E Tauri stub: command "${cmd}" marked reactive but has no handler.`);
    }

    async function invoke(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
      invocations.push({ cmd, args });
      if (cmd === 'plugin:event|listen') {
        if (opts.listenerFailures?.includes(args.event as string)) {
          throw new Error(`Listener unavailable: ${args.event as string}`);
        }
        const id = args.handler as number;
        const registered = listeners.get(args.event as string) ?? [];
        registered.push(id);
        listeners.set(args.event as string, registered);
        return id; // eventId === callback id, like the official @tauri-apps/api mock
      }
      if (cmd === 'plugin:event|unlisten') {
        const registered = listeners.get(args.event as string) ?? [];
        const index = registered.indexOf(args.eventId as number);
        if (index >= 0) {
          registered.splice(index, 1);
        }
        return null;
      }
      if (cmd === 'plugin:event|emit') {
        emit(args.event as string, args.payload);
        return null;
      }
      // Native "Save As" dialog (tauri-plugin-dialog): returns a chosen path, or
      // null if the user cancels. Deterministic so tests can assert the flow.
      if (cmd === 'plugin:dialog|save') {
        const options = args.options as { defaultPath?: string } | undefined;
        return `/chosen/${options?.defaultPath ?? 'file.mq5'}`;
      }
      // Native "Open" dialog: answers with the path a test scripted, records the
      // options it opened with, and returns null (a cancel) when nothing was scripted.
      if (cmd === 'plugin:dialog|open') {
        w.__pickerOptions = args.options;
        return w.__pickerPath ?? null;
      }
      // The setup-guide save command: record the request for assertions.
      if (cmd === 'save_bundled_resource') {
        const saves = (w.__setupGuideSaves as Array<Record<string, unknown>> | undefined) ?? [];
        saves.push({ resource: args.resource, destination: args.destination });
        w.__setupGuideSaves = saves;
        return null;
      }
      // The setup-guide install command: record the target for assertions, then
      // answer with the scripted report (a test may script a compile failure).
      if (cmd === 'install_to_mt5') {
        const installs = (w.__mt5Installs as Array<Record<string, unknown>> | undefined) ?? [];
        installs.push({ terminalPath: args.terminalPath, mql5Path: args.mql5Path });
        w.__mt5Installs = installs;
      }
      // The restart records the target the same way and then answers like the backend:
      // the terminal is starting again (a test scripts a refusal through `failures`).
      if (cmd === 'restart_mt5_with_ea') {
        const restarts = (w.__mt5Restarts as Array<Record<string, unknown>> | undefined) ?? [];
        restarts.push({ terminalPath: args.terminalPath, mql5Path: args.mql5Path });
        w.__mt5Restarts = restarts;
      }
      // The chart's tick reads: stopping them publishes nothing, as the host's own stop answers nothing.
      if (cmd === 'stop_chart_tick_bars') {
        chartTickReads.delete(chartReadKeyOf(args));
      }
      // The folder pick's chosen terminal, recorded for assertions.
      if (cmd === 'choose_mt5_installation') {
        const choices = (w.__mt5Choices as string[] | undefined) ?? [];
        choices.push(String(args.path));
        w.__mt5Choices = choices;
      }
      // Saved chart drawings: one list per chart, account and symbol, answered from the page's
      // own store so a reload in the same test still sees what the app saved. A seeded
      // unreadable scope rejects exactly like a corrupt file behind the real backend.
      if (cmd === 'load_chart_drawings' || cmd === 'save_chart_drawings') {
        const key = chartScopeKeyOf(args);
        if (cmd === 'load_chart_drawings' && opts.unreadableChartDrawings?.includes(key)) {
          throw new Error('Saved drawings could not be read');
        }
        const stored = storedChartDrawings();
        if (cmd === 'load_chart_drawings') {
          return stored[key] ?? [];
        }
        const records = (args.records as unknown[] | undefined) ?? [];
        if (records.length === 0) {
          delete stored[key];
        } else {
          stored[key] = records;
        }
        sessionStorage.setItem(chartStorage.drawings, JSON.stringify(stored));
        return null;
      }
      if (Object.prototype.hasOwnProperty.call(failures, cmd)) {
        throw new Error(failures[cmd]);
      }
      if (Object.prototype.hasOwnProperty.call(stringRejections, cmd)) {
        // Tauri rejects with the bare string, not an Error.
        throw stringRejections[cmd];
      }
      // The settings of one chart at one account and symbol, answered from the page's own store
      // after the failure routes, so a test can make the load reject like the backend's own refusals.
      if (cmd === 'load_chart_settings' || cmd === 'save_chart_setting_overrides') {
        const key = chartScopeKeyOf(args);
        const stored = storedChartSettings();
        if (cmd === 'load_chart_settings') {
          return {
            templateId: 'default',
            templateSettings: opts.chartTemplateSettings ?? {},
            overrides: stored[key] ?? {},
          };
        }
        const overrides = (args.overrides as Record<string, unknown> | undefined) ?? {};
        if (Object.keys(overrides).length === 0) {
          delete stored[key];
        } else {
          stored[key] = overrides;
        }
        sessionStorage.setItem(chartStorage.settingOverrides, JSON.stringify(stored));
        return null;
      }
      if (!Object.prototype.hasOwnProperty.call(responses, cmd)) {
        throw new Error(`E2E Tauri stub has no scripted response for command "${cmd}".`);
      }
      const delayMs = delays[cmd];
      if (delayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (cmd === 'save_app_settings' && responses[cmd] === 'reactive') {
        const view = responses.get_app_settings as Record<string, unknown>;
        const next = {
          ...view,
          mt5BridgeSettings: args.settings,
          configured: true,
          firstLaunch: false,
          // A saved field is the user's own value, so the detection hint clears.
          detectedFields: [],
        };
        responses.get_app_settings = next;
        return next;
      }
      if (cmd === 'clear_tick_store' && responses[cmd] === 'reactive') {
        responses.get_tick_store_brokers = [];
        return null;
      }
      if (cmd === 'clear_broker_ticks' && responses[cmd] === 'reactive') {
        const listedBrokers = listedStoredTicksBrokers();
        responses.get_tick_store_brokers = listedBrokers.filter((broker) => broker.server !== args.server);
        return null;
      }
      if (cmd === 'set_tick_store_limit' && responses[cmd] === 'reactive') {
        const maxBytes = typeof args.maxBytes === 'number' ? args.maxBytes : null;
        responses.get_tick_store_limit = maxBytes;
        responses.get_tick_store_brokers = trimmedStoredTicksBrokers(listedStoredTicksBrokers(), maxBytes);
        return null;
      }
      const scripted = responses[cmd];
      if (scripted === 'reactive') {
        return runReactive(cmd, args);
      }
      const json = JSON.stringify(scripted);
      return json === undefined ? null : JSON.parse(json);
    }

    /** One broker's stored ticks as `get_tick_store_brokers` lists them: its server and the bytes it holds. */
    type StubStoredTicksBroker = { server: string; bytes: number };

    /** The brokers the store lists right now, none until a test scripts some. */
    function listedStoredTicksBrokers(): StubStoredTicksBroker[] {
      const listed = responses.get_tick_store_brokers;
      return Array.isArray(listed) ? (listed as StubStoredTicksBroker[]) : [];
    }

    /**
     * `brokers` under `maxBytes`: what is over the limit is dropped off the first listed brokers, as the
     * store deletes its oldest ticks once the limit is saved. No limit leaves every broker as listed.
     */
    function trimmedStoredTicksBrokers(
      brokers: readonly StubStoredTicksBroker[],
      maxBytes: number | null,
    ): StubStoredTicksBroker[] {
      const totalBytes = brokers.reduce((total, broker) => total + broker.bytes, 0);
      if (maxBytes === null || totalBytes <= maxBytes) {
        return [...brokers];
      }
      let excessBytes = totalBytes - maxBytes;
      return brokers.map((broker) => {
        const droppedBytes = Math.min(broker.bytes, excessBytes);
        excessBytes -= droppedBytes;
        return { ...broker, bytes: broker.bytes - droppedBytes };
      });
    }

    // The real Tauri runtime sets this; @tauri-apps/api/core isTauri() reads it.
    w.isTauri = true;
    w.__setupGuideSaves = [];
    w.__mt5Installs = [];
    w.__mt5Restarts = [];
    w.__mt5Choices = [];
    w.__pickerPath = null;
    w.__pickerOptions = undefined;
    w.__TAURI_INTERNALS__ = {
      invoke,
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { windowLabel: 'main', label: 'main' },
      },
      transformCallback,
      unregisterCallback: (id: number) => {
        callbacks.delete(id);
      },
      runCallback: (id: number, data: unknown) => callbacks.get(id)?.(data),
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (_event: string, id: number) => {
        callbacks.delete(id);
      },
    };
    w.__E2E_TAURI_STUB__ = {
      invocations,
      deliveries,
      emit,
      setResponse: (cmd: string, response: unknown) => {
        responses[cmd] = response;
      },
      setIndicatorSeriesUnavailable: (unavailable: boolean) => {
        indicatorSeriesUnavailable = unavailable;
      },
      setIndicatorTicksUnavailable: (unavailable: boolean) => {
        indicatorTicksUnavailable = unavailable;
      },
      listenerCount: (event: string) => (listeners.get(event) ?? []).filter((id) => callbacks.has(id)).length,
    };
  }, stubArgument);
}

/**
 * Attaches error collectors before navigating, then waits for the mounted app so
 * assertions run against a live UI. Returns the collected errors.
 */
export async function gotoCollectingErrors(page: Page): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  await page.goto('/');
  await expect(page.locator('main.dashboard')).toBeVisible();
  return { pageErrors, consoleErrors };
}

/** Installs the stub, navigates, and waits for the mounted app. */
export async function gotoWithStub(
  page: Page,
  options: TauriStubOptions = {},
): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  await installTauriStub(page, options);
  return gotoCollectingErrors(page);
}

/** Asserts the page raised no uncaught errors and logged nothing to the console as an error. */
export function expectNoErrors(collected: { pageErrors: string[]; consoleErrors: string[] }): void {
  expect(collected.pageErrors).toEqual([]);
  expect(collected.consoleErrors).toEqual([]);
}

type IdleHold = { __idleHeld: () => number; __idleRunAll: () => void };

/**
 * Takes over `requestIdleCallback` so a test decides when "idle" happens: callbacks
 * are held (and dropped on `cancelIdleCallback`) until `runAll()`. Call before
 * navigating. A spec that never calls `runAll()` simply never sees an idle task run.
 */
export async function holdIdleCallbacks(
  page: Page,
): Promise<{ held: () => Promise<number>; runAll: () => Promise<void> }> {
  await page.addInitScript(() => {
    const pending = new Map<number, () => void>();
    let next = 1;
    window.requestIdleCallback = (callback) => {
      pending.set(next, () => callback({ didTimeout: false, timeRemaining: () => 50 }));
      return next++;
    };
    window.cancelIdleCallback = (id) => void pending.delete(id);
    const hold = window as unknown as IdleHold;
    hold.__idleHeld = () => pending.size;
    hold.__idleRunAll = () => {
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach((callback) => callback());
    };
  });
  return {
    held: () => page.evaluate(() => (window as unknown as IdleHold).__idleHeld()),
    runAll: () => page.evaluate(() => (window as unknown as IdleHold).__idleRunAll()),
  };
}

/** Every recorded `invoke()` (including event-plugin plumbing), oldest first. */
export async function stubInvocations(page: Page): Promise<RecordedInvoke[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __E2E_TAURI_STUB__: { invocations: RecordedInvoke[] } }).__E2E_TAURI_STUB__.invocations,
  );
}

/** How many times the app invoked `cmd` on the stub, so a command that must not run is visible. */
export async function stubInvocationCount(page: Page, cmd: string): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((entry) => entry.cmd === cmd).length;
}

/** First recorded invoke of `cmd`, or undefined if it never ran. */
export async function wasInvoked(page: Page, cmd: string): Promise<RecordedInvoke | undefined> {
  const all = await stubInvocations(page);
  return all.find((entry) => entry.cmd === cmd);
}

/**
 * The volume the recorded `close_position` carried, once the app has issued it: null for a full
 * close, which names no volume.
 */
export async function closePositionVolume(page: Page): Promise<unknown> {
  await expect.poll(async () => (await wasInvoked(page, 'close_position')) !== undefined).toBe(true);
  return (await wasInvoked(page, 'close_position'))?.args.volume;
}

/**
 * The key one chart's state is stored under, as the stub's backend addresses it: the chart, the
 * account and the symbol, kept apart by newlines.
 */
export function chartScopeKey(accountKey: string, symbol: string, chartId = STUB_CHART_ID): string {
  return `${chartId}\n${accountKey}\n${symbol}`;
}

/** The drawing lists the stub's backend holds right now, keyed like `TauriStubOptions.chartDrawings`. */
export async function stubChartDrawings(page: Page): Promise<Record<string, unknown[]>> {
  return page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, unknown[]>,
    STUB_CHART_DRAWINGS_KEY,
  );
}

/** The ids of one chart's saved drawings, in the order the backend keeps them. */
export async function storedDrawingIds(page: Page, accountKey: string, symbol: string): Promise<string[]> {
  const stored = await stubChartDrawings(page);
  const records = (stored[chartScopeKey(accountKey, symbol)] ?? []) as Array<{ id?: unknown }>;
  return records.map((record) => String(record.id));
}

/** How many `save_chart_drawings` calls the app sent, so a save that must not happen is visible. */
export async function chartDrawingSaveCount(page: Page): Promise<number> {
  return stubInvocationCount(page, 'save_chart_drawings');
}

/**
 * The chart setting overrides the stub's backend holds right now, keyed like
 * `TauriStubOptions.chartSettingOverrides`.
 */
export async function stubChartSettingOverrides(page: Page): Promise<Record<string, object>> {
  return page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, object>,
    STUB_CHART_SETTING_OVERRIDES_KEY,
  );
}

/** The saved chart groups the stub's backend holds right now, as `load_chart_groups` answers them. */
export async function storedChartGroups(page: Page): Promise<StubChartGroup[]> {
  return page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as StubChartGroup[],
    STUB_CHART_GROUPS_KEY,
  );
}

/** The storage key the chart bar cache is kept under, matching the stub's own key. */
export const STUB_CACHED_BARS_KEY = `${STUB_CHART_GROUPS_KEY}-cached-bars`;

/** One chart's cached bars as the stub's backend keeps them: what they describe and the bars themselves. */
type StubCachedBars = {
  symbol: string;
  interval: string;
  bars: unknown[];
};

/** The cached bars the stub's backend holds right now, keyed by chart and account. */
export async function storedCachedBars(page: Page): Promise<Record<string, StubCachedBars>> {
  return page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, StubCachedBars>,
    STUB_CACHED_BARS_KEY,
  );
}

/** Changes what the stub answers for `cmd` from now on, as a backend whose state moved on. */
export async function setStubResponse(page: Page, cmd: string, response: unknown): Promise<void> {
  await page.evaluate(
    (change) => {
      const stub = (window as unknown as { __E2E_TAURI_STUB__: { setResponse: (cmd: string, body: unknown) => void } })
        .__E2E_TAURI_STUB__;
      stub.setResponse(change.cmd, change.response);
    },
    { cmd, response },
  );
}

/** Pushes a bridge event through the same registry `listen()` wrote into. */
export async function pushEvent(page: Page, event: string, payload: unknown): Promise<void> {
  await page.evaluate(
    (data) => {
      const stub = (window as unknown as { __E2E_TAURI_STUB__: { emit: (name: string, body: unknown) => void } })
        .__E2E_TAURI_STUB__;
      stub.emit(data.event, data.payload);
    },
    { event, payload },
  );
}

/** Pushes a `bridge-status` state into the app, exactly as the bridge's own listener receives it. */
export async function pushBridgeStatus(page: Page, status: BridgeStatus): Promise<void> {
  await pushEvent(page, 'bridge-status', status);
}

/** The same terminal and account coming back after MT5 exited, as the bridge announces it. */
export async function pushSameSessionReconnect(page: Page): Promise<void> {
  await pushEvent(page, 'bridge-status', { state: 'disconnected', message: 'MT5 exited' });
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    supportedTimeframes: ['M1', 'M5', 'M15', 'H1', 'H4', 'D1', 'MN1'],
    terminal: 'MetaTrader 5 (demo)',
    account: '50123456',
    server: 'Broker-Demo',
    tradingEnabled: true,
  });
}

/** Pushes the complete EURUSD M5 window the chart accepts once the bridge has its series. */
export async function pushEurusdWindow(page: Page): Promise<void> {
  await pushEvent(page, 'market-snapshot', {
    symbol: 'EURUSD',
    timeframe: 'M5',
    complete: true,
    candles: windowCandles(10),
  });
}

/**
 * Pushes the `bridge-status` a session that starts over announces: another account, so another
 * bridge identity, and no separate disconnected status first, as a reconnect reaches the app.
 */
export async function pushNewSessionBridgeStatus(page: Page): Promise<void> {
  await pushEvent(page, 'bridge-status', {
    state: 'connected',
    supportedTimeframes: ['M1', 'M5', 'M15', 'H1', 'H4', 'D1', 'MN1'],
    terminal: 'MetaTrader 5 (demo)',
    account: '50999999',
    server: 'Broker-Demo',
    tradingEnabled: true,
  });
}

type StubListenerProbe = { __E2E_TAURI_STUB__: { listenerCount: (event: string) => number } };

/** How many listeners the app has registered for one bridge event. */
export async function listenerCount(page: Page, event: string): Promise<number> {
  return page.evaluate((name) => {
    const stub = (window as unknown as StubListenerProbe).__E2E_TAURI_STUB__;
    return stub.listenerCount(name);
  }, event);
}

/** Waits for the app's bridge listeners, so an event a test pushes cannot land before them. */
export async function waitForBridgeListeners(page: Page): Promise<void> {
  for (const event of ['bridge-status', 'market-snapshot']) {
    await expect.poll(() => listenerCount(page, event)).toBeGreaterThan(0);
  }
}

/** Pushes an `execution-command-update` event into the app's log-only listener. */
export async function pushCommandUpdate(page: Page, update: CommandUpdateInput): Promise<void> {
  await pushEvent(page, 'execution-command-update', {
    commandId: 'cmd-1001',
    brokerOrderId: null,
    dealId: null,
    positionId: null,
    filledVolume: null,
    message: null,
    retcode: null,
    updatedAtMs: STUB_NOW,
    atUpdate: 1,
    ...update,
  });
}

/** Pushes an `execution-command-error` event (local command error rows/banner). */
export async function pushCommandError(page: Page, error: CommandErrorInput): Promise<void> {
  await pushEvent(page, 'execution-command-error', {
    commandId: 'cmd-1002',
    ...error,
  });
}

type SeriesAvailabilityProbe = {
  __E2E_TAURI_STUB__: { setIndicatorSeriesUnavailable: (unavailable: boolean) => void };
};

/**
 * Makes `request_indicator_series` answer `indicator-series-unavailable` (or serves its candles again), so a
 * spec can watch what an indicator does when the bridge cannot read its series.
 */
export async function setIndicatorSeriesUnavailable(page: Page, unavailable: boolean): Promise<void> {
  await page.evaluate((mode) => {
    const stub = (window as unknown as SeriesAvailabilityProbe).__E2E_TAURI_STUB__;
    stub.setIndicatorSeriesUnavailable(mode);
  }, unavailable);
}

type TicksAvailabilityProbe = {
  __E2E_TAURI_STUB__: { setIndicatorTicksUnavailable: (unavailable: boolean) => void };
};

/**
 * Makes `request_indicator_ticks` answer `indicator-ticks-unavailable` (or serves its ticks again), so a spec can
 * watch what an indicator does when the bridge cannot read the ticks of its range.
 */
export async function setIndicatorTicksUnavailable(page: Page, unavailable: boolean): Promise<void> {
  await page.evaluate((mode) => {
    const stub = (window as unknown as TicksAvailabilityProbe).__E2E_TAURI_STUB__;
    stub.setIndicatorTicksUnavailable(mode);
  }, unavailable);
}
