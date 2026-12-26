// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope, useBridgeSessionRuntime } from '../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession, type BridgeSessionState } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createBridgeMarketRuntime } from '../src/features/bridge/market/bridgeMarketRuntime';
import type { ChartTickBars } from '../src/features/bridge/market/chartTickBars';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { BarUpdate, BridgeStatus, Candle } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost, type TauriReplies } from './helpers/tauriHost';

/** The symbol the chart on screen draws. */
const SYMBOL = 'EURUSD';
/** A native MT5 timeframe, whose live bars the bridge publishes as candles. */
const NATIVE_TIMEFRAME = 'M1';
/** An interval the chart groups from `M1` candles, which the bridge never serves itself. */
const AGGREGATED_TIMEFRAME = 'M7';
/** A tick-built interval: its bars are built from raw ticks, never from a candle of any MT5 series. */
const TICK_INTERVAL = 'T10';

/** The server-time midnight of 2023-11-14, which the minute grid counts its blocks from. */
const DAY_START_MS = 1_699_920_000_000;
/** The 7-minute block opening 190 blocks of 420_000 ms after that midnight. */
const BLOCK_START_MS = DAY_START_MS + 190 * 420_000;
/** One minute into that block: a base candle's own time, at the block's start plus 60_000 ms. */
const BASE_BAR_MS = BLOCK_START_MS + 60_000;

/** The host answers the two commands a tick read sends, so its listener never rejects. */
const TICK_BARS_REPLIES: TauriReplies = {
  show_chart_tick_bars: () => null,
  stop_chart_tick_bars: () => null,
};

/** The host each case runs against. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost(TICK_BARS_REPLIES);
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A candle of the native minute series, its prices the valid OHLC the chart draws. */
function candleAt(timeMs: number, close: string): Candle {
  return {
    timeMs,
    open: '1.10000',
    high: '1.10100',
    low: '1.09900',
    close,
    tickVolume: 10,
    spread: 0,
    realVolume: 0,
  };
}

/** One live bar of `symbol`'s `timeframe` series, as the bridge publishes it. */
function barUpdateOf(candle: Candle, symbol = SYMBOL, timeframe = NATIVE_TIMEFRAME): BarUpdate {
  return { symbol, timeframe, candle };
}

/** A live candle of the native series, one minute into its aggregated block. */
const NATIVE_CANDLE = candleAt(BASE_BAR_MS, '1.10050');

/** What a case sets up before the run starts hearing the bridge. */
interface RigSetup {
  readonly disposed?: boolean;
  readonly bridgeState?: BridgeStatus['state'];
  readonly chartOpen?: boolean;
}

interface RuntimeRig {
  /** The market runtime of one bridge effect run, built on a real session and a real chart workspace. */
  readonly runtime: ReturnType<typeof createBridgeMarketRuntime>;
  /** The chart session the runtime reads and writes. */
  readonly session: BridgeSessionState;
  /** The slot the run published its tick bar source into. */
  readonly tickBarsRef: { current: ChartTickBars | null };
  /** The animation frames the runtime asked the browser for, oldest first. */
  readonly frames: FrameRequestCallback[];
  /** The candles the chart's live update was handed, in order. */
  readonly drawnCandles: Candle[];
  /** Puts `symbol`'s `timeframe` on screen, as an accepted snapshot does. */
  showSelection(symbol: string, timeframe: string | undefined): void;
  /** Delivers one live bar update from the bridge. */
  sendBar(update: BarUpdate | Candle): void;
  /** Runs the oldest queued frame, as the browser paints it. */
  paintNextFrame(): void;
}

/** A chart that records the candles its live update is handed and measures no pane of its own. */
function recordingChart(drawn: Candle[]): ChartController {
  return {
    initialHistoryBars: () => 100,
    updateCandle: (candle: Candle) => {
      drawn.push(candle);
    },
  } as unknown as ChartController;
}

