// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WatchlistAccount } from '../src/features/watchlist/useWatchlistAccount';
import { WatchlistMenu } from '../src/features/watchlist/WatchlistMenu';
import type { Watchlist, WatchlistEntry } from '../src/features/watchlist/watchlists';
import { InertResizeObserver } from './helpers/inertResizeObserver';

/** The account the menu shows: the login and the server its first line reads. */
const ACCOUNT: WatchlistAccount = { accountKey: '1049:MetaQuotes-Demo', login: '1049', server: 'MetaQuotes-Demo' };

/** The account line the menu opens with, as plain text rather than as a row of the menu. */
const ACCOUNT_LINE = '1049, MetaQuotes-Demo';

/** The command rows every menu offers, in menu order. */
const COMMANDS: readonly string[] = ['Create new list…', 'Rename…', 'Make a copy…', 'Clear list', 'Delete list'];

/** The rows the active list of most cases holds, which a copy of it carries over in the same order. */
const FOREX_ROWS: readonly WatchlistEntry[] = [
  { kind: 'symbol', symbol: 'EURUSD' },
  { kind: 'symbol', symbol: 'GBPUSD' },
];

beforeEach(() => {
  // The popup hangs by a resize observer, and a dialog that says reduced motion is on leaves as it opens.
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
  vi.stubGlobal('matchMedia', (): { readonly matches: boolean } => ({ matches: true }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** One saved list of a case: its id, its name, the symbols it holds and whether the account shows it. */
function savedList(watchlistId: string, name: string, symbols: readonly string[], isActive: boolean): Watchlist {
  return { watchlistId, name, isActive, entries: symbols.map((symbol) => ({ kind: 'symbol', symbol })) };
}

/** The two lists most cases open the menu over: 'Forex' with two symbols is the active one, 'Ideas' is empty. */
function twoLists(): readonly Watchlist[] {
  return [savedList('fx', 'Forex', ['EURUSD', 'GBPUSD'], true), savedList('ideas', 'Ideas', [], false)];
}

/** Every call the menu made while a case ran, in the order it made them. */
interface MenuLog {
  readonly activated: string[];
  readonly created: { readonly name: string; readonly entries: readonly WatchlistEntry[] }[];
  readonly renamed: { readonly watchlistId: string; readonly name: string }[];
  readonly cleared: string[];
  readonly deleted: string[];
}

/** The list the account of a case shows, which the trigger names and the commands act on. */
function activeListOf(lists: readonly Watchlist[]): Watchlist {
  const active = lists.find((list) => list.isActive);
  if (active === undefined) {
    throw new Error('the case lists no active watchlist');
  }
  return active;
}

/** Renders the menu over the lists of a case and hands back the log the menu wrote to. */
function renderMenu(lists: readonly Watchlist[]): MenuLog {
  const log: MenuLog = { activated: [], created: [], renamed: [], cleared: [], deleted: [] };
  render(
    <WatchlistMenu
      account={ACCOUNT}
      lists={lists}
      active={activeListOf(lists)}
      onActivate={(watchlistId) => {
        log.activated.push(watchlistId);
      }}
      onCreate={(name, entries) => {
        log.created.push({ name, entries });
      }}
      onRename={(watchlistId, name) => {
        log.renamed.push({ watchlistId, name });
      }}
      onClear={(watchlistId) => {
        log.cleared.push(watchlistId);
      }}
      onDelete={(watchlistId) => {
        log.deleted.push(watchlistId);
      }}
    />,
  );
  return log;
}

/** Presses the list button of the active list and hands back the menu it opened. */
function openMenu(activeName: string): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: `Current list: ${activeName}` }));
  return screen.getByRole('menu', { name: 'Watchlists' });
}

/** The radio row of a list, by the list's name. */
function listRow(name: string): HTMLElement {
  return screen.getByRole('menuitemradio', { name });
}

/** The tick the row of the active list draws, or null for a row that draws none. */
function rowTick(row: HTMLElement): Element | null {
  return row.querySelector('.watchlist-menu-check');
}

/** The command row of a label. */
function commandRow(label: string): HTMLElement {
  return screen.getByRole('menuitem', { name: label });
}

/** The dialog the menu opened, by the title it names itself with. */
function dialog(title: string): HTMLElement {
  return screen.getByRole('dialog', { name: title });
}

