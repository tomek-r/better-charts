// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PayloadEvent } from '../src/features/bridge/bridgeEventTypes';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createBridgeMarketRuntime, type BridgeEffectRun } from '../src/features/bridge/market/bridgeMarketRuntime';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type {
  BrokerSymbol,
  Candle,
  ChartTickBar,
  ChartTickBarsEvent,
  HistoryPage,
  LiveProfileResult,
  ProfileCancelled,
  ProfileError,
  ProfileResult,
  QuoteSnapshot,
} from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { hostSymbolOf } from './helpers/marketRuntimeRig';

/** A broker midnight: the day the 7-minute blocks of this file's base candles count from. */
const DAY_MS = Date.UTC(2024, 0, 1);
const MINUTE_MS = 60_000;
/** The two anchors the older asks page from, a minute apart. */
const FIRST_ANCHOR_MS = DAY_MS - MINUTE_MS;
const SECOND_ANCHOR_MS = DAY_MS - 2 * MINUTE_MS;
/** The bars the fake chart says its pane draws, so a tick read asks the host for them. */
const PANE_BARS = 100;

/** A candle of one price string set, flat in spread and real volume; only its tick count varies. */
function candleOf(timeMs: number, prices: readonly [string, string, string, string], tickVolume = 1): Candle {
  const [open, high, low, close] = prices;
  return { timeMs, open, high, low, close, tickVolume, spread: 0, realVolume: 0 };
}

/** Two valid M15 candles: the bars of a native page this file appends. */
const NATIVE_PAGE_CANDLES: Candle[] = [
  candleOf(FIRST_ANCHOR_MS, ['1.10', '1.12', '1.09', '1.11']),
  candleOf(FIRST_ANCHOR_MS + 15 * MINUTE_MS, ['1.11', '1.13', '1.10', '1.12']),
];

/** The one bar a tick read opens with, its prices as the wire's decimal strings. */
const OPENING_BARS: ChartTickBar[] = [
  { timeMs: DAY_MS, open: '1.10', high: '1.12', low: '1.09', close: '1.11', tickVolume: 10 },
];

/** Five valid M1 base candles: three open the first 7-minute block, two open the next. */
const BASE_M1_CANDLES: Candle[] = [
  candleOf(DAY_MS, ['1.10', '1.12', '1.09', '1.11']),
  candleOf(DAY_MS + MINUTE_MS, ['1.11', '1.13', '1.10', '1.12']),
  candleOf(DAY_MS + 2 * MINUTE_MS, ['1.12', '1.14', '1.11', '1.13']),
  candleOf(DAY_MS + 7 * MINUTE_MS, ['1.13', '1.15', '1.12', '1.14']),
  candleOf(DAY_MS + 8 * MINUTE_MS, ['1.14', '1.16', '1.13', '1.15']),
];

/** The two M7 blocks those five base candles group into, computed by hand from the aggregation grid. */
const AGGREGATED_M7_CANDLES: Candle[] = [
  candleOf(DAY_MS, ['1.10', '1.14', '1.09', '1.13'], 3),
  candleOf(DAY_MS + 7 * MINUTE_MS, ['1.13', '1.16', '1.12', '1.15'], 2),
];

/** One complete tick profile, which the live result only names by its window. */
const PROFILE: ProfileResult = {
  source: 'ticks',
  barTimeframe: null,
  coveredFromMs: null,
  symbol: 'EURUSD',
  fromMs: 1_000,
  endMs: 2_000,
  complete: true,
  rejectedTicks: 0,
  actualRows: 2,
  totalWeight: 2,
  poc: '1.10000',
  vah: '1.10020',
  val: '1.09980',
  bidLevels: null,
  askLevels: null,
  bins: [],
};
const LIVE_PROFILE: LiveProfileResult = { ...PROFILE, liveKey: 'window-1' };
const CANCELLED_PROFILE: ProfileCancelled = { symbol: 'EURUSD', fromMs: 1_000, endMs: 2_000 };
const FAILED_PROFILE: ProfileError = {
  symbol: 'EURUSD',
  fromMs: 1_000,
  endMs: 2_000,
  message: 'Profile could not be read.',
};

type ProfileChannel = 'profile' | 'live' | 'cancelled' | 'failed';

interface ProfileCase {
  readonly eventName: string;
  readonly channel: ProfileChannel;
  readonly payload: ProfileResult | LiveProfileResult | ProfileCancelled | ProfileError;
}

/** Each profile event the runtime listens to, the port channel it feeds and the payload it carries. */
const PROFILE_CASES: readonly ProfileCase[] = [
  { eventName: 'tick-profile', channel: 'profile', payload: PROFILE },
  { eventName: 'tick-profile-live', channel: 'live', payload: LIVE_PROFILE },
  { eventName: 'tick-profile-cancelled', channel: 'cancelled', payload: CANCELLED_PROFILE },
  { eventName: 'tick-profile-error', channel: 'failed', payload: FAILED_PROFILE },
];

