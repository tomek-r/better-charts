import { expect, test } from 'vitest';
import type { WatchQuote } from '../src/shared/bridge/types';
import type { WatchlistEntry } from '../src/features/watchlist/watchlists';
import {
  nextSort,
  sortedEntries,
  type WatchlistColumn,
  type WatchlistSort,
} from '../src/features/watchlist/watchlistSort';

function symbolRow(symbol: string): WatchlistEntry {
  return { kind: 'symbol', symbol };
}

function sectionRow(title: string): WatchlistEntry {
  return { kind: 'section', title, isCollapsed: false };
}

/** A quote carrying only the fields a sorting case sets; the others stay null. */
function quoted(symbol: string, fields: Partial<Omit<WatchQuote, 'symbol'>>): WatchQuote {
  return {
    symbol,
    lastPrice: fields.lastPrice === undefined ? null : fields.lastPrice,
    timeMs: fields.timeMs === undefined ? null : fields.timeMs,
    isOpen: fields.isOpen === undefined ? true : fields.isOpen,
    change: fields.change === undefined ? null : fields.change,
    changePercent: fields.changePercent === undefined ? null : fields.changePercent,
  };
}

function quoteMap(...quotes: WatchQuote[]): ReadonlyMap<string, WatchQuote> {
  return new Map(quotes.map((quote) => [quote.symbol, quote]));
}

function asc(column: WatchlistColumn): WatchlistSort {
  return { column, direction: 'ascending' };
}

function desc(column: WatchlistColumn): WatchlistSort {
  return { column, direction: 'descending' };
}

test('nextSort starts an unsorted column at ascending', () => {
  expect(nextSort(undefined, 'change')).toEqual(asc('change'));
});

test('nextSort turns the same column from ascending to descending', () => {
  expect(nextSort(asc('change'), 'change')).toEqual(desc('change'));
});

test('nextSort drops the sort when the same column is clicked a third time', () => {
  expect(nextSort(desc('change'), 'change')).toBeUndefined();
});

test('nextSort starts another column at ascending', () => {
  expect(nextSort(desc('change'), 'symbol')).toEqual(asc('symbol'));
});

test('sortedEntries answers the very entries given when the sort is undefined', () => {
  const entries: readonly WatchlistEntry[] = [symbolRow('USDJPY'), sectionRow('Majors'), symbolRow('EURUSD')];
  expect(sortedEntries(entries, undefined, new Map())).toBe(entries);
});

test('sortedEntries sorts the symbols of each section and keeps its heading in place', () => {
  const entries = [
    sectionRow('Majors'),
    symbolRow('USDJPY'),
    symbolRow('EURUSD'),
    sectionRow('Minors'),
    symbolRow('XAUUSD'),
    symbolRow('AUDUSD'),
  ];
  expect(sortedEntries(entries, asc('symbol'), new Map())).toEqual([
    sectionRow('Majors'),
    symbolRow('EURUSD'),
    symbolRow('USDJPY'),
    sectionRow('Minors'),
    symbolRow('AUDUSD'),
    symbolRow('XAUUSD'),
  ]);
});

test('sortedEntries sorts the heading-less rows above the first section', () => {
  const entries = [symbolRow('USDJPY'), symbolRow('EURUSD'), sectionRow('Majors'), symbolRow('XAUUSD')];
  expect(sortedEntries(entries, asc('symbol'), new Map())).toEqual([
    symbolRow('EURUSD'),
    symbolRow('USDJPY'),
    sectionRow('Majors'),
    symbolRow('XAUUSD'),
  ]);
});

test('sortedEntries never moves a section', () => {
  const entries = [sectionRow('Zulu'), symbolRow('AAA'), sectionRow('Alpha'), symbolRow('ZZZ')];
  expect(sortedEntries(entries, asc('symbol'), new Map())).toEqual(entries);
});

