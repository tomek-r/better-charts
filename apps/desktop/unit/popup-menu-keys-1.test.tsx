// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { focusFirstRow, handleMenuKey } from '../src/shared/ui/popup/popupMenuKeys';

type RowAttrs = Readonly<Record<string, string>>;

interface MenuFixture {
  readonly menu: HTMLElement;
  readonly rows: HTMLButtonElement[];
}

function fillMenu(menu: HTMLElement, fixtures: readonly RowAttrs[]): HTMLButtonElement[] {
  return fixtures.map((attrs, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.setAttribute('role', 'menuitem');
    for (const [name, value] of Object.entries(attrs)) {
      row.setAttribute(name, value);
    }
    row.textContent = `row ${index}`;
    menu.append(row);
    return row;
  });
}

function attachMenu(fixtures: readonly RowAttrs[]): MenuFixture {
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  const rows = fillMenu(menu, fixtures);
  document.body.append(menu);
  return { menu, rows };
}

function rowAt(rows: readonly HTMLButtonElement[], index: number): HTMLButtonElement {
  const row = rows.at(index);
  if (row === undefined) {
    throw new Error(`missing row ${index}`);
  }
  return row;
}

function KeyMenu() {
  return (
    <div
      role="menu"
      onKeyDown={(event) => {
        handleMenuKey(event, event.currentTarget, () => undefined);
      }}
    />
  );
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

interface FirstRowCase {
  readonly name: string;
  readonly rows: readonly RowAttrs[];
  readonly expectedRow: number;
}

const FIRST_ROW_CASES: readonly FirstRowCase[] = [
  { name: 'an enabled row', rows: [{}], expectedRow: 0 },
  { name: 'the row after a disabled row', rows: [{ disabled: '' }, {}], expectedRow: 1 },
  { name: 'the row after an aria-disabled row', rows: [{ 'aria-disabled': 'true' }, {}], expectedRow: 1 },
  { name: 'an aria-disabled false row', rows: [{ 'aria-disabled': 'false' }], expectedRow: 0 },
  { name: 'an aria-disabled empty row', rows: [{ 'aria-disabled': '' }], expectedRow: 0 },
];

for (const focusCase of FIRST_ROW_CASES) {
  test(`focusFirstRow focuses ${focusCase.name}`, () => {
    const { menu, rows } = attachMenu(focusCase.rows);
    const expected = rowAt(rows, focusCase.expectedRow);

    focusFirstRow(menu);

    expect(document.activeElement).toBe(expected);
  });
}

test('focusFirstRow leaves the focus alone when the menu is missing', () => {
  const outside = document.createElement('button');
  outside.type = 'button';
  document.body.append(outside);
  outside.focus();

  expect(() => focusFirstRow(null)).not.toThrow();
  expect(document.activeElement).toBe(outside);
});

interface KeyCase {
  readonly name: string;
  readonly key: string;
  readonly focusedRow: number;
  readonly expectedRow: number;
}

const KEY_CASES: readonly KeyCase[] = [
  { name: 'Home moves to the first row', key: 'Home', focusedRow: 2, expectedRow: 0 },
  { name: 'End moves to the last row', key: 'End', focusedRow: 1, expectedRow: 2 },
  { name: 'ArrowDown moves to the next row', key: 'ArrowDown', focusedRow: 0, expectedRow: 1 },
];

for (const keyCase of KEY_CASES) {
  test(`handleMenuKey ${keyCase.name}`, () => {
    render(<KeyMenu />);
    const menu = screen.getByRole('menu');
    const rows = fillMenu(menu, [{}, {}, {}]);
    rowAt(rows, keyCase.focusedRow).focus();

    const notPrevented = fireEvent.keyDown(menu, { key: keyCase.key });

    expect(notPrevented).toBe(false);
    expect(document.activeElement).toBe(rowAt(rows, keyCase.expectedRow));
  });
}