interface ReceivedProfiles {
  readonly profile: ProfileResult[];
  readonly live: LiveProfileResult[];
  readonly cancelled: ProfileCancelled[];
  readonly failed: ProfileError[];
}

/** What the market data port published on each of its four channels, oldest first. */
function subscribeProfiles(session: BridgeSession): ReceivedProfiles {
  const received: ReceivedProfiles = { profile: [], live: [], cancelled: [], failed: [] };
  const { port } = session.marketData;
  port.onTickProfile((profile) => received.profile.push(profile));
  port.onTickProfileLive((profile) => received.live.push(profile));
  port.onTickProfileCancelled((event) => received.cancelled.push(event));
  port.onTickProfileError((event) => received.failed.push(event));
  return received;
}

const FIRST_QUOTE_MS = 1_000;
const NEWEST_QUOTE_MS = 5_000;

function quoteOf(timeMs: number): QuoteSnapshot {
  return {
    symbol: 'EURUSD',
    timeMs,
    bid: '1.10000',
    ask: '1.10020',
    last: '1.10010',
    volume: 1,
    volumeReal: '1',
    flags: 0,
  };
}

function brokerSymbol(symbol: string): BrokerSymbol {
  return hostSymbolOf(symbol, { description: `${symbol} test instrument`, tradeExecution: 2 });
}

function pageOf(page: HistoryPage): PayloadEvent<HistoryPage> {
  return { payload: page };
}

interface HistoryPageRequest {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
  readonly beforeMs: number;
}

interface AppendedPage {
  readonly candles: readonly Candle[];
  readonly complete: boolean;
}

interface ChartProbe {
  /** The pages the runtime handed the chart, oldest call first. */
  readonly appended: AppendedPage[];
  readonly controller: ChartController;
}

function createChartProbe(): ChartProbe {
  const appended: AppendedPage[] = [];
  const controller = {
    appendOlderHistory: (candles: readonly Candle[], complete: boolean) => {
      appended.push({ candles: [...candles], complete });
    },
    initialHistoryBars: () => PANE_BARS,
  } as unknown as ChartController;
  return { appended, controller };
}

interface FakeBridge {
  readonly bridge: ChartBridge;
  /** The event names the runtime listened to, oldest call first. */
  readonly listened: string[];
  /** The commands the runtime sent, oldest call first. */
  readonly invocations: { command: string; args?: Record<string, unknown> }[];
  /** Hands `payload` to every listener of `eventName`, the way the host would. */
  deliver(eventName: string, payload: unknown): void;
}

/** The Tauri door a rig talks through: it records its calls and delivers events in memory. */
function createFakeBridge(): FakeBridge {
  const listeners = new Map<string, ((payload: unknown) => void)[]>();
  const listened: string[] = [];
  const invocations: { command: string; args?: Record<string, unknown> }[] = [];
  const bridge: ChartBridge = {
    async invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      invocations.push({ command, args });
      return undefined as Answer;
    },
    listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
      listened.push(eventName);
      const listener = (payload: unknown) => onPayload(payload as Payload);
      listeners.set(eventName, [...(listeners.get(eventName) ?? []), listener]);
      return Promise.resolve(() => undefined);
    },
  };
  return {
    bridge,
    listened,
    invocations,
    deliver(eventName, payload) {
      for (const listener of listeners.get(eventName) ?? []) {
        listener(payload);
      }
    },
  };
}

interface Rig {
  readonly run: BridgeEffectRun;
  readonly session: BridgeSession;
  readonly workspace: ChartWorkspace;
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  readonly bridge: FakeBridge;
  readonly chart: ChartProbe;
  /** The older pages the adapter asked the host for, oldest call first. */
  readonly pages: HistoryPageRequest[];
  readonly dispose: () => void;
}

const rigs: Rig[] = [];

/** One runtime of a connected run on real stores, a real history adapter and a fake host door. */
function createRig(): Rig {
  const workspace = createChartWorkspace();
  const chart = createChartProbe();
  workspace.chart.current = chart.controller;
  const pages: HistoryPageRequest[] = [];
  const adapter = new Mt5DataAdapter({
    requestHistory: () => Promise.resolve(undefined),
    requestHistoryPage: (request) => {
      pages.push(request);
      return Promise.resolve(undefined);
    },
  });
  workspace.adapterRef.current = adapter;
  const bridge = createFakeBridge();
  const session = createIsolatedBridgeSession({ workspace });
  const run: BridgeEffectRun = { disposed: false, bridgeState: 'connected' };
  // No case here reaches the saved window's restore, so its two answers are never read.
  const savedWindowRestore = { onWindowFailed: () => false, onWindowAccepted: () => undefined };
  const runtime = createBridgeMarketRuntime(
    run,
    session,
    { chart: workspace.chart, adapterRef: workspace.adapterRef, chartBridge: bridge.bridge },
    session.tickBarsRef,
    savedWindowRestore,
  );
  const rig: Rig = { run, session, workspace, runtime, bridge, chart, pages, dispose: () => adapter.dispose() };
  rigs.push(rig);
  return rig;
}