/** Builds one run's runtime over a fresh session, workspace and frame queue, as the app's effect does. */
function createRuntimeRig(setup: RigSetup = {}): RuntimeRig {
  const workspace = createChartWorkspace();
  const drawnCandles: Candle[] = [];
  if (setup.chartOpen !== false) {
    workspace.chart.current = recordingChart(drawnCandles);
  }
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BridgeSessionScope session={session}>{children}</BridgeSessionScope>
  );
  const hook = renderHook(() => useBridgeSessionRuntime(), { wrapper });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', vi.fn<(handle: number) => void>());
  const tickBarsRef: { current: ChartTickBars | null } = { current: null };
  const runtime = createBridgeMarketRuntime(
    { disposed: setup.disposed ?? false, bridgeState: setup.bridgeState ?? 'connected' },
    hook.result.current,
    workspace,
    tickBarsRef,
    { onWindowFailed: () => false, onWindowAccepted: () => undefined },
  );
  return {
    runtime,
    session: hook.result.current,
    tickBarsRef,
    frames,
    drawnCandles,
    showSelection: (symbol, timeframe) => {
      session.currentSymbol.current = symbol;
      session.currentTimeframe.current = timeframe;
    },
    sendBar: (update) => runtime.onBarUpdate({ payload: update }),
    paintNextFrame: () => {
      const frame = frames.shift();
      if (frame === undefined) {
        throw new Error('the runtime queued no animation frame');
      }
      frame(0);
    },
  };
}

/** The tick bar source the run published into the slot the session commands it through. */
function publishedTickBars(slot: { current: ChartTickBars | null }): ChartTickBars {
  const source = slot.current;
  if (source === null) {
    throw new Error('the run published no tick bar source');
  }
  return source;
}

/** Opens a tick read of the interval on screen and records it as the interval the session is owed. */
function openTickRead(rig: RuntimeRig): ChartTickBars {
  const source = publishedTickBars(rig.tickBarsRef);
  source.show(SYMBOL, TICK_INTERVAL);
  rig.session.requestedTickIntervalRef.current = TICK_INTERVAL;
  return source;
}

/** Draws one live candle of the native selection on screen, painting the frame that takes it. */
function drawLiveCandle(rig: RuntimeRig, candle: Candle): void {
  rig.sendBar(barUpdateOf(candle));
  act(() => {
    rig.paintNextFrame();
  });
}

/** What one case puts between a live bar and the chart on screen; the test name reads it after "when". */
interface DroppedCase {
  readonly blockedBy: string;
  readonly setup?: RigSetup;
  /** The interval the chart shows; undefined while the session has no selection at all. */
  readonly timeframe: string | undefined;
  /** The live bar as it arrives; a bar of the native series unless the case sends another shape. */
  readonly bar?: BarUpdate | Candle;
}

/** A candle whose high sits below its open, which the chart refuses to draw. */
const HIGH_BELOW_OPEN: Candle = { ...NATIVE_CANDLE, high: '1.09000' };

/** Every way a live bar arrives that the chart on screen must not draw. */
const DROPPED_BARS: readonly DroppedCase[] = [
  { blockedBy: 'the run is disposed', setup: { disposed: true }, timeframe: NATIVE_TIMEFRAME },
  { blockedBy: 'the bridge is disconnected', setup: { bridgeState: 'disconnected' }, timeframe: NATIVE_TIMEFRAME },
  { blockedBy: 'the chart has no controller', setup: { chartOpen: false }, timeframe: NATIVE_TIMEFRAME },
  { blockedBy: 'no interval is shown', timeframe: undefined, bar: NATIVE_CANDLE },
  { blockedBy: 'a tick-built interval is shown', timeframe: TICK_INTERVAL, bar: NATIVE_CANDLE },
  {
    blockedBy: 'the bar names another symbol',
    timeframe: NATIVE_TIMEFRAME,
    bar: barUpdateOf(NATIVE_CANDLE, 'GBPUSD'),
  },
  {
    blockedBy: 'the bar names another series',
    timeframe: NATIVE_TIMEFRAME,
    bar: barUpdateOf(NATIVE_CANDLE, SYMBOL, 'M5'),
  },
  {
    blockedBy: 'the chart cannot draw its OHLC',
    timeframe: NATIVE_TIMEFRAME,
    bar: barUpdateOf(HIGH_BELOW_OPEN),
  },
];

for (const dropped of DROPPED_BARS) {
  test(`a live bar is not drawn when ${dropped.blockedBy}`, () => {
    const rig = createRuntimeRig(dropped.setup);
    rig.showSelection(SYMBOL, dropped.timeframe);
    rig.sendBar(dropped.bar ?? barUpdateOf(NATIVE_CANDLE));

    expect(rig.session.latestCandleRef.current).toBeUndefined();
    expect(rig.frames).toHaveLength(0);
  });
}

