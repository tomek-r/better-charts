import { expect, test } from 'vitest';
import type { WatchQuote } from '../src/shared/bridge/types';
import {
  changeDirection,
  changePercentText,
  changeText,
  lastText,
  MISSING_VALUE_TEXT,
} from '../src/features/watchlist/watchQuoteText';

/** The fields a case overrides; an undefined field keeps the quote's default. */
interface QuoteFields {
  lastPrice?: string | null;
  change?: string | null;
  changePercent?: string | null;
}

/** A quote that carries the fields a case asks for, the other fields staying at their defaults. */
function quoteWith(fields: QuoteFields = {}): WatchQuote {
  return {
    symbol: 'EURUSD',
    lastPrice: fields.lastPrice === undefined ? '1.10010' : fields.lastPrice,
    timeMs: null,
    isOpen: true,
    change: fields.change === undefined ? '5.5' : fields.change,
    changePercent: fields.changePercent === undefined ? '5.50' : fields.changePercent,
  };
}

const MINUS = '\u2212';

test('the missing value text is the em dash U+2014', () => {
  expect(MISSING_VALUE_TEXT).toBe('\u2014');
});

test('lastText shows the last price decimal string as it is', () => {
  expect(lastText(quoteWith())).toBe('1.10010');
});

test('lastText shows the em dash when the quote or its last price is missing', () => {
  expect(lastText(undefined)).toBe(MISSING_VALUE_TEXT);
  expect(lastText(quoteWith({ lastPrice: null }))).toBe(MISSING_VALUE_TEXT);
});

test('changeText signs a fall with the U+2212 minus sign', () => {
  expect(changeText(quoteWith({ change: '-4.75' }))).toBe(`${MINUS}4.75`);
});

test('changeText shows a rise with no plus and the decimals as they are', () => {
  expect(changeText(quoteWith({ change: '5.5' }))).toBe('5.5');
});

test('changeText shows the em dash when the quote or its change is missing', () => {
  expect(changeText(undefined)).toBe(MISSING_VALUE_TEXT);
  expect(changeText(quoteWith({ change: null }))).toBe(MISSING_VALUE_TEXT);
});

test('changePercentText signs a fall with U+2212 and closes with a percent sign', () => {
  expect(changePercentText(quoteWith({ changePercent: '-4.75' }))).toBe(`${MINUS}4.75%`);
});

test('changePercentText shows a rise with no plus and closes with a percent sign', () => {
  expect(changePercentText(quoteWith({ changePercent: '5.5' }))).toBe('5.5%');
});

test('changePercentText shows the em dash when the quote or its percent is missing', () => {
  expect(changePercentText(undefined)).toBe(MISSING_VALUE_TEXT);
  expect(changePercentText(quoteWith({ changePercent: null }))).toBe(MISSING_VALUE_TEXT);
});

test('changeDirection reads a rise as up and a fall as down', () => {
  expect(changeDirection(quoteWith({ change: '5.5' }))).toBe('up');
  expect(changeDirection(quoteWith({ change: '-4.75' }))).toBe('down');
});

test('changeDirection reads zero and a missing change as none', () => {
  expect(changeDirection(quoteWith({ change: '0.00' }))).toBe('none');
  expect(changeDirection(quoteWith({ change: null }))).toBe('none');
  expect(changeDirection(undefined)).toBe('none');
});
