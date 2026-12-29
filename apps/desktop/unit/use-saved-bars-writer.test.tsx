// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { SavedBarsTarget } from '../src/features/bridge/savedBars/savedBarsTransport';
import { useSavedBarsWriter } from '../src/features/bridge/savedBars/useSavedBarsWriter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { HISTORY_BARS } from '../src/shared/bridge/config';
import type { AccountSnapshot, Candle, MarketSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { accountOf, candleOf, marketSnapshotOf } from './helpers/tradingData';

type ChartRef = RefObject<ChartController | null>;

const SYMBOL = 'EURUSD';
const INTERVAL = 'M1';

/** The account the chart is bound to, so its bars are saved under a named identity. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  marginMode: 0,
  currencyDigits: undefined,
});

/** The identity the bars of this account are cached under. */
const ACCOUNT_KEY = `${ACCOUNT.accountLogin}@${ACCOUNT.brokerServer}`;

/** The window the account last watched, the one the chart must show for its bars to be saved. */
const SAVED_WINDOW: LastChartSelection = { symbol: SYMBOL, timeframe: INTERVAL };

/** The target every saved picture of the cases below belongs to. */
const TARGET: SavedBarsTarget = { accountKey: ACCOUNT_KEY, symbol: SYMBOL, interval: INTERVAL };

/** The pace the writer checks whether the newest bar moved at, as its own `SAVE_PACE_MS` sets it. */
const SAVE_PACE_MS = 10_000;

/** One bar of the chart's newest window. */
function barAt(timeMs: number, close: string): Candle {
  return candleOf({ timeMs, close, tickVolume: 12, realVolume: 0 });
}

const FIRST_BAR = barAt(1_700_000_000_000, '1.08510');
const SECOND_BAR = barAt(1_700_000_060_000, '1.08520');
const NEXT_BAR = barAt(1_700_000_120_000, '1.08530');

/** The bars the chart holds at mount: two of them, the second the newest. */
const MOUNT_BARS: readonly Candle[] = [FIRST_BAR, SECOND_BAR];

/** The host each case runs against; it answers the cache save unless a case says otherwise. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ save_cached_bars: () => undefined });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  host.restore();
});

/** The newest window one chart holds, and every limit the writer has asked it for. */
interface ChartBars {
  /** The bars the window holds; a case moves them the way live bars would. */
  candles: readonly Candle[];
  /** The limits of the windows asked for, in order. */
  limits: number[];
}

/** A chart controller whose one recorded work answers the bars the case holds. */
function chartOf(bars: ChartBars): ChartController {
  return {
    newestCandles: (limit: number) => {
      bars.limits.push(limit);
      return bars.candles;
    },
  } as unknown as ChartController;
}

/** One writer's world: the bars its chart holds, its saved windows and the session it reads. */
interface WriterRig {
  readonly session: BridgeSession;
  readonly workspace: ChartWorkspace;
  readonly bars: ChartBars;
  /** The windows the chart's selection record answers, keyed by the account it is asked for. */
  readonly saved: Map<string | undefined, LastChartSelection>;
  readonly chart: ChartRef;
}

/** A chart bound to one account, showing its saved window, with bars ready to be saved. */
function writerRig(): WriterRig {
  const workspace = createChartWorkspace();
  const bars: ChartBars = { candles: MOUNT_BARS, limits: [] };
  workspace.chart.current = chartOf(bars);
  const saved = new Map<string | undefined, LastChartSelection>([[ACCOUNT_KEY, SAVED_WINDOW]]);
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
    selectionStorage: {
      load: (accountKey) => saved.get(accountKey),
      save: (accountKey, selection) => {
        saved.set(accountKey, selection);
      },
    },
  });
  session.currentSymbol.current = SYMBOL;
  session.currentTimeframe.current = INTERVAL;
  session.setAccount(ACCOUNT);
  return { session, workspace, bars, saved, chart: workspace.chart };
}

/** The mounted writer: what a case renders again with another chart and what it unmounts. */
interface MountedWriter {
  /** Renders the writer on another chart ref, the way a chart's lifecycle swaps it. */
  rerender(chart: ChartRef): void;
  /** Unmounts the writer, running the effect's clean-up. */
  unmount(): void;
}

