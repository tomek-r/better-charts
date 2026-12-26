import { expect, test } from '@playwright/test';
import {
  isSameChartSelection,
  lastChartSelectionKey,
  loadLastChartSelection,
  saveLastChartSelection,
  type LastChartSelection,
} from '../src/features/bridge/lastChartSelection/lastChartSelection';

/**
 * The rules the last chart selection keeps on its own: which two windows are the same, what
 * a stored entry must be to be read back, and how missing, unreadable or refusing storage is
 * treated. Every case calls the module directly, with a storage standing in for the window's.
 */

/** The accounts these selections are stored under. */
const ACCOUNT_KEY = 'trader@broker-one';
const OTHER_ACCOUNT_KEY = 'trader@broker-two';

/** Windows a chart may have been left watching. */
const EURO_M15: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M15' };
const POUND_M15: LastChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };
const EURO_H1: LastChartSelection = { symbol: 'EURUSD', timeframe: 'H1' };

/** The exact text one save of `EURO_M15` under `ACCOUNT_KEY` leaves as the whole stored map. */
const SAVED_TEXT = '{"trader@broker-one":{"symbol":"EURUSD","timeframe":"M15"}}';

/** The exact text of a stored window a refused read must leave untouched. */
const STORED_POUND_H1_TEXT = '{"trader@broker-one":{"symbol":"GBPUSD","timeframe":"H1"}}';

/**
 * One window of storage standing in for the window's own: a write reads back on the next
 * call, and a `failure` makes every read throw it instead, as a refused storage does.
 */
function storageHolding(text: string | null, failure?: Error) {
  let current = text;
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (key) => {
      if (failure) {
        throw failure;
      }
      return key === lastChartSelectionKey ? current : null;
    },
    setItem: (key, value) => {
      if (key === lastChartSelectionKey) {
        current = value;
      }
    },
  };
  return { storage, stored: () => current };
}

/** The text a storage holds when `entry` is the value stored under `ACCOUNT_KEY`. */
const storedEntryText = (entry: unknown): string => JSON.stringify({ [ACCOUNT_KEY]: entry });

test('two windows are the same only when both their symbol and their timeframe match', () => {
  expect(isSameChartSelection(EURO_M15, { symbol: 'EURUSD', timeframe: 'M15' })).toBe(true);
  expect(isSameChartSelection(EURO_M15, POUND_M15)).toBe(false);
  expect(isSameChartSelection(EURO_M15, EURO_H1)).toBe(false);
  expect(isSameChartSelection(EURO_M15, undefined)).toBe(false);
  expect(isSameChartSelection(undefined, EURO_M15)).toBe(false);
});

test('a readable entry is read back as its symbol and timeframe, whatever else it holds', () => {
  const { storage } = storageHolding(storedEntryText({ ...EURO_M15, extra: 'ignored' }));

  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toEqual(EURO_M15);
  expect(loadLastChartSelection(OTHER_ACCOUNT_KEY, storage)).toBeUndefined();
});

/** Entries that are no window at all; each one has to leave its account reading as none. */
const MALFORMED_ENTRIES: readonly (readonly [string, unknown])[] = [
  ['a symbol alone', 'EURUSD'],
  ['a timeframe alone', 'M15'],
  ['a number', 15],
  ['a flag', true],
  ['nothing at all', null],
  ['a list of the two', ['EURUSD', 'M15']],
  ['an empty symbol', { symbol: '', timeframe: 'M15' }],
  ['an empty timeframe', { symbol: 'EURUSD', timeframe: '' }],
  ['a missing symbol', { timeframe: 'M15' }],
  ['a missing timeframe', { symbol: 'EURUSD' }],
  ['a numeric symbol', { symbol: 5, timeframe: 'M15' }],
  ['a numeric timeframe', { symbol: 'EURUSD', timeframe: 15 }],
];

test('an entry that is no symbol and timeframe pair is dropped, so its account reads as none', () => {
  for (const [name, entry] of MALFORMED_ENTRIES) {
    const read = loadLastChartSelection(ACCOUNT_KEY, storageHolding(storedEntryText(entry)).storage);
    // The case name rides along, so a failure names the entry that was read back.
    expect({ name, read }).toEqual({ name, read: undefined });
  }
});