/** One rig whose chart shows `symbol` on `timeframe`, the selection an older page must belong to. */
function createHistoryRig(symbol: string, timeframe: string): Rig {
  const rig = createRig();
  rig.session.currentSymbol.current = symbol;
  rig.session.currentTimeframe.current = timeframe;
  return rig;
}

/** Opens a tick read of EURUSD over the saved bars a restored chart still shows, with no chart on screen. */
function openOverSavedBars(rig: Rig): void {
  rig.workspace.chart.current = null;
  rig.session.setSavedBarsShown(true);
  rig.session.targetSymbol.current = 'EURUSD';
  rig.session.requestedTickIntervalRef.current = 'T10';
  rig.runtime.onMarketSnapshot({
    payload: { symbol: 'EURUSD', timeframe: 'M1', complete: true, candles: NATIVE_PAGE_CANDLES },
  });
}

/** Hands the runtime the EURUSD quotes of `instantsMs`, in that order. */
function hearQuotes(rig: Rig, ...instantsMs: number[]): void {
  for (const timeMs of instantsMs) {
    rig.runtime.onQuoteUpdate({ payload: quoteOf(timeMs) });
  }
}

/** Delivers the opening draw `bars` of the EURUSD T10 tick read in flight. */
function drawOpening(rig: Rig, bars: ChartTickBar[]): void {
  const opening: ChartTickBarsEvent = { symbol: 'EURUSD', interval: 'T10', phase: 'opening', bars, more: false };
  rig.bridge.deliver('chart-tick-bars', opening);
}

