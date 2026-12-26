import { expect, test } from '@playwright/test';

import {
  beginHistoryWait,
  endHistoryWait,
  type HistoryWaitBeginSetters,
} from '../src/features/bridge/market/historyWait';

type HistoryWaitWrites = {
  unavailable: unknown[];
  startedAtMs: unknown[];
  symbol: unknown[];
};

function emptyWrites(): HistoryWaitWrites {
  return { unavailable: [], startedAtMs: [], symbol: [] };
}

function createRecordingSetters(writes: HistoryWaitWrites): HistoryWaitBeginSetters {
  return {
    setHistoryUnavailable: (action) => writes.unavailable.push(action),
    setHistoryWaitStartedAtMs: (action) => writes.startedAtMs.push(action),
    setHistoryWaitSymbol: (action) => writes.symbol.push(action),
  };
}

function withFrozenNowMs(nowMs: number, whileFrozen: () => void): void {
  const originalNow = Date.now;
  Date.now = () => nowMs;
  try {
    whileFrozen();
  } finally {
    Date.now = originalNow;
  }
}

test('beginHistoryWait clears the unavailable outcome, stamps the frozen start and records the symbol', () => {
  const writes = emptyWrites();
  withFrozenNowMs(1_700_000_000_000, () => {
    beginHistoryWait(createRecordingSetters(writes), 'EURUSD');
  });

  expect(writes.unavailable).toEqual([undefined]);
  expect(writes.startedAtMs).toEqual([1_700_000_000_000]);
  expect(writes.symbol).toEqual(['EURUSD']);
});

test('beginHistoryWait still writes the symbol setter when the selection has no symbol', () => {
  const writes = emptyWrites();
  beginHistoryWait(createRecordingSetters(writes), undefined);

  expect(writes.unavailable).toEqual([undefined]);
  expect(writes.startedAtMs).toHaveLength(1);
  expect(writes.symbol).toEqual([undefined]);
});

test('endHistoryWait clears the unavailable outcome and the wait start without touching the symbol', () => {
  const writes = emptyWrites();
  endHistoryWait(createRecordingSetters(writes));

  expect(writes.unavailable).toEqual([undefined]);
  expect(writes.startedAtMs).toEqual([undefined]);
  expect(writes.symbol).toEqual([]);
});
