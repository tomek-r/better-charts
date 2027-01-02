import { expect, test } from 'vitest';
import {
  entryKey,
  keyboardLanding,
  landingAt,
  movedEntry,
  visibleEntries,
  withSection,
  withSectionFolded,
  withSectionTitle,
  withoutSection,
  withSymbol,
} from '../src/features/watchlist/watchlistOrder';
import type { WatchlistEntry } from '../src/features/watchlist/watchlists';
import type { DropEdge, DropIndicator } from '../src/shared/ui/reorder/rowDropTarget';

/** A symbol row of a list. */
function sym(symbol: string): WatchlistEntry {
  return { kind: 'symbol', symbol };
}

/** A section row of a list, unfolded unless a case folds it. */
function sec(title: string, isCollapsed = false): WatchlistEntry {
  return { kind: 'section', title, isCollapsed };
}

/** The rows every case below spells its lists with. */
const EURUSD = sym('EURUSD');
const GBPUSD = sym('GBPUSD');
const XAUUSD = sym('XAUUSD');
const MAJORS = sec('Majors');
const FOLDED_MAJORS = sec('Majors', true);
const MINORS = sec('Minors');
const FOLDED_MINORS = sec('Minors', true);
const OTHERS = sec('Others');

test('entryKey keys a symbol row by its symbol and a section row by its title', () => {
  expect(entryKey(EURUSD)).toBe('symbol:EURUSD');
  expect(entryKey(MAJORS)).toBe('section:Majors');
});

/** One case of the rows a list shows. */
interface VisibleCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly visible: readonly WatchlistEntry[];
}

/** Every shape of list the visible rows must answer for, folded sections included. */
const VISIBLE_CASES: readonly VisibleCase[] = [
  {
    name: 'shows every row of a list that holds no section ahead of them',
    entries: [EURUSD, GBPUSD],
    visible: [EURUSD, GBPUSD],
  },
  {
    name: 'shows the symbols an unfolded section heads below its heading',
    entries: [MAJORS, EURUSD, GBPUSD],
    visible: [MAJORS, EURUSD, GBPUSD],
  },
  {
    name: 'hides the symbols a folded section heads below its folded heading',
    entries: [FOLDED_MAJORS, EURUSD, GBPUSD],
    visible: [FOLDED_MAJORS],
  },
  {
    name: 'hides only the symbols of the folded section, not the ones after it',
    entries: [FOLDED_MAJORS, EURUSD, MINORS, GBPUSD],
    visible: [FOLDED_MAJORS, MINORS, GBPUSD],
  },
  {
    name: 'shows the rows before the first section with no heading over them',
    entries: [EURUSD, FOLDED_MAJORS, GBPUSD],
    visible: [EURUSD, FOLDED_MAJORS],
  },
  { name: 'shows no row of a list that holds none', entries: [], visible: [] },
];

for (const { name, entries, visible } of VISIBLE_CASES) {
  test(`visibleEntries ${name}`, () => {
    expect(visibleEntries(entries)).toEqual(visible);
  });
}

/** One case of where a row dragged over the visible rows lands. */
interface LandingCase {
  readonly name: string;
  readonly rows: readonly WatchlistEntry[];
  readonly fromIndex: number;
  readonly hovered: DropIndicator;
  readonly landing: DropIndicator;
}

