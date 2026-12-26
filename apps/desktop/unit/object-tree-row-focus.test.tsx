// @vitest-environment jsdom
import type { KeyboardEvent } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import {
  ROW_NAME_CLASS,
  focusRowNameAt,
  rowNameButtons,
  walkRowFocus,
} from '../src/features/object-tree/objectTreeRowFocus';

/** A row of the tree: the index its name button is found by and the symbol the button shows. */
interface RowSpec {
  readonly index: number;
  readonly symbol: string;
}

/** A mounted list of rows, with the name buttons of those rows topmost first. */
interface RowList {
  readonly list: HTMLUListElement;
  readonly nameButtons: HTMLButtonElement[];
}

/** One arrow-key walk over the three rows: the key, the row focused before and after, and the stops. */
interface WalkCase {
  readonly name: string;
  readonly key: string;
  readonly from: number;
  readonly to: number;
  /** How often walkRowFocus must call preventDefault: once for an arrow key, never for another key. */
  readonly stops: number;
}

/** The three rows every walk runs over, indexed in list order. */
const ROWS: readonly RowSpec[] = [
  { index: 0, symbol: 'EURUSD' },
  { index: 1, symbol: 'GBPUSD' },
  { index: 2, symbol: 'USDJPY' },
];

/** Row indices the three rows of a list do not have. */
const MISSING_ROW_INDICES: readonly number[] = [-1, ROWS.length];

/** What each key does to the focus of the three rows, and whether the walk stops the browser default. */
const WALK_CASES: readonly WalkCase[] = [
  { name: 'ArrowDown walks to the next row', key: 'ArrowDown', from: 0, to: 1, stops: 1 },
  { name: 'ArrowUp walks to the previous row', key: 'ArrowUp', from: 2, to: 1, stops: 1 },
  { name: 'ArrowDown on the last row holds the focus', key: 'ArrowDown', from: 2, to: 2, stops: 1 },
  { name: 'ArrowUp on the first row holds the focus', key: 'ArrowUp', from: 0, to: 0, stops: 1 },
  { name: 'a letter key leaves the focus alone', key: 'a', from: 0, to: 0, stops: 0 },
  { name: 'Enter leaves the focus alone', key: 'Enter', from: 0, to: 0, stops: 0 },
];

/** What one case mounted into the page, torn down so no row of one case leaks into the next. */
const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const element of mounted.splice(0)) {
    element.remove();
  }
});

/** One row's name button, carrying the class the arrow keys walk by. */
function nameButton(symbol: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = ROW_NAME_CLASS;
  button.textContent = symbol;
  return button;
}

/** Mounts one list whose rows are the given rows, each holding its name button. */
function mountRows(rows: readonly RowSpec[]): RowList {
  const list = document.createElement('ul');
  const nameButtons: HTMLButtonElement[] = [];
  for (const row of rows) {
    const rowElement = document.createElement('li');
    rowElement.dataset.rowIndex = String(row.index);
    const button = nameButton(row.symbol);
    rowElement.append(button);
    list.append(rowElement);
    nameButtons.push(button);
  }
  document.body.append(list);
  mounted.push(list);
  return { list, nameButtons };
}

/** Presses `key` on one name button as the tree does, returning how often the walk stopped the default. */
function pressRowKey(button: HTMLButtonElement, key: string): number {
  const preventDefault = vi.fn();
  const event = { key, currentTarget: button, preventDefault } as unknown as KeyboardEvent<HTMLButtonElement>;
  walkRowFocus(event);
  return preventDefault.mock.calls.length;
}

test('the row name class is the one the tree renders on every name button', () => {
  expect(ROW_NAME_CLASS).toBe('object-tree-row-name');
});

test('rowNameButtons lists the name buttons of a list, topmost first', () => {
  const { list, nameButtons } = mountRows(ROWS);

  const found = rowNameButtons(list);

  expect(found).toHaveLength(nameButtons.length);
  found.forEach((button, index) => {
    expect(button, `name button ${index}`).toBe(nameButtons[index]);
  });
});

test('rowNameButtons has no button when there is no list to walk', () => {
  expect(rowNameButtons(null)).toStrictEqual([]);
});

for (const row of ROWS) {
  test(`focusRowNameAt focuses the name button of row ${row.index}`, () => {
    const { list, nameButtons } = mountRows(ROWS);

    focusRowNameAt(list, row.index);

    expect(document.activeElement).toBe(nameButtons[row.index]);
  });
}

for (const rowIndex of MISSING_ROW_INDICES) {
  test(`focusRowNameAt leaves the focus alone for the row index ${rowIndex} the list lacks`, () => {
    const { list, nameButtons } = mountRows(ROWS);
    nameButtons[0].focus();

    focusRowNameAt(list, rowIndex);

    expect(document.activeElement).toBe(nameButtons[0]);
  });
}

for (const walk of WALK_CASES) {
  test(walk.name, () => {
    const { nameButtons } = mountRows(ROWS);
    const button = nameButtons[walk.from];
    button.focus();

    const stops = pressRowKey(button, walk.key);

    expect(document.activeElement).toBe(nameButtons[walk.to]);
    expect(stops).toBe(walk.stops);
  });
}

test('a name button outside any list has no row to walk to', () => {
  const button = nameButton('EURUSD');
  document.body.append(button);
  mounted.push(button);
  button.focus();

  const stops = pressRowKey(button, 'ArrowDown');

  expect(document.activeElement).toBe(button);
  expect(stops).toBe(1);
});
