// @vitest-environment jsdom
import type { KeyboardEvent } from 'react';
import { afterEach, expect, test } from 'vitest';
import { focusCheckedRow, focusFirstRow, handleMenuKey } from '../src/shared/ui/popup/popupMenuKeys';

/** One row a menu draws: the role it plays, the name it shows, and what keeps the keys off it. */
interface RowSpec {
  readonly role: 'menuitem' | 'menuitemradio';
  readonly label: string;
  /** Whether the row carries the disabled attribute, which no key may move the focus to. */
  readonly disabled?: boolean;
  /** Whether a radio row is the choice its menu has checked. */
  readonly checked?: boolean;
}

/** A menu a case drew: the element its keys are answered on, and the rows it draws in order. */
interface DrawnMenu {
  readonly menu: HTMLElement;
  readonly rows: HTMLButtonElement[];
}

/** What one key press asked the page and the menu to do, in the order it asked. */
interface KeyPresses {
  /** 'preventDefault' as the press stops the page default, 'close' as it closes the menu, in that order. */
  readonly log: string[];
  /** Presses one key on the menu's handler, as the menu element does. */
  press(key: string): void;
}

/** One arrow-key walk of a three-row menu, and the row the focus ends on. */
interface WalkCase {
  readonly name: string;
  readonly key: string;
  /** The row the menu opened on, counting from the first; -1 when it opened on no row of its own. */
  readonly openedOn: number;
  /** The row the keys leave the focus on, counting from the first. */
  readonly landedOn: number;
}

/** The menus the cases drew, removed as a case ends so no row of one keeps the page's focus. */
const drawnMenus: HTMLElement[] = [];

afterEach(() => {
  for (const menu of drawnMenus.splice(0)) {
    menu.remove();
  }
});

/** Draws one row as the page draws it: its role, its name and what keeps the keys off it. */
function drawRow(spec: RowSpec): HTMLButtonElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.setAttribute('role', spec.role);
  row.textContent = spec.label;
  if (spec.disabled === true) {
    row.setAttribute('disabled', '');
  }
  if (spec.checked === true) {
    row.setAttribute('aria-checked', 'true');
  }
  return row;
}

/** Draws a menu of the rows a case gives, in the order the keys walk them. */
function drawMenu(specs: readonly RowSpec[]): DrawnMenu {
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  const rows = specs.map(drawRow);
  menu.append(...rows);
  document.body.append(menu);
  drawnMenus.push(menu);
  return { menu, rows };
}

/** The row a case expects the keys to land on, named so a failure shows the position it missed. */
function rowAt(rows: readonly HTMLButtonElement[], index: number): HTMLButtonElement {
  const row = rows.at(index);
  if (row === undefined) {
    throw new Error(`the menu drew no row at ${index}`);
  }
  return row;
}

/** A menu of command rows, numbered in the order the keys walk them. */
function commandRows(count: number): RowSpec[] {
  const rows: RowSpec[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({ role: 'menuitem', label: `Command ${index + 1}` });
  }
  return rows;
}

/** The keydown handleMenuKey reads, recording in the press's log the page default it stops. */
function keyEvent(key: string, log: string[]): KeyboardEvent<HTMLElement> {
  const event = {
    key,
    preventDefault: (): void => {
      log.push('preventDefault');
    },
  };
  return event as KeyboardEvent<HTMLElement>;
}

/** Answers the keys the menu element receives, recording what each press asked for. */
function pressOn(menu: HTMLElement | null): KeyPresses {
  const log: string[] = [];
  const onClose = (): void => {
    log.push('close');
  };
  const press = (key: string): void => {
    handleMenuKey(keyEvent(key, log), menu, onClose);
  };
  return { log, press };
}

/** The walks the arrow keys take in a three-row menu, one case for each side of the wrap they make. */
const WALK_CASES: readonly WalkCase[] = [
  { name: 'ArrowDown steps from the middle row to the row after it', key: 'ArrowDown', openedOn: 1, landedOn: 2 },
  { name: 'ArrowUp steps from the middle row to the row before it', key: 'ArrowUp', openedOn: 1, landedOn: 0 },
  { name: 'ArrowUp wraps from the first row onto the last', key: 'ArrowUp', openedOn: 0, landedOn: 2 },
  { name: 'ArrowUp from no focused row lands on the first', key: 'ArrowUp', openedOn: -1, landedOn: 0 },
];

/** The rows of a menu that has a choice: a command, two radios and the radio it has checked. */
const CHECKED_MENU: readonly RowSpec[] = [
  { role: 'menuitem', label: 'Copy' },
  { role: 'menuitemradio', label: 'EURUSD' },
  { role: 'menuitemradio', label: 'GBPUSD', checked: true },
  { role: 'menuitemradio', label: 'USDJPY' },
];

/** The menus that hold no checked radio the keys may focus: the focus stays where it was. */
const NO_CHECKED_ROW_CASES: readonly { name: string; rows: readonly RowSpec[] | null }[] = [
  {
    name: 'a menu whose only checked radio is disabled',
    rows: [
      { role: 'menuitem', label: 'Copy' },
      { role: 'menuitemradio', label: 'EURUSD', checked: true, disabled: true },
    ],
  },
  { name: 'no menu at all', rows: null },
];

for (const walk of WALK_CASES) {
  test(walk.name, () => {
    const { menu, rows } = drawMenu(commandRows(3));
    if (walk.openedOn >= 0) {
      rowAt(rows, walk.openedOn).focus();
    }
    const presses = pressOn(menu);
    presses.press(walk.key);

    expect(presses.log).toEqual(['preventDefault']);
    expect(document.activeElement).toBe(rowAt(rows, walk.landedOn));
  });
}

test('Escape stops the page default, closes the menu and leaves the focus on the row it was on', () => {
  const { menu, rows } = drawMenu(commandRows(3));
  const opened = rowAt(rows, 1);
  opened.focus();
  const presses = pressOn(menu);
  presses.press('Escape');

  expect(presses.log).toEqual(['preventDefault', 'close']);
  expect(document.activeElement).toBe(opened);
});

test('a key the menu does not answer to leaves the page default and the focus alone', () => {
  const { menu, rows } = drawMenu(commandRows(3));
  const opened = rowAt(rows, 1);
  opened.focus();
  const presses = pressOn(menu);
  presses.press('Enter');

  expect(presses.log).toEqual([]);
  expect(document.activeElement).toBe(opened);
});

test('a menu of commands opens with the focus on its first row, wherever the focus was', () => {
  const { menu, rows } = drawMenu(commandRows(3));
  rowAt(rows, 2).focus();

  focusFirstRow(menu);

  expect(document.activeElement).toBe(rowAt(rows, 0));
});

test('a menu that has a choice opens with the focus on the radio it has checked', () => {
  const { menu, rows } = drawMenu(CHECKED_MENU);
  rowAt(rows, 0).focus();

  focusCheckedRow(menu);

  expect(document.activeElement).toBe(rowAt(rows, 2));
});

for (const missing of NO_CHECKED_ROW_CASES) {
  test(`a checked-row focus finds ${missing.name} and leaves the focus alone`, () => {
    const anchor = rowAt(drawMenu(commandRows(1)).rows, 0);
    anchor.focus();
    const menu = missing.rows === null ? null : drawMenu(missing.rows).menu;

    focusCheckedRow(menu);

    expect(document.activeElement).toBe(anchor);
  });
}
