import { expect, test } from 'vitest';
import { withSymbol } from '../src/features/watchlist/watchlistOrder';
import {
  readWatchlist,
  readWatchlists,
  withoutSymbol,
  type Watchlist,
  type WatchlistEntry,
} from '../src/features/watchlist/watchlists';

/** The message every answer this build cannot read throws with. */
const UNREADABLE = 'The saved watchlists could not be read';

/** The rows of one list: a section, and one symbol under it. */
const SECTION_ROWS: readonly WatchlistEntry[] = [
  { kind: 'section', title: 'Majors', isCollapsed: false },
  { kind: 'symbol', symbol: 'GBPUSD' },
];

/** The active list of a saved answer. */
const MAJORS: Watchlist = { watchlistId: 'list-1', name: 'Majors', isActive: true, entries: SECTION_ROWS };

/** A list the account saved without showing it, holding no rows at all. */
const TECH: Watchlist = { watchlistId: 'list-2', name: 'Tech', isActive: false, entries: [] };

/** A saved list with one field replaced, so a case breaks exactly one field of it. */
function listWith(field: string, value: unknown): Record<string, unknown> {
  return { ...MAJORS, [field]: value };
}

/** One answer the reader must refuse, named by what is wrong with it. */
interface AnswerCase {
  readonly name: string;
  readonly answer: unknown;
}

/** Every list shape this build cannot read, each broken in exactly one way. */
const MALFORMED_LISTS: readonly AnswerCase[] = [
  { name: 'no list at all', answer: null },
  { name: 'a list given as an array', answer: ['Majors'] },
  { name: 'an id left out', answer: listWith('watchlistId', undefined) },
  { name: 'a blank id', answer: listWith('watchlistId', '') },
  { name: 'an id that is not text', answer: listWith('watchlistId', 7) },
  { name: 'a name left out', answer: listWith('name', undefined) },
  { name: 'a blank name', answer: listWith('name', '') },
  { name: 'an active flag that is not a boolean', answer: listWith('isActive', 'yes') },
  { name: 'rows that are not a list', answer: listWith('entries', 'EURUSD') },
  { name: 'a row that is null', answer: listWith('entries', [null]) },
  { name: 'a row given as a text', answer: listWith('entries', ['EURUSD']) },
  { name: 'a row of no kind this build knows', answer: listWith('entries', [{ kind: 'folder' }]) },
  {
    name: 'a row of no kind this build knows, titled and folded like a section',
    answer: listWith('entries', [{ kind: 'folder', title: 'Tech', isCollapsed: false }]),
  },
  { name: 'a symbol row with no symbol', answer: listWith('entries', [{ kind: 'symbol' }]) },
  {
    name: 'a symbol row with a blank symbol',
    answer: listWith('entries', [{ kind: 'symbol', symbol: '' }]),
  },
  {
    name: 'a section row with no title',
    answer: listWith('entries', [{ kind: 'section', isCollapsed: false }]),
  },
  {
    name: 'a section row with no folded flag',
    answer: listWith('entries', [{ kind: 'section', title: 'Tech' }]),
  },
  {
    name: 'a section row whose folded flag is not a boolean',
    answer: listWith('entries', [{ kind: 'section', title: 'Tech', isCollapsed: 1 }]),
  },
];

for (const malformed of MALFORMED_LISTS) {
  test(`readWatchlist throws on ${malformed.name}`, () => {
    expect(() => readWatchlist(malformed.answer)).toThrow(UNREADABLE);
  });

  test(`readWatchlists throws on a saved list with ${malformed.name}`, () => {
    expect(() => readWatchlists([malformed.answer])).toThrow(UNREADABLE);
  });
}

test('readWatchlist reads every field of a saved list', () => {
  const folded: Watchlist = { ...TECH, entries: [{ kind: 'section', title: 'Folded', isCollapsed: true }] };
  expect(readWatchlist(folded)).toEqual(folded);
});

test('readWatchlist reads a list of no rows, as one somebody just made', () => {
  expect(readWatchlist(TECH)).toEqual(TECH);
});

test('readWatchlists reads every list of an answer in order', () => {
  const answer = [MAJORS, TECH];
  expect(readWatchlists(answer)).toEqual(answer);
});

test('readWatchlists throws on an empty answer', () => {
  expect(() => readWatchlists([])).toThrow(UNREADABLE);
});

test('readWatchlists throws when the answer is no list of lists', () => {
  expect(() => readWatchlists(MAJORS)).toThrow(UNREADABLE);
});

test('readWatchlists throws the unreadable message on a text in place of a list', () => {
  expect(() => readWatchlists('Majors')).toThrow(UNREADABLE);
  expect(() => readWatchlists(['Majors'])).toThrow(UNREADABLE);
});

test('readWatchlists throws when no list is active', () => {
  expect(() => readWatchlists([{ ...MAJORS, isActive: false }])).toThrow(UNREADABLE);
});

test('readWatchlists throws when two lists are active', () => {
  expect(() => readWatchlists([MAJORS, { ...TECH, isActive: true }])).toThrow(UNREADABLE);
});

test('withSymbol appends the symbol as the last row', () => {
  expect(withSymbol(SECTION_ROWS, 'EURUSD')).toEqual([...SECTION_ROWS, { kind: 'symbol', symbol: 'EURUSD' }]);
});

test('withSymbol answers the very rows given when the list holds that symbol', () => {
  expect(withSymbol(SECTION_ROWS, 'GBPUSD')).toBe(SECTION_ROWS);
});

test('withSymbol appends a symbol a section is named after', () => {
  expect(withSymbol(SECTION_ROWS, 'Majors')).toEqual([...SECTION_ROWS, { kind: 'symbol', symbol: 'Majors' }]);
});

test('withoutSymbol removes every row of the symbol and keeps the rest in order', () => {
  const rows: readonly WatchlistEntry[] = [
    ...SECTION_ROWS,
    { kind: 'symbol', symbol: 'EURUSD' },
    { kind: 'symbol', symbol: 'EURUSD' },
  ];
  expect(withoutSymbol(rows, 'EURUSD')).toEqual(SECTION_ROWS);
});

test('withoutSymbol answers the very rows given when the list holds no row of that symbol', () => {
  expect(withoutSymbol(SECTION_ROWS, 'EURUSD')).toBe(SECTION_ROWS);
});

test('withoutSymbol keeps a section named after the symbol', () => {
  expect(withoutSymbol(SECTION_ROWS, 'Majors')).toEqual(SECTION_ROWS);
});
