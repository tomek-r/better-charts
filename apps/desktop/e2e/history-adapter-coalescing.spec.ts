import { expect, test } from '@playwright/test';
import { Mt5DataAdapter } from '../src/features/chart/engine/bars/mt5DataAdapter';
import { createChartBridge } from '../src/features/bridge/chartBridge';
import { createMt5HistoryTransport } from '../src/features/bridge/market/mt5HistoryTransport';

test('coalesces same-turn history selections and suppresses requests invalidated before dispatch', async () => {
  const mt5HistoryTransport = createMt5HistoryTransport(createChartBridge());
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const previousWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args });
        return undefined;
      },
    },
  };
  try {
    const selections = new Mt5DataAdapter(mt5HistoryTransport);
    const sequence = [
      selections.requestHistory('AUDUSD', 'M1', 10),
      selections.requestHistory('EURUSD', 'M1', 20),
      selections.requestHistory('AUDUSD', 'M1', 30),
    ];
    await Promise.all(sequence);
    const coalescedCalls = calls.splice(0);
    selections.resetRequests();

    const duplicate = new Mt5DataAdapter(mt5HistoryTransport);
    await Promise.all([duplicate.requestHistory('USDJPY', 'M5', 40), duplicate.requestHistory('USDJPY', 'M5', 50)]);
    const duplicateCalls = calls.splice(0);
    duplicate.resetRequests();

    const tickWindow = new Mt5DataAdapter(mt5HistoryTransport);
    await Promise.all([tickWindow.requestHistory('NZDUSD', 'M5', 1), tickWindow.requestHistory('NZDUSD', 'M5', 300)]);
    const tickWindowCalls = calls.splice(0);
    tickWindow.resetRequests();

    const resetBeforeDispatch = new Mt5DataAdapter(mt5HistoryTransport);
    const resetRequest = resetBeforeDispatch.requestHistory('GBPUSD', 'M15');
    resetBeforeDispatch.resetRequests();
    await resetRequest;
    const resetCalls = calls.splice(0);

    const disposeBeforeDispatch = new Mt5DataAdapter(mt5HistoryTransport);
    const disposeRequest = disposeBeforeDispatch.requestHistory('USDCAD', 'H1');
    disposeBeforeDispatch.dispose();
    await disposeRequest;
    const disposeCalls = calls.splice(0);

    selections.dispose();
    duplicate.dispose();
    tickWindow.dispose();

    expect(coalescedCalls).toEqual([
      { command: 'request_history', args: { symbol: 'AUDUSD', timeframe: 'M1', bars: 30 } },
    ]);
    expect(duplicateCalls).toEqual([
      { command: 'request_history', args: { symbol: 'USDJPY', timeframe: 'M5', bars: 40 } },
    ]);
    expect(tickWindowCalls).toEqual([
      { command: 'request_history', args: { symbol: 'NZDUSD', timeframe: 'M5', bars: 300 } },
    ]);
    expect(resetCalls).toEqual([]);
    expect(disposeCalls).toEqual([]);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = previousWindow;
    }
  }
});
