import { afterEach, expect, test } from 'vitest';
import { quoteMovedOntoClose } from '../src/features/chart/engine/quotes/drawnQuote';
import {
  defaultChartScalesAppearance,
  lastPriceDrawing,
} from '../src/features/chart/engine/surface/chartScalesAppearance';
import { setActivePalette } from '../src/shared/theme/palette';

/** Three quote prices whose distances are exact in binary, so a shift lands them exactly where expected. */
const QUOTE = { ask: 11.25, bid: 11, last: 11.125 };

/** The close the quote is moved onto: also exact in binary, so every shifted price is exact too. */
const DRAWN_CLOSE = 10.5;

afterEach(() => {
  setActivePalette('dark');
});

test('moves all three prices onto the close from the last side, keeping their distances', () => {
  const moved = quoteMovedOntoClose(QUOTE, DRAWN_CLOSE, 'last');
  expect(moved).toEqual({ ask: 10.625, bid: 10.375, last: DRAWN_CLOSE });
});

test('keeps a missing price missing while the others move onto the close', () => {
  const moved = quoteMovedOntoClose({ ask: 11.25, last: 11.125 }, DRAWN_CLOSE, 'last');
  expect(moved.ask).toBe(10.625);
  expect(moved.bid).toBeUndefined();
  expect(moved.last).toBe(DRAWN_CLOSE);
});

test('leaves the quote as it came while the close side has no price', () => {
  const moved = quoteMovedOntoClose({ ask: 11.25, bid: 11 }, DRAWN_CLOSE, 'last');
  expect(moved.ask).toBe(11.25);
  expect(moved.bid).toBe(11);
  expect(moved.last).toBeUndefined();
});

test('leaves the quote as it came while there is no close to move onto', () => {
  expect(quoteMovedOntoClose(QUOTE, undefined, 'last')).toEqual(QUOTE);
});

test('still moves the bid onto the drawn close and keeps the real spread above it', () => {
  expect(quoteMovedOntoClose({ ask: 11.25, bid: 11 }, DRAWN_CLOSE, 'bid')).toEqual({ ask: 10.75, bid: DRAWN_CLOSE });
});

test('still leaves a quote without a bid alone', () => {
  const quote = quoteMovedOntoClose({ ask: 11.25 }, DRAWN_CLOSE, 'bid');
  expect(quote.ask).toBe(11.25);
  expect(quote.bid).toBeUndefined();
});

test('draws the last price line and label in the follow MT5 mode while the candles end on it', () => {
  expect(lastPriceDrawing('followMt5', true)).toBe('lineAndLabel');
  expect(lastPriceDrawing('followMt5', false)).toBe('hidden');
});

test('draws the last price line and label whatever the candles end on', () => {
  expect(lastPriceDrawing('lineAndLabel', true)).toBe('lineAndLabel');
  expect(lastPriceDrawing('lineAndLabel', false)).toBe('lineAndLabel');
});

test('draws the last price line alone whatever the candles end on', () => {
  expect(lastPriceDrawing('line', true)).toBe('line');
  expect(lastPriceDrawing('line', false)).toBe('line');
});

test('draws the last price label alone whatever the candles end on', () => {
  expect(lastPriceDrawing('label', true)).toBe('label');
  expect(lastPriceDrawing('label', false)).toBe('label');
});

test('draws no last price in the hidden mode, whatever the candles end on', () => {
  expect(lastPriceDrawing('hidden', true)).toBe('hidden');
  expect(lastPriceDrawing('hidden', false)).toBe('hidden');
});

test('follows MT5 for the last price until the setting says otherwise', () => {
  expect(defaultChartScalesAppearance().lastPrice.mode).toBe('followMt5');
});

test('colours the last price with the dark theme tertiary text colour', () => {
  setActivePalette('dark');
  expect(defaultChartScalesAppearance().lastPrice.color).toBe('#c4c9d0');
});

test('colours the last price with the light theme tertiary text colour', () => {
  setActivePalette('light');
  expect(defaultChartScalesAppearance().lastPrice.color).toBe('#3b485c');
});
