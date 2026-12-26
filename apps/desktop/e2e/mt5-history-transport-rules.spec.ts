import { expect, test } from '@playwright/test';
import type { HistoryTransport } from '../src/features/chart/engine/bars/mt5DataAdapter';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createMt5HistoryTransport } from '../src/features/bridge/market/mt5HistoryTransport';

type HistoryWindowRequest = Parameters<HistoryTransport['requestHistory']>[0];
type HistoryPageRequest = Parameters<HistoryTransport['requestHistoryPage']>[0];

interface BridgeCall {
  command: string;
  args: Record<string, unknown> | undefined;
}

/** A bridge that records every command it receives and answers each one with `answer`. */
function recordingBridge(answer: unknown, calls: BridgeCall[]): ChartBridge {
  return {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      calls.push({ command, args });
      return Promise.resolve(answer as Answer);
    },
    listen(): never {
      throw new Error('A history transport never listens to bridge events.');
    },
  };
}

/** 2023-11-14T22:13:20Z: the exclusive upper bound of the older-history page under test. */
const PAGE_BEFORE_MS = 1_700_000_000_000;

const WINDOW_REQUEST: HistoryWindowRequest = { symbol: 'AUDUSD', timeframe: 'M1', bars: 30 };
const PAGE_REQUEST: HistoryPageRequest = {
  symbol: 'EURUSD',
  timeframe: 'M5',
  bars: 300,
  beforeMs: PAGE_BEFORE_MS,
};

interface TransportCommandCase {
  name: string;
  command: string;
  request: HistoryWindowRequest | HistoryPageRequest;
  send: (transport: HistoryTransport) => Promise<unknown>;
}

const TRANSPORT_COMMAND_CASES: TransportCommandCase[] = [
  {
    name: 'a selection window rides the request_history command',
    command: 'request_history',
    request: WINDOW_REQUEST,
    send: (transport) => transport.requestHistory(WINDOW_REQUEST),
  },
  {
    name: 'an older history page rides its own request_history_page command',
    command: 'request_history_page',
    request: PAGE_REQUEST,
    send: (transport) => transport.requestHistoryPage(PAGE_REQUEST),
  },
];

for (const transportCase of TRANSPORT_COMMAND_CASES) {
  test(`${transportCase.name} and answers with the bridge reply`, async () => {
    const calls: BridgeCall[] = [];
    const answer = { acceptedCommand: transportCase.command };
    const transport = createMt5HistoryTransport(recordingBridge(answer, calls));

    const reply = await transportCase.send(transport);

    expect(calls).toEqual([{ command: transportCase.command, args: transportCase.request }]);
    expect(reply).toBe(answer);
  });
}