/** Renders the writer on the rig's chart, the way a chart's lifecycle mounts it. */
function mountWriter(rig: WriterRig): MountedWriter {
  const rendered = renderHook(
    ({ chart }: { chart: ChartRef }) =>
      useSavedBarsWriter({ chart, chartBridge: rig.workspace.chartBridge }, rig.session),
    { initialProps: { chart: rig.chart } },
  );
  return {
    rerender: (chart) => rendered.rerender({ chart }),
    unmount: () => rendered.unmount(),
  };
}

/** Drains the microtasks a sent command and its answer travel on. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) {
    await Promise.resolve();
  }
}

/** A market snapshot as the bridge publishes it: a fresh object for every piece of news. */
function liveSnapshot(): MarketSnapshot {
  return marketSnapshotOf({ symbol: SYMBOL, timeframe: INTERVAL, complete: false });
}

/** Publishes one new snapshot, the way the bridge's market event reaches the store. */
function publishSnapshot(rig: WriterRig): void {
  act(() => {
    rig.session.setSnapshot(liveSnapshot());
  });
}

/** Unmounts the writer inside the act its readers expect. */
function unmountWriter(writer: MountedWriter): void {
  act(() => {
    writer.unmount();
  });
}

/** Lets the writer's pace check run, the way `SAVE_PACE_MS` of elapsed time does. */
function advancePace(): void {
  act(() => {
    vi.advanceTimersByTime(SAVE_PACE_MS);
  });
}

/** The one command a save sends, carrying the bars at the host's whole milliseconds. */
function saveCall(candles: readonly Candle[]): TauriCall {
  const bars = candles.map((candle) => ({ ...candle, timeMs: Math.round(candle.timeMs) }));
  return { command: 'save_cached_bars', payload: { ...TARGET, bars } };
}

test('a new market snapshot saves the chart bars under the account, symbol and interval', async () => {
  const rig = writerRig();
  mountWriter(rig);
  await settle();
  expect(host.calls).toEqual([]);

  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);
  expect(rig.bars.limits).toEqual([HISTORY_BARS]);
});

test('a market store change that leaves the snapshot alone saves nothing', async () => {
  const rig = writerRig();
  mountWriter(rig);

  act(() => {
    rig.session.setChartError('History request could not be sent.');
  });
  await settle();

  expect(host.calls).toEqual([]);
});

test('a snapshot publishing the bars already saved writes nothing', async () => {
  const rig = writerRig();
  mountWriter(rig);

  publishSnapshot(rig);
  await settle();
  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);
});

test('a snapshot whose newest bar moved saves the moved bars', async () => {
  const rig = writerRig();
  mountWriter(rig);

  publishSnapshot(rig);
  await settle();
  rig.bars.candles = [...MOUNT_BARS, NEXT_BAR];
  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS), saveCall([...MOUNT_BARS, NEXT_BAR])]);
});

test('a snapshot whose bars changed under the same newest bar saves them', async () => {
  const rig = writerRig();
  mountWriter(rig);

  publishSnapshot(rig);
  await settle();
  rig.bars.candles = [SECOND_BAR];
  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS), saveCall([SECOND_BAR])]);
});

/** One state in which the writer has nothing it may save. */
interface SilentCase {
  readonly name: string;
  /** Leaves the rig as the case says; the snapshot published afterwards asks for a save. */
  readonly arrange: (rig: WriterRig) => void;
}