/** Lets the tick port's awaited listener registration and the command it then sends settle. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  // Every frame stays queued, so a quote or candle waiting for the next paint never lands mid-case.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const rig of rigs.splice(0)) {
    rig.dispose();
  }
});

const MISSING_COLLABORATORS = [
  { label: 'an adapter', absent: 'adapter' },
  { label: 'a chart', absent: 'chart' },
] as const;

for (const missing of MISSING_COLLABORATORS) {
  test(`a matching older page settles without ${missing.label}`, () => {
    const rig = createHistoryRig('EURUSD', 'M15');
    rig.runtime.requestOlderHistory(FIRST_ANCHOR_MS);
    if (missing.absent === 'adapter') {
      rig.workspace.adapterRef.current = null;
    } else {
      rig.workspace.chart.current = null;
    }
    const page = pageOf({
      symbol: 'EURUSD',
      timeframe: 'M15',
      beforeMs: FIRST_ANCHOR_MS,
      complete: false,
      candles: NATIVE_PAGE_CANDLES,
    });

    expect(() => rig.runtime.onHistoryPage(page)).not.toThrow();
    rig.runtime.requestOlderHistory(SECOND_ANCHOR_MS);

    const adapterPresent = missing.absent !== 'adapter';
    // The adapter that is there took the page, so the next ask reached the host; its absence blocks it.
    expect(rig.pages.map((request) => request.beforeMs)).toEqual(
      adapterPresent ? [FIRST_ANCHOR_MS, SECOND_ANCHOR_MS] : [FIRST_ANCHOR_MS],
    );
    // The chart that is there took the page; a missing chart takes nothing instead of failing the page.
    expect(rig.chart.appended).toEqual(adapterPresent ? [] : [{ candles: NATIVE_PAGE_CANDLES, complete: false }]);
  });
}

test('an aggregated interval prepends the blocks its base page groups', () => {
  const rig = createHistoryRig('EURUSD', 'M7');
  rig.runtime.requestOlderHistory(FIRST_ANCHOR_MS);
  const page = pageOf({
    symbol: 'EURUSD',
    timeframe: 'M1',
    beforeMs: FIRST_ANCHOR_MS,
    complete: true,
    candles: BASE_M1_CANDLES,
  });

  rig.runtime.onHistoryPage(page);

  expect(rig.chart.appended).toEqual([{ candles: AGGREGATED_M7_CANDLES, complete: true }]);
});

test('each profile event reaches its own channel under its own name', async () => {
  const rig = createRig();
  const unlistens = rig.runtime.forwardMarketDataEvents();
  await Promise.all(unlistens);
  const received = subscribeProfiles(rig.session);

  expect(unlistens).toHaveLength(PROFILE_CASES.length);
  expect(rig.bridge.listened).toEqual(PROFILE_CASES.map((entry) => entry.eventName));
  for (const profileCase of PROFILE_CASES) {
    rig.bridge.deliver(profileCase.eventName, profileCase.payload);
    expect(received[profileCase.channel], profileCase.eventName).toEqual([profileCase.payload]);
  }
});

test('a disposed run forwards no profile event', async () => {
  const rig = createRig();
  await Promise.all(rig.runtime.forwardMarketDataEvents());
  const received = subscribeProfiles(rig.session);

  rig.bridge.deliver('tick-profile', PROFILE);
  rig.run.disposed = true;
  rig.bridge.deliver('tick-profile', LIVE_PROFILE);

  expect(received.profile).toEqual([PROFILE]);
});

test('a disposed run ignores symbol metadata', () => {
  const rig = createRig();
  rig.session.currentSymbol.current = 'EURUSD';
  rig.run.disposed = true;

  rig.runtime.onSymbolInfo({ payload: brokerSymbol('EURUSD') });

  expect(rig.session.stores.market.getState().instrument).toBeUndefined();
});

test('symbol metadata is applied only for the expected symbol', () => {
  const rig = createRig();
  rig.session.currentSymbol.current = 'EURUSD';

  rig.runtime.onSymbolInfo({ payload: brokerSymbol('GBPUSD') });
  expect(rig.session.stores.market.getState().instrument).toBeUndefined();

  rig.runtime.onSymbolInfo({ payload: brokerSymbol('EURUSD') });
  expect(rig.session.stores.market.getState().instrument).toEqual(brokerSymbol('EURUSD'));
});

test('a disposed run takes no quote', () => {
  const rig = createRig();
  rig.session.currentSymbol.current = 'EURUSD';
  rig.run.disposed = true;

  rig.runtime.onQuoteUpdate({ payload: quoteOf(FIRST_QUOTE_MS) });

  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
});

test('a tick read asks the host from the newest quoted instant', async () => {
  const rig = createRig();
  rig.session.currentSymbol.current = 'EURUSD';
  rig.session.targetSymbol.current = 'EURUSD';
  rig.session.setStatus({ state: 'connected' });

  rig.runtime.onQuoteUpdate({ payload: quoteOf(FIRST_QUOTE_MS) });
  // The second quote waits for the frame, so only the note tickBars made before the gate carries its instant.
  rig.runtime.onQuoteUpdate({ payload: quoteOf(NEWEST_QUOTE_MS) });
  expect(rig.session.stores.quote.getState().quote?.timeMs).toBe(FIRST_QUOTE_MS);

  await rig.session.actions.requestInterval('T10');
  await flushMicrotasks();

  expect(rig.bridge.invocations.find((entry) => entry.command === 'show_chart_tick_bars')?.args).toEqual({
    symbol: 'EURUSD',
    interval: 'T10',
    grouping: { kind: 'ticks', count: 10 },
    priceBasis: null,
    paneBars: PANE_BARS,
    newestMs: NEWEST_QUOTE_MS,
  });
});

test('the newest quote heard while a tick read opens over saved bars lands once its bars are drawn', () => {
  const rig = createRig();
  openOverSavedBars(rig);
  hearQuotes(rig, FIRST_QUOTE_MS, NEWEST_QUOTE_MS);
  expect(rig.session.stores.quote.getState().quote).toBeUndefined();

  drawOpening(rig, OPENING_BARS);

  expect(rig.session.stores.quote.getState().quote).toEqual(quoteOf(NEWEST_QUOTE_MS));
});

test('a quote of another symbol heard while a tick read opens never lands', () => {
  const rig = createRig();
  openOverSavedBars(rig);
  rig.runtime.onQuoteUpdate({ payload: { ...quoteOf(FIRST_QUOTE_MS), symbol: 'GBPUSD' } });

  drawOpening(rig, OPENING_BARS);

  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
});

test('a tick read that finds no tick drops the quote it heard', () => {
  const rig = createRig();
  openOverSavedBars(rig);
  hearQuotes(rig, FIRST_QUOTE_MS);

  drawOpening(rig, []);

  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
});

test('a quote heard by a read the session reset never lands on the next read', () => {
  const rig = createRig();
  openOverSavedBars(rig);
  hearQuotes(rig, FIRST_QUOTE_MS);
  rig.runtime.resetTickBars();
  openOverSavedBars(rig);

  drawOpening(rig, OPENING_BARS);

  expect(rig.session.stores.quote.getState().quote).toBeUndefined();
});
