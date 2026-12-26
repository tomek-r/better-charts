import { expect, test } from '@playwright/test';

import type { ChartBridge } from '../src/features/bridge/chartBridge';
import {
  loadChartBars,
  saveChartBars,
  type SavedBarsTarget,
} from '../src/features/bridge/savedBars/savedBarsTransport';
import type { Candle } from '../src/shared/bridge/types';

type BridgeCall = {
  command: string;
  args: Record<string, unknown> | undefined;
};

type RecordingBridge = {
  chartBridge: ChartBridge;
  calls: BridgeCall[];
};

type SaveCase = {
  name: string;
  candles: Candle[];
  bars: Candle[];
};

type LoadCase = {
  name: string;
  answer: unknown;
  kept: Candle[];
};

const savedTarget: SavedBarsTarget = { accountKey: 'demo-5001', symbol: 'EURUSD', interval: 'M1' };

/** A candle the chart accepts: its open second is above zero and its prices and volume are finite and non-negative. */
function candleAt(timeMs: number): Candle {
  return {
    timeMs,
    open: '1.1',
    high: '1.2',
    low: '1.0',
    close: '1.15',
    tickVolume: 7,
    spread: 3,
    realVolume: 9,
  };
}

/** A chart bridge double that records every command the transport sends and answers each with `reply`. */
function recordingBridge(reply: unknown = undefined): RecordingBridge {
  const calls: BridgeCall[] = [];
  const chartBridge: ChartBridge = {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      calls.push({ command, args });
      return Promise.resolve(reply as Answer);
    },
    listen: () => Promise.resolve(() => undefined),
  };
  return { chartBridge, calls };
}

const saveCases: SaveCase[] = [
  { name: 'above half rounds up', candles: [candleAt(1000000000123.7)], bars: [candleAt(1000000000124)] },
  { name: 'below half rounds down', candles: [candleAt(1000000000123.2)], bars: [candleAt(1000000000123)] },
  { name: 'exact half rounds up', candles: [candleAt(1000000000123.5)], bars: [candleAt(1000000000124)] },
  { name: 'negative half goes to -1', candles: [candleAt(-1.5)], bars: [candleAt(-1)] },
  { name: 'whole millisecond stays', candles: [candleAt(1000000000123)], bars: [candleAt(1000000000123)] },
  {
    name: 'two candles keep their order',
    candles: [candleAt(1000.4), candleAt(2000.6)],
    bars: [candleAt(1000), candleAt(2001)],
  },
  { name: 'no candles', candles: [], bars: [] },
];

test('saveChartBars saves every candle rounded to whole milliseconds under the target', async () => {
  for (const saveCase of saveCases) {
    const port = recordingBridge();
    await saveChartBars(port.chartBridge, savedTarget, saveCase.candles);
    expect(port.calls, saveCase.name).toEqual([
      { command: 'save_cached_bars', args: { ...savedTarget, bars: saveCase.bars } },
    ]);
  }
});

const validCandle = candleAt(1700000000000);
const highBelowLow = { ...validCandle, high: '0.9' };
const negativeOpen = { ...validCandle, open: '-1' };

const loadCases: LoadCase[] = [
  { name: 'one valid candle', answer: [validCandle], kept: [validCandle] },
  { name: 'high below low', answer: [highBelowLow], kept: [] },
  { name: 'negative open', answer: [negativeOpen], kept: [] },
  { name: 'open second of zero', answer: [{ ...validCandle, timeMs: 999 }], kept: [] },
  { name: 'valid candle among unusable', answer: [highBelowLow, validCandle, negativeOpen], kept: [validCandle] },
  { name: 'no cached bars', answer: [], kept: [] },
  { name: 'null answer', answer: null, kept: [] },
  { name: 'undefined answer', answer: undefined, kept: [] },
  { name: 'object answer carrying bars', answer: { bars: [validCandle] }, kept: [] },
  { name: 'array-like answer', answer: { 0: validCandle, length: 1 }, kept: [] },
  { name: 'text answer', answer: 'cached bars', kept: [] },
  { name: 'number answer', answer: 5, kept: [] },
  { name: 'boolean answer', answer: false, kept: [] },
];

test('loadChartBars keeps the valid cached candles and drops every other answer', async () => {
  for (const loadCase of loadCases) {
    const port = recordingBridge(loadCase.answer);
    const cachedBars = await loadChartBars(port.chartBridge, savedTarget);
    expect(cachedBars, loadCase.name).toEqual(loadCase.kept);
  }
});

test('loadChartBars asks load_cached_bars for the target', async () => {
  const port = recordingBridge([]);
  await loadChartBars(port.chartBridge, savedTarget);
  expect(port.calls).toEqual([{ command: 'load_cached_bars', args: { ...savedTarget } }]);
});