/** Every state in which a snapshot must leave the cache untouched. */
const SILENT_CASES: readonly SilentCase[] = [
  {
    name: 'the symbol is not chosen yet',
    arrange: (rig) => {
      rig.session.currentSymbol.current = undefined;
    },
  },
  {
    name: 'the interval is not chosen yet',
    arrange: (rig) => {
      rig.session.currentTimeframe.current = undefined;
    },
  },
  {
    name: 'the symbol is blank, as the window saved for the account is',
    arrange: (rig) => {
      rig.session.currentSymbol.current = '';
      rig.saved.set(ACCOUNT_KEY, { symbol: '', timeframe: INTERVAL });
    },
  },
  {
    name: 'the interval is blank, as the window saved for the account is',
    arrange: (rig) => {
      rig.session.currentTimeframe.current = '';
      rig.saved.set(ACCOUNT_KEY, { symbol: SYMBOL, timeframe: '' });
    },
  },
  {
    name: 'the chart has no controller yet',
    arrange: (rig) => {
      rig.workspace.chart.current = null;
    },
  },
  {
    name: 'the account is unknown, though a window answers the nameless key',
    arrange: (rig) => {
      rig.session.setAccount(undefined);
      rig.saved.set(undefined, SAVED_WINDOW);
    },
  },
  {
    name: 'the account login is blank, though a window answers the nameless key',
    arrange: (rig) => {
      rig.session.setAccount({ ...ACCOUNT, accountLogin: '  ' });
      rig.saved.set(undefined, SAVED_WINDOW);
    },
  },
  {
    name: 'the account server is blank, though a window answers the nameless key',
    arrange: (rig) => {
      rig.session.setAccount({ ...ACCOUNT, brokerServer: '' });
      rig.saved.set(undefined, SAVED_WINDOW);
    },
  },
  {
    name: 'no window was ever saved for the account',
    arrange: (rig) => {
      rig.saved.delete(ACCOUNT_KEY);
    },
  },
  {
    name: 'the window saved for the account shows another symbol',
    arrange: (rig) => {
      rig.saved.set(ACCOUNT_KEY, { symbol: 'GBPUSD', timeframe: INTERVAL });
    },
  },
  {
    name: 'the window saved for the account shows another interval',
    arrange: (rig) => {
      rig.saved.set(ACCOUNT_KEY, { symbol: SYMBOL, timeframe: 'M5' });
    },
  },
  {
    name: 'the chart holds no bars',
    arrange: (rig) => {
      rig.bars.candles = [];
    },
  },
];

for (const silent of SILENT_CASES) {
  test(`nothing is saved while ${silent.name}`, async () => {
    const rig = writerRig();
    silent.arrange(rig);
    mountWriter(rig);

    publishSnapshot(rig);
    await settle();

    expect(host.calls).toEqual([]);
  });
}

test('a failed save warns once with the cache message, however many saves fail', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  host.replies.save_cached_bars = () => {
    throw new Error('the cache refused the bars');
  };
  const rig = writerRig();
  const writer = mountWriter(rig);

  publishSnapshot(rig);
  await settle();

  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith('Chart bars could not be saved to the cache:', expect.anything());

  unmountWriter(writer);
  await settle();

  // Leaving the chart saved once more and failed once more, so both attempts reached the host.
  expect(host.calls).toHaveLength(2);
  expect(warn).toHaveBeenCalledTimes(1);
});

test('the pace check saves the bars only once their newest bar has moved', async () => {
  vi.useFakeTimers();
  const rig = writerRig();
  mountWriter(rig);

  advancePace();
  await settle();
  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);

  advancePace();
  await settle();
  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);

  rig.bars.candles = [...MOUNT_BARS, NEXT_BAR];
  advancePace();
  await settle();
  expect(host.calls).toEqual([saveCall(MOUNT_BARS), saveCall([...MOUNT_BARS, NEXT_BAR])]);
});

test('the pace check saves nothing while the bars cannot be named', async () => {
  vi.useFakeTimers();
  const rig = writerRig();
  rig.session.currentSymbol.current = undefined;
  mountWriter(rig);

  advancePace();
  await settle();

  expect(host.calls).toEqual([]);
});

test('leaving the chart saves the newest bars it holds', async () => {
  const rig = writerRig();
  const writer = mountWriter(rig);
  expect(host.calls).toEqual([]);

  unmountWriter(writer);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);
});

test('a snapshot published after the chart is gone saves nothing', async () => {
  const rig = writerRig();
  const writer = mountWriter(rig);
  unmountWriter(writer);
  await settle();

  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);
});

test('a newest bar that moves after the chart is gone saves nothing', async () => {
  vi.useFakeTimers();
  const rig = writerRig();
  const writer = mountWriter(rig);
  unmountWriter(writer);
  await settle();
  rig.bars.candles = [...MOUNT_BARS, NEXT_BAR];

  advancePace();
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);
});

test('a chart given anew is watched, so its own bars are the ones saved', async () => {
  const rig = writerRig();
  const nextBars: ChartBars = { candles: [NEXT_BAR], limits: [] };
  const nextChart: ChartRef = { current: chartOf(nextBars) };
  const writer = mountWriter(rig);

  act(() => {
    writer.rerender(nextChart);
  });
  await settle();
  // The chart handed over saves its own bars on the way out.
  expect(host.calls).toEqual([saveCall(MOUNT_BARS)]);

  publishSnapshot(rig);
  await settle();

  expect(host.calls).toEqual([saveCall(MOUNT_BARS), saveCall([NEXT_BAR])]);
});