/** The Name field of the open name dialog. */
function nameField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: 'Name' });
  if (!(field instanceof HTMLInputElement)) {
    throw new Error('the name dialog drew no input field');
  }
  return field;
}

/** Types a name into the open dialog's field. */
function typeName(name: string): void {
  fireEvent.change(nameField(), { target: { value: name } });
}

/** Submits the open name dialog as Enter in its field does, by submitting the form the field sits in. */
function submitNameField(): void {
  const form = nameField().form;
  if (form === null) {
    throw new Error('the name field sits in no form to submit');
  }
  fireEvent.submit(form);
}

test('the list button names the active list and opens the menu named Watchlists', () => {
  renderMenu(twoLists());

  const trigger = screen.getByRole('button', { name: 'Current list: Forex' });
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');

  const menu = openMenu('Forex');

  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(menu.getAttribute('aria-label')).toBe('Watchlists');
});

test('the menu opens on the account as plain text, then one radio per list, checked as the account shows it', () => {
  renderMenu(twoLists());

  const menu = openMenu('Forex');
  const rows = screen.getAllByRole('menuitemradio');

  expect(menu.firstElementChild?.textContent).toBe(ACCOUNT_LINE);
  expect(screen.queryByRole('menuitemradio', { name: ACCOUNT_LINE })).toBeNull();
  expect(rows.map((row) => row.textContent)).toEqual(['Forex', 'Ideas']);
  expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['true', 'false']);
});

test('only the row of the active list carries the tick, and every row still reads as its list name', () => {
  renderMenu(twoLists());

  openMenu('Forex');

  // The tick is hidden from assistive tech, so each row answers to the list name alone.
  expect(rowTick(listRow('Forex'))).not.toBeNull();
  expect(rowTick(listRow('Ideas'))).toBeNull();
});

test('a separator stands between the lists and the five commands, which come in menu order', () => {
  renderMenu(twoLists());

  openMenu('Forex');

  expect(screen.getByRole('separator')).not.toBeNull();
  expect(screen.getAllByRole('menuitem').map((row) => row.textContent)).toEqual(COMMANDS);
});

test('choosing another list activates it and closes the menu', () => {
  const log = renderMenu(twoLists());

  openMenu('Forex');
  fireEvent.click(listRow('Ideas'));

  expect(log.activated).toEqual(['ideas']);
  expect(screen.queryByRole('menu')).toBeNull();
});

/** One set of lists a case opens the menu over, and whether Clear list and Delete list are refused there. */
interface CommandCase {
  readonly name: string;
  readonly lists: readonly Watchlist[];
  readonly activeName: string;
  readonly clearDisabled: boolean;
  readonly deleteDisabled: boolean;
}

const COMMAND_CASES: readonly CommandCase[] = [
  {
    name: 'Clear list and Delete list are both allowed while another list stands beside one that holds symbols',
    lists: [savedList('fx', 'Forex', ['EURUSD'], true), savedList('ideas', 'Ideas', [], false)],
    activeName: 'Forex',
    clearDisabled: false,
    deleteDisabled: false,
  },
  {
    name: 'Clear list is refused for an active list that holds no symbols',
    lists: [savedList('fx', 'Forex', [], true), savedList('ideas', 'Ideas', ['EURUSD'], false)],
    activeName: 'Forex',
    clearDisabled: true,
    deleteDisabled: false,
  },
  {
    name: 'Delete list is refused for the last list the account has',
    lists: [savedList('fx', 'Forex', ['EURUSD'], true)],
    activeName: 'Forex',
    clearDisabled: false,
    deleteDisabled: true,
  },
];

for (const commandCase of COMMAND_CASES) {
  test(commandCase.name, () => {
    renderMenu(commandCase.lists);

    openMenu(commandCase.activeName);

    expect(commandRow('Clear list').hasAttribute('disabled')).toBe(commandCase.clearDisabled);
    expect(commandRow('Delete list').hasAttribute('disabled')).toBe(commandCase.deleteDisabled);
  });
}

/** One command that asks before it runs: the confirmation it opens and the log its run writes to. */
interface ConfirmCase {
  readonly command: string;
  readonly title: string;
  readonly confirmLabel: string;
  readonly asked: (log: MenuLog) => readonly string[];
  readonly changed: readonly string[];
}

