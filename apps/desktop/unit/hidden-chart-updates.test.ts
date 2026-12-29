import { expect, test } from 'vitest';
import type { Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { HiddenChartUpdates, type LiveQuote } from '../src/features/chart/engine/surface/hiddenChartUpdates';

const BAR_TIME_MS = 1_710_000_000_000;
const BAR_INTERVAL_MS = 300_000;

const candleAt = (timeMs: number, close: string): Candle => ({
  timeMs,
  open: '1.0854',
  high: '1.0858',
  low: '1.0848',
  close,
  tickVolume: 12,
  spread: 1,
  realVolume: 7,
});

const quoteOf = (ask: number, bid: number, snapshot?: QuoteSnapshot): LiveQuote => ({ ask, bid, snapshot });

const snapshotAt = (timeMs: number): QuoteSnapshot =>
  ({ symbol: 'EURUSD', timeMs, bid: '1.0854', ask: '1.0855' }) as unknown as QuoteSnapshot;

const setUp = () => {
  const drawnCandles: Candle[] = [];
  const drawnQuotes: LiveQuote[] = [];
  const updates = new HiddenChartUpdates({
    candle: (candle) => drawnCandles.push(candle),
    quote: (quote) => drawnQuotes.push(quote),
  });
  return { updates, drawnCandles, drawnQuotes };
};

test('a visible chart draws every candle and quote at once', () => {
  const { updates, drawnCandles, drawnQuotes } = setUp();
  const first = candleAt(BAR_TIME_MS, '1.0853');
  const second = candleAt(BAR_TIME_MS + BAR_INTERVAL_MS, '1.0857');
  const quote = quoteOf(1.0855, 1.0854);

  updates.candle(first);
  updates.candle(second);
  updates.quote(quote);

  expect(drawnCandles).toEqual([first, second]);
  expect(drawnQuotes).toEqual([quote]);
});

test('a hidden chart draws nothing for ticks of one forming bar', () => {
  const { updates, drawnCandles, drawnQuotes } = setUp();
  updates.setVisible(false);

  updates.candle(candleAt(BAR_TIME_MS, '1.0852'));
  updates.candle(candleAt(BAR_TIME_MS, '1.0853'));
  updates.candle(candleAt(BAR_TIME_MS, '1.0856'));
  updates.quote(quoteOf(1.0855, 1.0854));

  expect(drawnCandles).toEqual([]);
  expect(drawnQuotes).toEqual([]);
});

test('a new bar draws the final candle of the closed bar once', () => {
  const { updates, drawnCandles } = setUp();
  updates.setVisible(false);
  const closed = candleAt(BAR_TIME_MS, '1.0856');

  updates.candle(candleAt(BAR_TIME_MS, '1.0853'));
  updates.candle(closed);
  updates.candle(candleAt(BAR_TIME_MS + BAR_INTERVAL_MS, '1.0857'));
  updates.candle(candleAt(BAR_TIME_MS + BAR_INTERVAL_MS, '1.0858'));

  expect(drawnCandles).toEqual([closed]);
});

test('an older candle than the held one is ignored', () => {
  const { updates, drawnCandles } = setUp();
  updates.setVisible(false);
  const held = candleAt(BAR_TIME_MS + BAR_INTERVAL_MS, '1.0857');

  updates.candle(held);
  updates.candle(candleAt(BAR_TIME_MS, '1.0853'));
  updates.setVisible(true);

  expect(drawnCandles).toEqual([held]);
});

test('becoming visible draws the newest candle then the newest quote once', () => {
  const drawn: (Candle | LiveQuote)[] = [];
  const updates = new HiddenChartUpdates({
    candle: (candle) => drawn.push(candle),
    quote: (quote) => drawn.push(quote),
  });
  updates.setVisible(false);
  updates.candle(candleAt(BAR_TIME_MS, '1.0853'));
  const newestCandle = candleAt(BAR_TIME_MS, '1.0856');
  updates.candle(newestCandle);
  updates.quote(quoteOf(1.0855, 1.0854));
  const newestQuote = quoteOf(1.0856, 1.0855);
  updates.quote(newestQuote);

  updates.setVisible(true);
  updates.setVisible(true);

  expect(drawn).toEqual([newestCandle, newestQuote]);
});

test('catchUpBars draws the held candle while the chart is still hidden', () => {
  const { updates, drawnCandles, drawnQuotes } = setUp();
  updates.setVisible(false);
  const held = candleAt(BAR_TIME_MS, '1.0856');
  updates.candle(held);
  updates.quote(quoteOf(1.0855, 1.0854));

  updates.catchUpBars();
  updates.catchUpBars();

  expect(drawnCandles).toEqual([held]);
  expect(drawnQuotes).toEqual([]);
});

test('discardCandle leaves nothing to draw', () => {
  const { updates, drawnCandles } = setUp();
  updates.setVisible(false);
  updates.candle(candleAt(BAR_TIME_MS, '1.0856'));

  updates.discardCandle();
  updates.setVisible(true);

  expect(drawnCandles).toEqual([]);
});

test('a price-only quote keeps the held snapshot', () => {
  const { updates, drawnQuotes } = setUp();
  updates.setVisible(false);
  const snapshot = snapshotAt(BAR_TIME_MS);
  updates.quote(quoteOf(1.0855, 1.0854, snapshot));

  updates.quote(quoteOf(1.0856, 1.0855));
  updates.setVisible(true);

  expect(drawnQuotes).toEqual([quoteOf(1.0856, 1.0855, snapshot)]);
});

test('a quote with a snapshot replaces the held snapshot', () => {
  const { updates, drawnQuotes } = setUp();
  updates.setVisible(false);
  updates.quote(quoteOf(1.0855, 1.0854, snapshotAt(BAR_TIME_MS)));
  const newerSnapshot = snapshotAt(BAR_TIME_MS + BAR_INTERVAL_MS);

  updates.quote(quoteOf(1.0856, 1.0855, newerSnapshot));
  updates.setVisible(true);

  expect(drawnQuotes).toEqual([quoteOf(1.0856, 1.0855, newerSnapshot)]);
});