/** Every shape of hover a dragged row must land on, folded sections and heading-less rows included. */
const LANDING_CASES: readonly LandingCase[] = [
  {
    name: 'a symbol lands on the edge of the hovered symbol row',
    rows: [MAJORS, EURUSD, GBPUSD],
    fromIndex: 1,
    hovered: { index: 2, edge: 'after' },
    landing: { index: 2, edge: 'after' },
  },
  {
    name: 'a symbol lands on the edge of the hovered section heading',
    rows: [MAJORS, EURUSD, MINORS, GBPUSD],
    fromIndex: 1,
    hovered: { index: 2, edge: 'before' },
    landing: { index: 2, edge: 'before' },
  },
  {
    name: 'a section dragged down lands after the last row of the hovered section',
    rows: [MAJORS, EURUSD, MINORS, GBPUSD, XAUUSD],
    fromIndex: 0,
    hovered: { index: 3, edge: 'before' },
    landing: { index: 4, edge: 'after' },
  },
  {
    name: 'a section dragged up lands before the heading of the hovered section',
    rows: [MAJORS, EURUSD, GBPUSD, MINORS, XAUUSD],
    fromIndex: 3,
    hovered: { index: 1, edge: 'after' },
    landing: { index: 0, edge: 'before' },
  },
  {
    name: 'a section dragged down over a folded heading lands after that heading',
    rows: [MAJORS, FOLDED_MINORS],
    fromIndex: 0,
    hovered: { index: 1, edge: 'before' },
    landing: { index: 1, edge: 'after' },
  },
  {
    name: 'a section dragged over the rows above every section lands after them',
    rows: [EURUSD, GBPUSD, MAJORS, XAUUSD],
    fromIndex: 2,
    hovered: { index: 0, edge: 'before' },
    landing: { index: 1, edge: 'after' },
  },
  {
    name: 'a section dragged over its own heading lands after its own last row',
    rows: [MAJORS, EURUSD, MINORS],
    fromIndex: 0,
    hovered: { index: 0, edge: 'before' },
    landing: { index: 1, edge: 'after' },
  },
];

for (const landingCase of LANDING_CASES) {
  test(`landingAt lands ${landingCase.name}`, () => {
    const landing = landingAt(landingCase.rows, landingCase.fromIndex, landingCase.hovered);
    expect(landing).toEqual(landingCase.landing);
  });
}

/** One case of where one keyboard step puts the dragged row of the visible rows. */
interface KeyboardCase {
  readonly name: string;
  readonly rows: readonly WatchlistEntry[];
  readonly fromIndex: number;
  readonly step: 1 | -1;
  readonly landing: DropIndicator | undefined;
}

/** Every step the keyboard moves a dragged row by, both ends of the rows included. */
const KEYBOARD_CASES: readonly KeyboardCase[] = [
  {
    name: 'a symbol steps before the row above it',
    rows: [EURUSD, GBPUSD],
    fromIndex: 1,
    step: -1,
    landing: { index: 0, edge: 'before' },
  },
  {
    name: 'a symbol steps after the row below it',
    rows: [EURUSD, GBPUSD],
    fromIndex: 0,
    step: 1,
    landing: { index: 1, edge: 'after' },
  },
  {
    name: 'a symbol at the first row steps nowhere',
    rows: [EURUSD, GBPUSD],
    fromIndex: 0,
    step: -1,
    landing: undefined,
  },
  {
    name: 'a symbol at the last row of the list steps nowhere',
    rows: [MAJORS, EURUSD],
    fromIndex: 1,
    step: 1,
    landing: undefined,
  },
  {
    name: 'a section steps before the heading of the previous section',
    rows: [MAJORS, EURUSD, MINORS, GBPUSD],
    fromIndex: 2,
    step: -1,
    landing: { index: 0, edge: 'before' },
  },
  {
    name: 'a section steps after the last row of the next section',
    rows: [MAJORS, EURUSD, MINORS, GBPUSD, XAUUSD],
    fromIndex: 0,
    step: 1,
    landing: { index: 4, edge: 'after' },
  },
  {
    name: 'a section with only heading-less rows above it steps nowhere',
    rows: [EURUSD, MAJORS, GBPUSD],
    fromIndex: 1,
    step: -1,
    landing: undefined,
  },
  {
    name: 'a section below heading-less rows steps above the section before it',
    rows: [EURUSD, MAJORS, GBPUSD, MINORS, XAUUSD],
    fromIndex: 3,
    step: -1,
    landing: { index: 1, edge: 'before' },
  },
  {
    name: 'the last section steps nowhere',
    rows: [MAJORS, EURUSD, MINORS],
    fromIndex: 2,
    step: 1,
    landing: undefined,
  },
  {
    name: 'a section steps after the heading of the folded section below it',
    rows: [MAJORS, EURUSD, FOLDED_MINORS],
    fromIndex: 0,
    step: 1,
    landing: { index: 2, edge: 'after' },
  },
];

