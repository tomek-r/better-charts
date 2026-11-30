import { expect, test } from '@playwright/test';
import { isValidCandle, normalizeCandle } from '../src/features/bridge/bridgePayloadNormalizers';
import { toRenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { Candle } from '../src/shared/bridge/types';
import { STUB_NOW } from './helpers/stubClock';

const validCandle: Candle = {
  timeMs: STUB_NOW,
  open: '1.2300',
  high: '1.2400',
  low: '1.2200',
  close: '1.2350',
  tickVolume: 12,
  spread: 2,
  realVolume: 0,
};

test('candle validation matches renderable time and rejects malformed values', () => {
  const candles = [
    { ...validCandle, timeMs: 999 },
    { ...validCandle, timeMs: 1_000 },
    { ...validCandle, timeMs: Number.NaN },
    { ...validCandle, open: 'Infinity' },
    { ...validCandle, high: '1.2299' },
    { ...validCandle, tickVolume: Number.NaN },
  ];
  const results = candles.map((candle) => ({
    accepted: isValidCandle(candle),
    renderable: toRenderBar(candle) !== null,
  }));
  expect(results).toEqual(
    [false, true, false, false, false, false].map((accepted) => ({ accepted, renderable: accepted })),
  );
});

test('normalizing a valid candle preserves its exact price strings', () => {
  const candle = normalizeCandle({
    time_ms: validCandle.timeMs,
    open: validCandle.open,
    high: validCandle.high,
    low: validCandle.low,
    close: validCandle.close,
    tick_volume: validCandle.tickVolume,
  });
  expect({ accepted: isValidCandle(candle), prices: [candle.open, candle.high, candle.low, candle.close] }).toEqual({
    accepted: true,
    prices: ['1.2300', '1.2400', '1.2200', '1.2350'],
  });
});