const CONFIRM_CASES: readonly ConfirmCase[] = [
  {
    command: 'Clear list',
    title: 'Clear list',
    confirmLabel: 'Clear',
    asked: (log) => log.cleared,
    changed: ['fx'],
  },
  {
    command: 'Delete list',
    title: 'Delete list',
    confirmLabel: 'Delete',
    asked: (log) => log.deleted,
    changed: ['fx'],
  },
];

for (const confirmCase of CONFIRM_CASES) {
  test(`${confirmCase.command} confirms in a portalled dialog that names the list before it changes it`, () => {
    const log = renderMenu(twoLists());

    openMenu('Forex');
    fireEvent.click(commandRow(confirmCase.command));

    const panel = dialog(confirmCase.title);
    expect(panel.textContent).toContain('Forex');
    expect(panel.parentElement?.parentElement).toBe(document.body);
    expect(confirmCase.asked(log)).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: confirmCase.confirmLabel }));

    expect(confirmCase.asked(log)).toEqual(confirmCase.changed);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test(`${confirmCase.command} changes nothing when its confirmation is cancelled`, () => {
    const log = renderMenu(twoLists());

    openMenu('Forex');
    fireEvent.click(commandRow(confirmCase.command));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(confirmCase.asked(log)).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
}

/** One command that asks for a name: its dialog's title and the name the field starts at. */
interface NamingCase {
  readonly command: string;
  readonly title: string;
  readonly startingName: string;
}

const NAMING_CASES: readonly NamingCase[] = [
  { command: 'Create new list…', title: 'New list', startingName: '' },
  { command: 'Rename…', title: 'Rename list', startingName: 'Forex' },
  { command: 'Make a copy…', title: 'Copy list', startingName: 'Forex copy' },
];

for (const namingCase of NAMING_CASES) {
  test(`${namingCase.command} asks the name in a portalled dialog whose Save is the form's submit button`, () => {
    renderMenu(twoLists());

    openMenu('Forex');
    fireEvent.click(commandRow(namingCase.command));

    const panel = dialog(namingCase.title);
    expect(panel.parentElement?.parentElement).toBe(document.body);
    expect(nameField().value).toBe(namingCase.startingName);
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('submit');
  });
}

test('Create saves the list under the name typed, holding no symbols', () => {
  const log = renderMenu(twoLists());

  openMenu('Forex');
  fireEvent.click(commandRow('Create new list…'));
  typeName('Ideas');
  submitNameField();

  expect(log.created).toEqual([{ name: 'Ideas', entries: [] }]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('Rename saves the active list under the name typed', () => {
  const log = renderMenu(twoLists());

  openMenu('Forex');
  fireEvent.click(commandRow('Rename…'));
  typeName('Spot');
  submitNameField();

  expect(log.renamed).toEqual([{ watchlistId: 'fx', name: 'Spot' }]);
});

test('Make a copy saves a new list of the active name and copy, holding the same symbols', () => {
  const log = renderMenu(twoLists());

  openMenu('Forex');
  fireEvent.click(commandRow('Make a copy…'));
  submitNameField();

  expect(log.created).toEqual([{ name: 'Forex copy', entries: FOREX_ROWS }]);
});

/** One name the Save button waits on: an emptied field, and a field of spaces alone. */
interface BlankNameCase {
  readonly name: string;
  readonly typed: string;
}

const BLANK_NAME_CASES: readonly BlankNameCase[] = [
  { name: 'an emptied field', typed: '' },
  { name: 'a field of spaces alone', typed: '   ' },
];

for (const blankCase of BLANK_NAME_CASES) {
  test(`Save waits for a name when the dialog's field holds ${blankCase.name}`, () => {
    renderMenu(twoLists());

    openMenu('Forex');
    fireEvent.click(commandRow('Rename…'));
    typeName(blankCase.typed);

    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);
  });
}

test('a blank name submitted saves nothing and leaves the dialog open', () => {
  const log = renderMenu(twoLists());

  openMenu('Forex');
  fireEvent.click(commandRow('Rename…'));
  typeName('  ');
  submitNameField();

  expect(log.renamed).toEqual([]);
  expect(screen.queryByRole('dialog')).not.toBeNull();
});