for (const keyboardCase of KEYBOARD_CASES) {
  test(`keyboardLanding moves ${keyboardCase.name}`, () => {
    const landing = keyboardLanding(keyboardCase.rows, keyboardCase.fromIndex, keyboardCase.step);
    expect(landing).toEqual(keyboardCase.landing);
  });
}

/** One case of rows moved to the edge of another row. */
interface MoveCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly movedKey: string;
  readonly targetKey: string;
  readonly edge: DropEdge;
  readonly moved: readonly WatchlistEntry[];
}

/** Every move a drag or a keyboard step asks of the rows, folded sections included. */
const MOVE_CASES: readonly MoveCase[] = [
  {
    name: 'a symbol moves alone before the target symbol',
    entries: [MAJORS, EURUSD, GBPUSD, XAUUSD],
    movedKey: 'symbol:XAUUSD',
    targetKey: 'symbol:EURUSD',
    edge: 'before',
    moved: [MAJORS, XAUUSD, EURUSD, GBPUSD],
  },
  {
    name: 'the first symbol moves after the last row',
    entries: [EURUSD, GBPUSD],
    movedKey: 'symbol:EURUSD',
    targetKey: 'symbol:GBPUSD',
    edge: 'after',
    moved: [GBPUSD, EURUSD],
  },
  {
    name: 'a symbol dropped after a folded heading opens it and lands under it',
    entries: [EURUSD, FOLDED_MAJORS, GBPUSD, XAUUSD],
    movedKey: 'symbol:EURUSD',
    targetKey: 'section:Majors',
    edge: 'after',
    moved: [MAJORS, EURUSD, GBPUSD, XAUUSD],
  },
  {
    name: 'a symbol dropped before the next heading opens the folded section it joins',
    entries: [FOLDED_MAJORS, EURUSD, MINORS, GBPUSD],
    movedKey: 'symbol:GBPUSD',
    targetKey: 'section:Minors',
    edge: 'before',
    moved: [MAJORS, EURUSD, GBPUSD, MINORS],
  },
  {
    name: 'a section takes the symbols it heads along, hidden ones too',
    entries: [MAJORS, EURUSD, FOLDED_MINORS, GBPUSD, OTHERS, XAUUSD],
    movedKey: 'section:Minors',
    targetKey: 'section:Others',
    edge: 'after',
    moved: [MAJORS, EURUSD, OTHERS, XAUUSD, FOLDED_MINORS, GBPUSD],
  },
  {
    name: 'a section moved after a folded section lands after all the rows it heads',
    entries: [MAJORS, EURUSD, FOLDED_MINORS, GBPUSD],
    movedKey: 'section:Majors',
    targetKey: 'section:Minors',
    edge: 'after',
    moved: [FOLDED_MINORS, GBPUSD, MAJORS, EURUSD],
  },
  {
    name: 'a section moves before another section, taking its rows along',
    entries: [MAJORS, EURUSD, MINORS, GBPUSD],
    movedKey: 'section:Minors',
    targetKey: 'section:Majors',
    edge: 'before',
    moved: [MINORS, GBPUSD, MAJORS, EURUSD],
  },
  {
    name: 'a section moved before another leaves the folded section above it folded',
    entries: [FOLDED_MAJORS, EURUSD, MINORS, GBPUSD, OTHERS, XAUUSD],
    movedKey: 'section:Others',
    targetKey: 'section:Minors',
    edge: 'before',
    moved: [FOLDED_MAJORS, EURUSD, OTHERS, XAUUSD, MINORS, GBPUSD],
  },
  {
    name: 'a section moved after the heading-less rows lands before the first section',
    entries: [EURUSD, MAJORS, GBPUSD, MINORS, XAUUSD],
    movedKey: 'section:Minors',
    targetKey: 'symbol:EURUSD',
    edge: 'after',
    moved: [EURUSD, MINORS, XAUUSD, MAJORS, GBPUSD],
  },
  {
    name: 'a symbol moves within its own section with no heading opened',
    entries: [MAJORS, EURUSD, GBPUSD, XAUUSD],
    movedKey: 'symbol:EURUSD',
    targetKey: 'symbol:XAUUSD',
    edge: 'before',
    moved: [MAJORS, GBPUSD, EURUSD, XAUUSD],
  },
];

