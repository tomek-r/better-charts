// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup, type BridgeStartup } from '../src/features/bridge/bridgeStartup';
import { useChartBridgeEffects } from '../src/features/bridge/useChartBridgeEffects';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import type { BridgeStatus, HistoryUnavailable, MarketSnapshot, SelectionFallback } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { connectedStatusOf, marketSnapshotOf } from './helpers/tradingData';

const SHARED_CONNECTED: BridgeStatus = connectedStatusOf({ marketSession: undefined, supportedTimeframes: ['M1'] });
const FETCHED_WINDOW: MarketSnapshot = marketSnapshotOf({ timeframe: 'M1' });
const UNREAD_SNAPSHOT: MarketSnapshot = { complete: false, candles: [] };
const FALLBACK: SelectionFallback = { symbol: 'GBPUSD', timeframe: 'M1', shownSymbol: 'EURUSD' };
const FALLBACK_MESSAGE = 'GBPUSD is not available on this account — showing EURUSD';
const UNAVAILABLE: HistoryUnavailable = { symbol: 'EURUSD', timeframe: 'M1' };

let tauriHost: TauriHost;

beforeEach(() => {
  tauriHost = createTauriHost({
    get_market_snapshot: () => FETCHED_WINDOW,
    get_quote_snapshot: () => null,
    load_cached_bars: () => [],
    stop_chart_tick_bars: () => undefined,
  });
});

afterEach(() => {
  cleanup();
  tauriHost.restore();
});

/** One macrotask, so every promise reaction the host and the effect queued has run. */
const nextTask = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

async function drainHost(): Promise<void> {
  await act(async () => {
    await nextTask();
  });
}

const sendEvent = async (event: string, payload: unknown): Promise<void> => {
  await act(async () => {
    await tauriHost.emit(event, payload);
    await nextTask();
  });
};

interface ChartEffectRig {
  readonly session: BridgeSession;
  readonly startup: BridgeStartup;
  unmount(): void;
}

/**
 * Mounts the chart's bridge effect on a shared connection store holding `sharedStatus`, with neither a chart
 * pane nor an adapter attached, so the run's own state application decides everything the test sees.
 */
function mountChartEffect(sharedStatus: BridgeStatus | undefined): ChartEffectRig {
  const startup = createBridgeStartup();
  const workspace = createChartWorkspace();
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup },
    workspace,
    selectionStorage: { load: () => undefined, save: () => undefined },
  });
  if (sharedStatus !== undefined) {
    session.setStatus(sharedStatus);
  }
  const hook = renderHook(() =>
    useChartBridgeEffects(session, {
      chart: workspace.chart,
      adapterRef: workspace.adapterRef,
      chartBridge: workspace.chartBridge,
      startup,
    }),
  );
  return { session, startup, unmount: () => hook.unmount() };
}

/** Mounts the chart's effect and lets the host's first reads land, so the case starts from the held state. */
async function mountDrained(sharedStatus: BridgeStatus | undefined): Promise<ChartEffectRig> {
  const rig = mountChartEffect(sharedStatus);
  await drainHost();
  return rig;
}

/** Settles the startup the held chart state waits on, then lets the effect take it. */
async function settleStartupAndDrain(rig: ChartEffectRig): Promise<void> {
  act(() => {
    rig.startup.settle(true);
  });
  await drainHost();
}

/** Asserts the chart still holds its unread snapshot and reports no error for an event it held back. */
function expectChartStateHeld(rig: ChartEffectRig): void {
  const marketState = rig.session.stores.market.getState();
  expect(marketState.snapshot).toStrictEqual(UNREAD_SNAPSHOT);
  expect(marketState.chartError).toBeUndefined();
}

test('holds an event back until the chart state is on screen, even on a connected shared bridge', async () => {
  const rig = await mountDrained(SHARED_CONNECTED);

  await sendEvent('selection-fallback', FALLBACK);

  expectChartStateHeld(rig);

  await settleStartupAndDrain(rig);

  expect(rig.session.stores.market.getState().snapshot).toStrictEqual(FETCHED_WINDOW);
  expect(rig.session.stores.market.getState().chartError).toBe(FALLBACK_MESSAGE);
});

test('handles no event after unmounting before the chart state arrived', async () => {
  const rig = await mountDrained(SHARED_CONNECTED);

  act(() => {
    rig.unmount();
  });
  await settleStartupAndDrain(rig);
  await sendEvent('selection-fallback', FALLBACK);

  expectChartStateHeld(rig);
});

interface SharedStatusCase {
  readonly name: string;
  /** The shared status the chart state carries when it applies; undefined leaves the store's own start. */
  readonly sharedStatus: BridgeStatus | undefined;
  readonly handled: HistoryUnavailable | undefined;
}

const STATUS_CASES: readonly SharedStatusCase[] = [
  { name: 'connected', sharedStatus: SHARED_CONNECTED, handled: UNAVAILABLE },
  { name: 'disconnected', sharedStatus: undefined, handled: undefined },
];

for (const statusCase of STATUS_CASES) {
  test(`a ${statusCase.name} shared status decides whether the chart handles events`, async () => {
    const rig = await mountDrained(undefined);
    const sharedStatus = statusCase.sharedStatus;
    if (sharedStatus !== undefined) {
      act(() => {
        rig.session.setStatus(sharedStatus);
      });
    }
    await settleStartupAndDrain(rig);

    await sendEvent('history-unavailable', UNAVAILABLE);

    expect(rig.session.stores.market.getState().snapshot).toStrictEqual(FETCHED_WINDOW);
    expect(rig.session.stores.market.getState().historyUnavailable).toStrictEqual(statusCase.handled);
  });
}
