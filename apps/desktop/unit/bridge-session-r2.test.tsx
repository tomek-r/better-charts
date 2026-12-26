// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createBridgeSession, type BridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';

/** The symbol the chart shows and the MT5 timeframe the user picks. */
const SYMBOL = 'EURUSD';
const TIMEFRAME = 'M15';
/** What the pane measures: apart from INITIAL_HISTORY_BARS, so a measurement shows in the request it makes. */
const MEASURED_BARS = 420;
/** The failure the session writes for a window its adapter could not send. */
const HISTORY_FAILURE = 'History request could not be sent.';

/** One history request the adapter handed to its transport. */
interface SentHistory {
  readonly symbol: string;
  readonly timeframe: string;
  readonly bars: number;
}

interface SessionRig {
  readonly session: BridgeSession;
  /** How many times the session asked the chart for the bars its pane holds. */
  readonly measurements: { count: number };
  /** Every history request the transport received, oldest first. */
  readonly sent: SentHistory[];
}

/** The adapters the cases mounted, disposed after each so no window deadline outlives the test that set it. */
const adapters: Mt5DataAdapter[] = [];

afterEach(() => {
  for (const adapter of adapters.splice(0)) {
    adapter.dispose();
  }
  cleanup();
});

/** A connected session on a chart measuring MEASURED_BARS, with an adapter on the workspace or without one. */
function mountSession(withAdapter: boolean): SessionRig {
  const measurements = { count: 0 };
  const sent: SentHistory[] = [];
  const workspace = createChartWorkspace();
  workspace.chart.current = {
    initialHistoryBars: () => {
      measurements.count += 1;
      return MEASURED_BARS;
    },
  } as unknown as ChartController;
  if (withAdapter) {
    const adapter = new Mt5DataAdapter({
      requestHistory: (request) => {
        sent.push(request);
        return Promise.resolve();
      },
      requestHistoryPage: () => Promise.resolve(),
    });
    adapters.push(adapter);
    workspace.adapterRef.current = adapter;
  }
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace,
  });
  session.stores.connection.setters.setStatus({ state: 'connected' });
  session.stores.market.setters.setSnapshot({ symbol: SYMBOL, complete: false, candles: [] });
  return { session, measurements, sent };
}

interface IntervalCase {
  readonly name: string;
  readonly adapterPresent: boolean;
  readonly measurements: number;
  readonly sent: readonly SentHistory[];
  readonly loadingTimeframe: string | undefined;
  readonly chartError: string | undefined;
}

/**
 * Both sides of the adapter check: an adapter that takes the window leaves the pick loading its timeframe
 * and no error, while a missing adapter fails the pick before the chart is asked for its window at all.
 */
const INTERVAL_CASES: readonly IntervalCase[] = [
  {
    name: 'an adapter that takes the window measures the chart and is asked for the measured bars',
    adapterPresent: true,
    measurements: 1,
    sent: [{ symbol: SYMBOL, timeframe: TIMEFRAME, bars: MEASURED_BARS }],
    loadingTimeframe: TIMEFRAME,
    chartError: undefined,
  },
  {
    name: 'no adapter on the workspace fails the pick without measuring the chart',
    adapterPresent: false,
    measurements: 0,
    sent: [],
    loadingTimeframe: undefined,
    chartError: HISTORY_FAILURE,
  },
];

for (const intervalCase of INTERVAL_CASES) {
  test(`picking ${TIMEFRAME}: ${intervalCase.name}`, async () => {
    const rig = mountSession(intervalCase.adapterPresent);

    await rig.session.actions.requestInterval(TIMEFRAME);

    const market = rig.session.stores.market.getState();
    expect(rig.measurements.count).toBe(intervalCase.measurements);
    expect(rig.sent).toEqual(intervalCase.sent);
    expect(market.loadingTimeframe).toBe(intervalCase.loadingTimeframe);
    expect(market.chartError).toBe(intervalCase.chartError);
  });
}