for (const moveCase of MOVE_CASES) {
  test(`movedEntry keeps the rows in order when ${moveCase.name}`, () => {
    const { entries, movedKey, targetKey, edge } = moveCase;
    expect(movedEntry(entries, movedKey, targetKey, edge)).toEqual(moveCase.moved);
  });
}

test('movedEntry answers the rows given when the move changes nothing', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD, MINORS, GBPUSD];
  expect(movedEntry(rows, 'symbol:EURUSD', 'symbol:EURUSD', 'before')).toBe(rows);
  expect(movedEntry(rows, 'section:Minors', 'section:Minors', 'before')).toBe(rows);
  expect(movedEntry(rows, 'section:Majors', 'symbol:EURUSD', 'after')).toBe(rows);
});

test('movedEntry answers the rows given when a section lands on one of its own symbols', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD, GBPUSD];
  expect(movedEntry(rows, 'section:Majors', 'symbol:EURUSD', 'before')).toBe(rows);
  expect(movedEntry(rows, 'section:Majors', 'symbol:GBPUSD', 'after')).toBe(rows);
});

test('movedEntry answers the rows given when either key is not in them', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD];
  expect(movedEntry(rows, 'symbol:NOPE', 'symbol:EURUSD', 'before')).toBe(rows);
  expect(movedEntry(rows, 'symbol:EURUSD', 'section:Nope', 'after')).toBe(rows);
});

test('withSection appends an unfolded section as the last row', () => {
  expect(withSection([EURUSD], 'Majors')).toEqual([EURUSD, MAJORS]);
});

test('withSection appends the first section of a list holding no row', () => {
  expect(withSection([], 'Majors')).toEqual([MAJORS]);
});

/** One case of rows whose section heading is dropped. */
interface WithoutSectionCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly title: string;
  readonly remaining: readonly WatchlistEntry[];
}

/** Every shape of list a dropped heading leaves behind, folded sections included. */
const WITHOUT_SECTION_CASES: readonly WithoutSectionCase[] = [
  {
    name: 'drops the heading and keeps the symbols it headed in place',
    entries: [MAJORS, EURUSD, MINORS, GBPUSD],
    title: 'Majors',
    remaining: [EURUSD, MINORS, GBPUSD],
  },
  {
    name: 'opens the folded section that heads the symbols left behind',
    entries: [FOLDED_MAJORS, EURUSD, MINORS, GBPUSD],
    title: 'Minors',
    remaining: [MAJORS, EURUSD, GBPUSD],
  },
  {
    name: 'leaves an unfolded section above an unfolded neighbour open',
    entries: [MAJORS, EURUSD, MINORS, GBPUSD],
    title: 'Minors',
    remaining: [MAJORS, EURUSD, GBPUSD],
  },
  {
    name: 'leaves the folded section above a heading that heads no symbol folded',
    entries: [FOLDED_MAJORS, EURUSD, OTHERS],
    title: 'Others',
    remaining: [FOLDED_MAJORS, EURUSD],
  },
  {
    name: 'frees the symbols above every section with no heading over them',
    entries: [EURUSD, MAJORS, GBPUSD],
    title: 'Majors',
    remaining: [EURUSD, GBPUSD],
  },
  {
    name: 'drops a heading that heads no symbol at all',
    entries: [MAJORS, MINORS, EURUSD],
    title: 'Majors',
    remaining: [MINORS, EURUSD],
  },
  {
    name: 'drops a folded heading itself, keeping the symbols it hid',
    entries: [FOLDED_MAJORS, EURUSD],
    title: 'Majors',
    remaining: [EURUSD],
  },
];

for (const withoutSectionCase of WITHOUT_SECTION_CASES) {
  test(`withoutSection ${withoutSectionCase.name}`, () => {
    const { entries, title } = withoutSectionCase;
    expect(withoutSection(entries, title)).toEqual(withoutSectionCase.remaining);
  });
}