test('sortedEntries keeps the list order for equal values', () => {
  const entries = [symbolRow('EURUSD'), symbolRow('GBPUSD'), symbolRow('AUDUSD')];
  const quotes = quoteMap(
    quoted('EURUSD', { lastPrice: '2.0' }),
    quoted('GBPUSD', { lastPrice: '1.0' }),
    quoted('AUDUSD', { lastPrice: '1.0' }),
  );
  expect(sortedEntries(entries, asc('last'), quotes)).toEqual([
    symbolRow('GBPUSD'),
    symbolRow('AUDUSD'),
    symbolRow('EURUSD'),
  ]);
});

test('sortedEntries puts symbols with no value last in both directions', () => {
  const entries = [symbolRow('EURUSD'), symbolRow('GBPUSD'), symbolRow('XAUUSD'), symbolRow('AUDUSD')];
  const quotes = quoteMap(
    quoted('EURUSD', { lastPrice: '2.0' }),
    quoted('GBPUSD', { lastPrice: null }),
    quoted('XAUUSD', { lastPrice: '1.0' }),
  );
  expect(sortedEntries(entries, asc('last'), quotes)).toEqual([
    symbolRow('XAUUSD'),
    symbolRow('EURUSD'),
    symbolRow('GBPUSD'),
    symbolRow('AUDUSD'),
  ]);
  expect(sortedEntries(entries, desc('last'), quotes)).toEqual([
    symbolRow('EURUSD'),
    symbolRow('XAUUSD'),
    symbolRow('GBPUSD'),
    symbolRow('AUDUSD'),
  ]);
});

test('sortedEntries compares the symbol column by name in both directions', () => {
  const entries = [symbolRow('USDJPY'), symbolRow('AUDUSD'), symbolRow('EURUSD')];
  expect(sortedEntries(entries, asc('symbol'), new Map())).toEqual([
    symbolRow('AUDUSD'),
    symbolRow('EURUSD'),
    symbolRow('USDJPY'),
  ]);
  expect(sortedEntries(entries, desc('symbol'), new Map())).toEqual([
    symbolRow('USDJPY'),
    symbolRow('EURUSD'),
    symbolRow('AUDUSD'),
  ]);
});

test('sortedEntries compares the last column by number, not by its text', () => {
  const entries = [symbolRow('EURUSD'), symbolRow('GBPUSD')];
  const quotes = quoteMap(quoted('EURUSD', { lastPrice: '10.1' }), quoted('GBPUSD', { lastPrice: '9.5' }));
  expect(sortedEntries(entries, asc('last'), quotes)).toEqual([symbolRow('GBPUSD'), symbolRow('EURUSD')]);
  expect(sortedEntries(entries, desc('last'), quotes)).toEqual([symbolRow('EURUSD'), symbolRow('GBPUSD')]);
});

test('sortedEntries compares the change column by number', () => {
  const entries = [symbolRow('EURUSD'), symbolRow('GBPUSD'), symbolRow('XAUUSD')];
  const quotes = quoteMap(
    quoted('EURUSD', { change: '0.5' }),
    quoted('GBPUSD', { change: '-2.5' }),
    quoted('XAUUSD', { change: '10.5' }),
  );
  expect(sortedEntries(entries, asc('change'), quotes)).toEqual([
    symbolRow('GBPUSD'),
    symbolRow('EURUSD'),
    symbolRow('XAUUSD'),
  ]);
});

test('sortedEntries compares the changePercent column by number', () => {
  const entries = [symbolRow('XAUUSD'), symbolRow('EURUSD'), symbolRow('GBPUSD')];
  const quotes = quoteMap(
    quoted('XAUUSD', { changePercent: '-4.75' }),
    quoted('EURUSD', { changePercent: '12.5' }),
    quoted('GBPUSD', { changePercent: '0.25' }),
  );
  expect(sortedEntries(entries, asc('changePercent'), quotes)).toEqual([
    symbolRow('XAUUSD'),
    symbolRow('GBPUSD'),
    symbolRow('EURUSD'),
  ]);
});