test('a malformed entry next to a readable one drops only itself', () => {
  const storedWindows = JSON.stringify({ [OTHER_ACCOUNT_KEY]: null, [ACCOUNT_KEY]: EURO_M15 });
  const { storage } = storageHolding(storedWindows);

  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toEqual(EURO_M15);
  expect(loadLastChartSelection(OTHER_ACCOUNT_KEY, storage)).toBeUndefined();
});

test('a malformed entry is skipped instead of stopping the save of another account', () => {
  for (const [name, entry] of MALFORMED_ENTRIES) {
    const { storage, stored } = storageHolding(storedEntryText(entry));

    saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);

    expect({ name, stored: stored() }).toEqual({ name, stored: SAVED_TEXT });
  }
});

/** Stored texts holding no entry map; each reads as no window and is replaced by the next save. */
const TEXTS_WITHOUT_ENTRIES: readonly (readonly [string, string])[] = [
  ['blank text', ''],
  ['unreadable text', 'not json'],
  ['a stored null', 'null'],
  ['a stored number', '5'],
  ['a stored flag', 'true'],
  ['a stored string', '"M15"'],
  ['a stored empty map', '{}'],
  ['a stored list of windows', '[{"symbol":"EURUSD","timeframe":"M15"}]'],
];

test('a stored value that holds no entry map reads as none and is replaced by the next save', () => {
  for (const [name, text] of TEXTS_WITHOUT_ENTRIES) {
    const { storage, stored } = storageHolding(text);
    const read = loadLastChartSelection(ACCOUNT_KEY, storage);
    saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);
    expect({ name, read, stored: stored() }).toEqual({ name, read: undefined, stored: SAVED_TEXT });
  }
});

test('a storage that was never written reads as none and takes its first save', () => {
  const { storage, stored } = storageHolding(null);

  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toBeUndefined();
  expect(loadLastChartSelection(OTHER_ACCOUNT_KEY, storage)).toBeUndefined();
  saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);

  expect(stored()).toBe(SAVED_TEXT);
});

test('an entry that is no window leaves its key unset, so an inherited name reads as its member', () => {
  const { storage } = storageHolding(JSON.stringify({ toString: 'not a window' }));

  // Nothing is set for `toString`, so the read falls through to what every object inherits.
  expect(loadLastChartSelection('toString', storage)).toBe(Object.prototype.toString);
});

test('a save keeps the readable entries of the other accounts and replaces its own', () => {
  const storedWindows = JSON.stringify({ [OTHER_ACCOUNT_KEY]: POUND_M15, [ACCOUNT_KEY]: EURO_H1 });
  const { storage, stored } = storageHolding(storedWindows);

  saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);

  expect(stored()).toBe(JSON.stringify({ [OTHER_ACCOUNT_KEY]: POUND_M15, [ACCOUNT_KEY]: EURO_M15 }));
});

test('a read that fails with a syntax error is rewritten, as unreadable text is', () => {
  const { storage, stored } = storageHolding(null, new SyntaxError('refused'));

  saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);

  expect(stored()).toBe(SAVED_TEXT);
});

test('a read that fails with anything else stops the save instead of overwriting what is stored', () => {
  const { storage, stored } = storageHolding(STORED_POUND_H1_TEXT, new TypeError('refused'));

  expect(loadLastChartSelection(ACCOUNT_KEY, storage)).toBeUndefined();
  saveLastChartSelection(ACCOUNT_KEY, EURO_M15, storage);

  expect(stored()).toBe(STORED_POUND_H1_TEXT);
});

test('a read that fails answers none even for a name every object inherits', () => {
  const { storage } = storageHolding(STORED_POUND_H1_TEXT, new TypeError('refused'));

  expect(loadLastChartSelection('toString', storage)).toBeUndefined();
});

/** The stored key a missing account key must never be looked up as. */
const MISSING_KEY_TEXT = 'undefined';

test('a missing account key reads nothing, even with a window stored under the text "undefined"', () => {
  const { storage } = storageHolding(JSON.stringify({ [MISSING_KEY_TEXT]: EURO_M15 }));

  expect(loadLastChartSelection(undefined, storage)).toBeUndefined();
  expect(loadLastChartSelection('', storage)).toBeUndefined();
  expect(loadLastChartSelection(MISSING_KEY_TEXT, storage)).toEqual(EURO_M15);
});