test('withoutSection answers the rows given when no section has that title', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD];
  expect(withoutSection(rows, 'Nope')).toBe(rows);
});

/** One case of naming a section. */
interface RenameCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly title: string;
  readonly nextTitle: string;
  readonly renamed: readonly WatchlistEntry[];
}

/** Every rename a section takes, a folded section and a symbol of the same name included. */
const RENAME_CASES: readonly RenameCase[] = [
  {
    name: 'renames the section and keeps the symbols it heads in place',
    entries: [MAJORS, EURUSD],
    title: 'Majors',
    nextTitle: 'Minors',
    renamed: [MINORS, EURUSD],
  },
  {
    name: 'renames a folded section and keeps it folded',
    entries: [FOLDED_MAJORS, EURUSD],
    title: 'Majors',
    nextTitle: 'Minors',
    renamed: [FOLDED_MINORS, EURUSD],
  },
  {
    name: 'leaves a symbol named like the section it renames as it is',
    entries: [MAJORS, EURUSD],
    title: 'Majors',
    nextTitle: 'EURUSD',
    renamed: [sec('EURUSD'), EURUSD],
  },
];

for (const renameCase of RENAME_CASES) {
  test(`withSectionTitle ${renameCase.name}`, () => {
    const { entries, title, nextTitle } = renameCase;
    expect(withSectionTitle(entries, title, nextTitle)).toEqual(renameCase.renamed);
  });
}

test('withSectionTitle answers the rows given when no title changes', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD];
  expect(withSectionTitle(rows, 'Majors', 'Majors')).toBe(rows);
  expect(withSectionTitle(rows, 'Nope', 'Minors')).toBe(rows);
});

/** One case of folding or unfolding a section. */
interface FoldCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly title: string;
  readonly isCollapsed: boolean;
  readonly folded: readonly WatchlistEntry[];
}

/** Every fold a section takes, from either state. */
const FOLD_CASES: readonly FoldCase[] = [
  {
    name: 'folds the symbols a section heads under its heading',
    entries: [MAJORS, EURUSD],
    title: 'Majors',
    isCollapsed: true,
    folded: [FOLDED_MAJORS, EURUSD],
  },
  {
    name: 'unfolds a folded section, showing the symbols it heads',
    entries: [FOLDED_MAJORS, EURUSD],
    title: 'Majors',
    isCollapsed: false,
    folded: [MAJORS, EURUSD],
  },
  {
    name: 'folds a section that heads no symbol yet',
    entries: [EURUSD, MAJORS],
    title: 'Majors',
    isCollapsed: true,
    folded: [EURUSD, FOLDED_MAJORS],
  },
];

for (const foldCase of FOLD_CASES) {
  test(`withSectionFolded ${foldCase.name}`, () => {
    const { entries, title, isCollapsed } = foldCase;
    expect(withSectionFolded(entries, title, isCollapsed)).toEqual(foldCase.folded);
  });
}

test('withSectionFolded answers the rows given when the section is folded as asked', () => {
  const rows: readonly WatchlistEntry[] = [FOLDED_MAJORS, EURUSD];
  expect(withSectionFolded(rows, 'Majors', true)).toBe(rows);
  expect(withSectionFolded(rows, 'Nope', true)).toBe(rows);
});

test('withSymbol appends the symbol after the rows the list holds', () => {
  expect(withSymbol([MAJORS, EURUSD], 'GBPUSD')).toEqual([MAJORS, EURUSD, GBPUSD]);
});

test('withSymbol opens the folded section that receives the appended symbol', () => {
  expect(withSymbol([FOLDED_MAJORS, EURUSD], 'GBPUSD')).toEqual([MAJORS, EURUSD, GBPUSD]);
});

test('withSymbol answers the very rows given when the list holds the symbol', () => {
  const rows: readonly WatchlistEntry[] = [MAJORS, EURUSD];
  expect(withSymbol(rows, 'EURUSD')).toBe(rows);
});

test('withSymbol appends the first row of a list holding none', () => {
  expect(withSymbol([], 'EURUSD')).toEqual([EURUSD]);
});
