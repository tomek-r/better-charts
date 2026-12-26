// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { createBridgeSession } from '../src/features/bridge/bridgeSession';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';

/** The symbol every case charts, and the MT5 timeframe its pick requests. */
const SYMBOL = 'EURUSD';
const MT5_TIMEFRAME = 'M15';

/** A session on this storage reads and writes no window of its own. */
const NO_SAVED_SELECTIONS: SelectionStorage = { load: () => undefined, save: () => undefined };

/** One history request as the session sends it, answering the way a host that cannot serve it does. */
type FailingRequest = () => Promise<void>;

/** The ways one MT5 timeframe pick can fail to have its history requested; each reports the failure alike. */
const FAILURE_CASES: readonly { readonly name: string; readonly request: FailingRequest | undefined }[] = [
  { name: 'the chart has no adapter', request: undefined },
  {
    name: 'the adapter request throws',
    request: () => {
      throw new Error('the host refused the history request');
    },
  },
  {
    name: 'the adapter request rejects',
    request: () => Promise.reject(new Error('the host refused the history request')),
  },
];

for (const failure of FAILURE_CASES) {
  test(`a history request that fails is reported alike when ${failure.name}`, async () => {
    const workspace = createChartWorkspace();
    if (failure.request !== undefined) {
      workspace.adapterRef.current = { requestHistory: failure.request } as unknown as Mt5DataAdapter;
    }
    const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
    const session = createBridgeSession({ shared, workspace, selectionStorage: NO_SAVED_SELECTIONS });
    session.setStatus({ state: 'connected' });
    session.setSnapshot({ symbol: SYMBOL, complete: false, candles: [] });

    await session.actions.requestInterval(MT5_TIMEFRAME);

    const market = session.stores.market.getState();
    // The pick was taken, not ignored, and its wait and loading state end with the failure.
    expect(session.requestGeneration.current, 'request generation').toBe(1);
    expect(session.loadingTimeframeRef.current, 'loading timeframe ref').toBeUndefined();
    expect(market.loadingTimeframe, 'loading timeframe').toBeUndefined();
    expect(market.chartError, 'chart error').toBe('History request could not be sent.');
  });
}
