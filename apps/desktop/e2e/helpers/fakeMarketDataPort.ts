import type { LiveProfileResult, ProfileResult } from '../../src/shared/bridge/types';
import { createChartBridge } from '../../src/features/bridge/chartBridge';
import {
  createMarketDataConnection,
  type MarketDataPort,
  type TickProfileRequest,
} from '../../src/features/bridge/marketDataPort';

/**
 * A `MarketDataPort` for Node-run specs: it records the requests a tool sends and lets
 * the spec publish result events. Subscriptions use the real event channels.
 */
export function createFakeMarketDataPort() {
  const connection = createMarketDataConnection(createChartBridge());
  const requests: TickProfileRequest[] = [];
  const releasedLiveKeys: string[] = [];
  let cancelCount = 0;
  const port: MarketDataPort = {
    ...connection.port,
    requestTickProfile: (request) => {
      requests.push(request);
    },
    cancelTickProfile: () => {
      cancelCount += 1;
    },
    releaseLiveTickProfile: (liveKey) => {
      releasedLiveKeys.push(liveKey);
    },
  };
  return { port, publisher: connection.publisher, requests, releasedLiveKeys, cancelCount: () => cancelCount };
}

/** A finished, empty profile result for the window `[fromMs, endMs)`. */
export function profileResultFor({ fromMs, endMs }: { fromMs: number; endMs: number }, symbol: string): ProfileResult {
  return {
    source: 'ticks',
    barTimeframe: null,
    coveredFromMs: null,
    symbol,
    fromMs,
    endMs,
    complete: true,
    rejectedTicks: 0,
    actualRows: 0,
    totalWeight: 0,
    poc: '1',
    vah: '1',
    val: '1',
    bidLevels: null,
    askLevels: null,
    bins: [],
  };
}

/** A live result of the window `[fromMs, endMs)`, published for the live window `liveKey` names. */
export function liveProfileResultFor(
  window: { fromMs: number; endMs: number },
  symbol: string,
  liveKey: string,
): LiveProfileResult {
  return { ...profileResultFor(window, symbol), liveKey };
}