test('a live base candle of an aggregated interval draws the candle of its block', () => {
  const rig = createRuntimeRig();
  rig.showSelection(SYMBOL, AGGREGATED_TIMEFRAME);
  const blockCandle: Candle = { ...NATIVE_CANDLE, timeMs: BLOCK_START_MS };

  rig.sendBar(barUpdateOf(NATIVE_CANDLE));

  expect(rig.session.latestCandleRef.current).toStrictEqual(blockCandle);
  act(() => {
    rig.paintNextFrame();
  });
  expect(rig.drawnCandles).toStrictEqual([blockCandle]);
});

/** A live candle sent after the newest one on screen: its own instant, a later one or an earlier one. */
interface LaterCase {
  readonly title: string;
  readonly candle: Candle;
  /** Whether the chart takes the candle, which it replaces or follows `NATIVE_CANDLE` with. */
  readonly drawn: boolean;
}

const LATER_CANDLES: readonly LaterCase[] = [
  {
    title: 'a live candle of the newest candle instant replaces it',
    candle: candleAt(BASE_BAR_MS, '1.10060'),
    drawn: true,
  },
  {
    title: 'a live candle newer than the newest candle drawn is drawn',
    candle: candleAt(BASE_BAR_MS + 60_000, '1.10070'),
    drawn: true,
  },
  {
    title: 'a live candle older than the newest candle drawn is dropped',
    candle: candleAt(BASE_BAR_MS - 60_000, '1.10040'),
    drawn: false,
  },
];

for (const later of LATER_CANDLES) {
  test(later.title, () => {
    const rig = createRuntimeRig();
    rig.showSelection(SYMBOL, NATIVE_TIMEFRAME);
    drawLiveCandle(rig, NATIVE_CANDLE);

    rig.sendBar(barUpdateOf(later.candle));

    expect(rig.session.latestCandleRef.current).toStrictEqual(later.drawn ? later.candle : NATIVE_CANDLE);
    expect(rig.frames).toHaveLength(later.drawn ? 1 : 0);
    if (later.drawn) {
      act(() => {
        rig.paintNextFrame();
      });
      expect(rig.drawnCandles).toStrictEqual([NATIVE_CANDLE, later.candle]);
    }
  });
}

test('resetTickBars stops the tick read and forgets the interval the session was owed', () => {
  const rig = createRuntimeRig();
  const source = openTickRead(rig);
  act(() => {
    rig.session.stores.market.setters.setSymbolLoading(true);
    rig.session.stores.market.setters.setTickPickPending(true);
  });
  // The read is open and the pick still waits for its opening draw.
  expect(source.isShowing(SYMBOL, TICK_INTERVAL)).toBe(true);
  expect(rig.session.stores.market.getState().symbolLoading).toBe(true);

  act(() => {
    rig.runtime.resetTickBars();
  });

  expect(rig.session.requestedTickIntervalRef.current).toBeNull();
  expect(source.isShowing(SYMBOL, TICK_INTERVAL)).toBe(false);
  expect(rig.session.stores.market.getState().symbolLoading).toBe(false);
  expect(rig.session.stores.market.getState().tickPickPending).toBe(false);
});

test('disposeTickBars stops the read and unpublishes the source the run published', () => {
  const rig = createRuntimeRig();
  const source = openTickRead(rig);
  expect(source.isShowing(SYMBOL, TICK_INTERVAL)).toBe(true);

  act(() => {
    rig.runtime.disposeTickBars();
  });

  expect(rig.tickBarsRef.current).toBeNull();
  expect(rig.session.requestedTickIntervalRef.current).toBeNull();
  expect(source.isShowing(SYMBOL, TICK_INTERVAL)).toBe(false);
});

test('disposeTickBars leaves the source another run published in the slot', () => {
  const rig = createRuntimeRig();
  const source = openTickRead(rig);
  const otherRun = createRuntimeRig();
  const foreignSource = publishedTickBars(otherRun.tickBarsRef);
  rig.tickBarsRef.current = foreignSource;

  act(() => {
    rig.runtime.disposeTickBars();
  });

  expect(rig.tickBarsRef.current).toBe(foreignSource);
  expect(source.isShowing(SYMBOL, TICK_INTERVAL)).toBe(false);
});
