// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState, type RefObject } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { movedEntry, withSectionFolded, withSectionTitle } from '../src/features/watchlist/watchlistOrder';
import { WatchlistRows, type WatchlistSectionActions } from '../src/features/watchlist/WatchlistRows';
import type { WatchlistEntry } from '../src/features/watchlist/watchlists';
import type { DropEdge } from '../src/shared/ui/reorder/rowDropTarget';
import {
  ABOVE_MIDDLE,
  BELOW_MIDDLE,
  bandRows,
  dragOn,
  dragOverRow,
  dropOnRow,
  pointerAt,
  startDrag,
} from './helpers/rowBands';
import { nameField, stubDialogEnvironment, submitNameDialog, typeName } from './helpers/watchlistNameDialog';

/** The name of every list a case renders; the rows wear it as their list's name. */
const LIST_NAME = 'Forex';

/** The two symbols most cases list, in list order. */
const ROW_SYMBOLS: readonly string[] = ['EURUSD', 'GBPUSD'];

/** The section commands a list of no rows never calls. */
const NO_SECTION_ACTIONS: WatchlistSectionActions = {
  rename: () => undefined,
  remove: () => undefined,
  fold: () => undefined,
};

beforeEach(stubDialogEnvironment);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A row a list holds: a symbol the user follows. */
function symbolRow(symbol: string): WatchlistEntry {
  return { kind: 'symbol', symbol };
}

/** A row a list holds: a section titling the rows under it, unfolded unless a case folds it. */
function sectionRow(title: string, isCollapsed = false): WatchlistEntry {
  return { kind: 'section', title, isCollapsed };
}

/** One move the rows asked their host for. */
interface ReportedMove {
  readonly movedKey: string;
  readonly targetKey: string;
  readonly edge: DropEdge;
}

/** One section the rows asked their host to name anew. */
interface ReportedRename {
  readonly title: string;
  readonly nextTitle: string;
}

/** One section the rows asked their host to fold or unfold. */
interface ReportedFold {
  readonly title: string;
  readonly isCollapsed: boolean;
}

/** Every command the rows of a case asked their host for, in the order they asked them. */
interface RowsLog {
  opened: string[];
  removed: string[];
  removedSections: string[];
  renamed: ReportedRename[];
  folded: ReportedFold[];
  moved: ReportedMove[];
}

/** The log of a case that has asked its host for nothing yet. */
function emptyLog(): RowsLog {
  return { opened: [], removed: [], removedSections: [], renamed: [], folded: [], moved: [] };
}

/** The panel in miniature: the add button its header keeps, beside the rows of the one list it shows. */
interface RowsHostProps {
  readonly initialEntries: readonly WatchlistEntry[];
  readonly activeSymbol: string | undefined;
  readonly connected: boolean;
  readonly log: RowsLog;
  /** Whether the host applies what its rows ask for: a refused change renders the very same rows anew. */
  readonly refuseChanges?: boolean;
}

function RowsHost({ initialEntries, activeSymbol, connected, log, refuseChanges = false }: RowsHostProps) {
  const [entries, setEntries] = useState(initialEntries);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const apply = (next: readonly WatchlistEntry[]) => {
    setEntries([...(refuseChanges ? entries : next)]);
  };
  return (
    <>
      <button ref={addButtonRef} type="button">
        Add symbol
      </button>
      <WatchlistRows
        listName={LIST_NAME}
        entries={entries}
        activeSymbol={activeSymbol}
        connected={connected}
        addButtonRef={addButtonRef}
        onOpenSymbol={(symbol) => {
          log.opened.push(symbol);
        }}
        onRemoveSymbol={(symbol) => {
          log.removed.push(symbol);
        }}
        onAddSymbol={() => undefined}
        sectionActions={{
          rename: (title, nextTitle) => {
            log.renamed.push({ title, nextTitle });
            apply(withSectionTitle(entries, title, nextTitle));
          },
          remove: (title) => {
            log.removedSections.push(title);
          },
          fold: (title, isCollapsed) => {
            log.folded.push({ title, isCollapsed });
            apply(withSectionFolded(entries, title, isCollapsed));
          },
        }}
        onMoveEntry={(movedKey, targetKey, edge) => {
          log.moved.push({ movedKey, targetKey, edge });
          apply(movedEntry(entries, movedKey, targetKey, edge));
        }}
      />
    </>
  );
}

/** The chart symbol and the connection a case renders its rows with; rows start connected to no symbol. */
interface RowsOptions {
  readonly activeSymbol?: string;
  readonly connected?: boolean;
  readonly refuseChanges?: boolean;
}

/** Renders the rows of one list over the case's options and hands back the log the rows wrote to. */
function renderRows(entries: readonly WatchlistEntry[], options: RowsOptions = {}): RowsLog {
  const log = emptyLog();
  render(
    <RowsHost
      initialEntries={entries}
      activeSymbol={options.activeSymbol}
      connected={options.connected ?? true}
      log={log}
      refuseChanges={options.refuseChanges ?? false}
    />,
  );
  return log;
}

/** The rows of the mounted list, in list order. */
function mountedRows(): HTMLElement[] {
  return within(screen.getByRole('list', { name: LIST_NAME })).getAllByRole('listitem');
}

/** Presses the quiet button of the section `title` that opens its rename dialog. */
function openRenameDialog(title: string): void {
  fireEvent.click(screen.getByRole('button', { name: `Rename section ${title}` }));
}

/** Renames the section `title` to `nextTitle` through its rename dialog. */
function renameSection(title: string, nextTitle: string): void {
  openRenameDialog(title);
  typeName(nextTitle);
  submitNameDialog();
}

/** Presses an arrow key in the row button named `name`, which walks the focus from the row it stands in. */
function pressArrowIn(name: string, key: 'ArrowDown' | 'ArrowUp'): void {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.keyDown(button, { key });
}

/** Presses Alt and an arrow key in the row button named `name`, which moves that row along the list. */
function moveRowByKey(name: string, key: 'ArrowDown' | 'ArrowUp'): void {
  fireEvent.keyDown(screen.getByRole('button', { name }), { key, altKey: true });
}

test('the rows are one list named by the list, holding its rows in list order', () => {
  renderRows([symbolRow('EURUSD'), sectionRow('Majors'), symbolRow('GBPUSD')]);

  const rows = mountedRows();

  expect(rows).toHaveLength(3);
  expect(rows[0].textContent).toContain('EURUSD');
  expect(rows[1].textContent).toContain('Majors');
  expect(rows[2].textContent).toContain('GBPUSD');
});

test('a symbol row is a button of its symbol and wears the hidden badge of the symbol first letter', () => {
  renderRows([symbolRow('eurusd')]);

  const row = screen.getByRole('button', { name: 'eurusd' });

  // The badge stands in the row but out of its name, so the row is known by its symbol alone.
  expect(screen.getByText('E').getAttribute('aria-hidden')).toBe('true');
  expect(row.textContent).toBe('Eeurusd');
});

/** One symbol the chart shows and the row it marks as current, if any row of the list carries it. */
interface CurrentCase {
  readonly name: string;
  readonly chartSymbol: string | undefined;
  readonly currentSymbol: string | undefined;
}

const CURRENT_CASES: readonly CurrentCase[] = [
  {
    name: 'aria-current marks the row of the symbol the chart shows',
    chartSymbol: 'GBPUSD',
    currentSymbol: 'GBPUSD',
  },
  {
    name: 'aria-current marks no row of a list that lacks the symbol the chart shows',
    chartSymbol: 'USDJPY',
    currentSymbol: undefined,
  },
  {
    name: 'aria-current marks no row while the chart shows no symbol at all',
    chartSymbol: undefined,
    currentSymbol: undefined,
  },
];

for (const currentCase of CURRENT_CASES) {
  test(currentCase.name, () => {
    renderRows(ROW_SYMBOLS.map(symbolRow), { activeSymbol: currentCase.chartSymbol });

    for (const symbol of ROW_SYMBOLS) {
      const row = screen.getByRole('button', { name: symbol });
      expect(row.getAttribute('aria-current'), symbol).toBe(symbol === currentCase.currentSymbol ? 'true' : null);
    }
  });
}

/** One connection state and what a press on a symbol row does while the session is in it. */
interface ConnectionCase {
  readonly name: string;
  readonly connected: boolean;
  readonly disabled: boolean;
  readonly opened: readonly string[];
}

const CONNECTION_CASES: readonly ConnectionCase[] = [
  {
    name: 'a connected symbol row opens its symbol on the chart and is not marked disabled',
    connected: true,
    disabled: false,
    opened: ['EURUSD'],
  },
  {
    name: 'a disconnected symbol row says it is disabled and opens nothing',
    connected: false,
    disabled: true,
    opened: [],
  },
];

for (const connectionCase of CONNECTION_CASES) {
  test(connectionCase.name, () => {
    const log = renderRows([symbolRow('EURUSD')], { connected: connectionCase.connected });

    const row = screen.getByRole('button', { name: 'EURUSD' });
    expect(row.getAttribute('aria-disabled')).toBe(connectionCase.disabled ? 'true' : null);

    fireEvent.click(row);

    expect(log.opened).toEqual(connectionCase.opened);
  });
}

test('the remove button of a row names the symbol it removes and removes it', () => {
  const log = renderRows(ROW_SYMBOLS.map(symbolRow));

  fireEvent.click(screen.getByRole('button', { name: 'Remove GBPUSD' }));

  expect(log.removed).toEqual(['GBPUSD']);
});

/** One key pressed in a row, and whether the row removes itself for it. */
interface RowKeyCase {
  readonly name: string;
  readonly key: string;
  readonly removes: boolean;
}

const ROW_KEY_CASES: readonly RowKeyCase[] = [
  { name: 'Delete removes the row', key: 'Delete', removes: true },
  { name: 'Backspace removes the row', key: 'Backspace', removes: true },
  { name: 'Enter leaves the row alone', key: 'Enter', removes: false },
  { name: 'a letter leaves the row alone', key: 'a', removes: false },
  { name: 'a function key leaves the row alone', key: 'F5', removes: false },
];

for (const keyCase of ROW_KEY_CASES) {
  test(keyCase.name, () => {
    const log = renderRows(ROW_SYMBOLS.map(symbolRow));

    // fireEvent reports false once the row called preventDefault on the keydown the button bubbled to it.
    const pressed = fireEvent.keyDown(screen.getByRole('button', { name: 'GBPUSD' }), { key: keyCase.key });

    expect(pressed).toBe(!keyCase.removes);
    expect(log.removed).toEqual(keyCase.removes ? ['GBPUSD'] : []);
  });
}

/** The keys the chart removes its selected indicator for, which a row that takes them keeps from the chart. */
const CHART_KEYS: readonly string[] = ['Delete', 'Backspace'];

/** Listens on the window as the chart does, and hands back the keys it heard and the stop of that listening. */
function listenToWindowKeys(): { readonly heard: readonly string[]; readonly stop: () => void } {
  const heard: string[] = [];
  const listener = (event: KeyboardEvent): void => {
    heard.push(event.key);
  };
  window.addEventListener('keydown', listener);
  return {
    heard,
    stop: () => {
      window.removeEventListener('keydown', listener);
    },
  };
}

for (const key of CHART_KEYS) {
  test(`${key} in a row removes the row and never reaches a window keydown listener`, () => {
    const log = renderRows(ROW_SYMBOLS.map(symbolRow));
    const chartKeys = listenToWindowKeys();

    fireEvent.keyDown(screen.getByRole('button', { name: 'GBPUSD' }), { key });

    chartKeys.stop();

    expect(log.removed).toEqual(['GBPUSD']);
    expect(chartKeys.heard).toEqual([]);
  });
}

/** One arrow step a row takes, and whether Alt turns the walk along the rows into a move of the row. */
interface ArrowKeyCase {
  readonly name: string;
  readonly key: 'ArrowDown' | 'ArrowUp';
  readonly altKey: boolean;
}

/** The arrow steps no window listener hears, a plain arrow and an Alt+arrow that moves the row. */
const ARROW_KEY_CASES: readonly ArrowKeyCase[] = [
  { name: 'ArrowDown in a row', key: 'ArrowDown', altKey: false },
  { name: 'Alt+ArrowUp in a row', key: 'ArrowUp', altKey: true },
];

for (const arrowCase of ARROW_KEY_CASES) {
  test(`${arrowCase.name} is default-prevented and never reaches a window keydown listener`, () => {
    renderRows(ROW_SYMBOLS.map(symbolRow));
    const chartKeys = listenToWindowKeys();

    const pressed = fireEvent.keyDown(screen.getByRole('button', { name: 'EURUSD' }), {
      key: arrowCase.key,
      altKey: arrowCase.altKey,
    });

    chartKeys.stop();

    expect(pressed).toBe(false);
    expect(chartKeys.heard).toEqual([]);
  });
}

test('Backspace typed in the rename dialog removes no row and reaches the window unprevented', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD')]);
  const chartKeys = listenToWindowKeys();

  openRenameDialog('Majors');
  const pressed = fireEvent.keyDown(nameField(), { key: 'Backspace' });

  chartKeys.stop();

  expect(pressed).toBe(true);
  expect(chartKeys.heard).toEqual(['Backspace']);
  expect(log.removedSections).toEqual([]);
  expect(log.removed).toEqual([]);
  expect(mountedRows()).toHaveLength(2);
});

/** One removal and the button that takes the focus once the row is gone, named as assistive tech names it. */
interface RemovalCase {
  readonly name: string;
  readonly symbols: readonly string[];
  readonly removed: string;
  readonly focused: string;
}

const REMOVAL_CASES: readonly RemovalCase[] = [
  {
    name: 'a removed first row hands the focus to the row after it',
    symbols: ['EURUSD', 'GBPUSD', 'USDJPY'],
    removed: 'EURUSD',
    focused: 'GBPUSD',
  },
  {
    name: 'a removed middle row hands the focus to the row after it',
    symbols: ['EURUSD', 'GBPUSD', 'USDJPY'],
    removed: 'GBPUSD',
    focused: 'USDJPY',
  },
  {
    name: 'a removed last row hands the focus to the row before it',
    symbols: ['EURUSD', 'GBPUSD', 'USDJPY'],
    removed: 'USDJPY',
    focused: 'GBPUSD',
  },
  {
    name: 'a removed only row hands the focus to the add button',
    symbols: ['EURUSD'],
    removed: 'EURUSD',
    focused: 'Add symbol',
  },
];

for (const removalCase of REMOVAL_CASES) {
  test(removalCase.name, () => {
    renderRows(removalCase.symbols.map(symbolRow));

    fireEvent.click(screen.getByRole('button', { name: `Remove ${removalCase.removed}` }));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: removalCase.focused }));
  });
}

test('a section entry shows its title as a third level heading row of the list', () => {
  renderRows([symbolRow('EURUSD'), sectionRow('Majors')]);

  const heading = screen.getByRole('heading', { level: 3, name: 'Majors' });
  const section = mountedRows()[1];

  expect(within(section).getByRole('heading', { level: 3, name: 'Majors' })).toBe(heading);
});

test('the section button folds its section and a folded section hides the symbols it heads', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD'), symbolRow('GBPUSD')]);

  const button = screen.getByRole('button', { name: 'Majors' });
  expect(button.getAttribute('aria-expanded')).toBe('true');

  fireEvent.click(button);

  expect(screen.getByRole('button', { name: 'Majors' }).getAttribute('aria-expanded')).toBe('false');
  expect(log.folded).toEqual([{ title: 'Majors', isCollapsed: true }]);
  expect(mountedRows()).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'EURUSD' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'GBPUSD' })).toBeNull();
});

test('the rename dialog saves a section only under a title that changed', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD')]);

  openRenameDialog('Majors');
  submitNameDialog();

  expect(log.renamed).toEqual([]);

  renameSection('Majors', 'Minors');

  expect(log.renamed).toEqual([{ title: 'Majors', nextTitle: 'Minors' }]);
});

test('the remove button of a section reports the title it heads', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD')]);

  fireEvent.click(screen.getByRole('button', { name: 'Remove section Majors' }));

  expect(log.removedSections).toEqual(['Majors']);
  expect(log.removed).toEqual([]);
});

/** One alt-arrow move a case asks of a row, and the landing the rows report for it. */
interface MoveKeyCase {
  readonly name: string;
  readonly entries: readonly WatchlistEntry[];
  readonly pressedIn: string;
  readonly key: 'ArrowDown' | 'ArrowUp';
  readonly reported: readonly ReportedMove[];
}

/** Every move the keyboard asks of a symbol and of a section, both ends of the list included. */
const MOVE_KEY_CASES: readonly MoveKeyCase[] = [
  {
    name: 'Alt+ArrowDown on a symbol reports the symbol below it',
    entries: [symbolRow('EURUSD'), symbolRow('GBPUSD')],
    pressedIn: 'EURUSD',
    key: 'ArrowDown',
    reported: [{ movedKey: 'symbol:EURUSD', targetKey: 'symbol:GBPUSD', edge: 'after' }],
  },
  {
    name: 'Alt+ArrowUp on a symbol reports the symbol above it',
    entries: [symbolRow('EURUSD'), symbolRow('GBPUSD')],
    pressedIn: 'GBPUSD',
    key: 'ArrowUp',
    reported: [{ movedKey: 'symbol:GBPUSD', targetKey: 'symbol:EURUSD', edge: 'before' }],
  },
  {
    name: 'Alt+ArrowDown on a section reports the section below it',
    entries: [sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')],
    pressedIn: 'Majors',
    key: 'ArrowDown',
    reported: [{ movedKey: 'section:Majors', targetKey: 'section:Minors', edge: 'after' }],
  },
  {
    name: 'Alt+ArrowUp on a section reports the section above it',
    entries: [sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')],
    pressedIn: 'Minors',
    key: 'ArrowUp',
    reported: [{ movedKey: 'section:Minors', targetKey: 'section:Majors', edge: 'before' }],
  },
  {
    name: 'Alt+ArrowUp on the first row reports nothing',
    entries: [sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')],
    pressedIn: 'Majors',
    key: 'ArrowUp',
    reported: [],
  },
  {
    name: 'Alt+ArrowDown on the last row reports nothing',
    entries: [sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')],
    pressedIn: 'Minors',
    key: 'ArrowDown',
    reported: [],
  },
];

for (const moveCase of MOVE_KEY_CASES) {
  test(moveCase.name, () => {
    const log = renderRows(moveCase.entries);

    moveRowByKey(moveCase.pressedIn, moveCase.key);

    expect(log.moved).toEqual(moveCase.reported);
  });
}

test('plain arrows walk the focus over the visible rows and skip the symbols of a folded section', () => {
  renderRows([sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors', true), symbolRow('GBPUSD')]);

  pressArrowIn('Majors', 'ArrowDown');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'EURUSD' }));

  pressArrowIn('EURUSD', 'ArrowDown');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Minors' }));

  pressArrowIn('Minors', 'ArrowDown');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Minors' }));

  pressArrowIn('Minors', 'ArrowUp');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'EURUSD' }));

  pressArrowIn('EURUSD', 'ArrowUp');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Majors' }));
});

test('a keyboard move hands the focus back to the row it moved once the host renders the new rows', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')]);
  screen.getByRole('button', { name: 'EURUSD' }).focus();

  moveRowByKey('Majors', 'ArrowDown');

  expect(log.moved).toEqual([{ movedKey: 'section:Majors', targetKey: 'section:Minors', edge: 'after' }]);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Majors' }));
});

test('a rename hands the focus to the renamed section once its row mounts anew', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD')]);

  renameSection('Majors', 'Minors');

  expect(log.renamed).toEqual([{ title: 'Majors', nextTitle: 'Minors' }]);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Minors' }));
});

test('a refused change takes no focus and leaves none for the next render', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors')], {
    refuseChanges: true,
  });

  moveRowByKey('Majors', 'ArrowDown');
  const euroButton = screen.getByRole('button', { name: 'EURUSD' });
  euroButton.focus();
  fireEvent.click(screen.getByRole('button', { name: 'Minors' }));

  expect(log.moved).toEqual([{ movedKey: 'section:Majors', targetKey: 'section:Minors', edge: 'after' }]);
  expect(document.activeElement).toBe(euroButton);
});

test('a drag of a symbol reports the landing and the drop line stands on the edge of the hovered row', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD'), symbolRow('GBPUSD')]);
  const rows = mountedRows();
  bandRows(rows);

  dragOn(rows[1], 'dragstart', pointerAt(1, ABOVE_MIDDLE));
  dragOn(rows[2], 'dragover', pointerAt(2, BELOW_MIDDLE));

  expect(rows[1].getAttribute('data-dragging')).toBe('true');
  expect(rows[2].getAttribute('data-drop-edge')).toBe('after');

  dragOn(rows[2], 'drop', pointerAt(2, BELOW_MIDDLE));

  expect(log.moved).toEqual([{ movedKey: 'symbol:EURUSD', targetKey: 'symbol:GBPUSD', edge: 'after' }]);
});

test('a drag of a section reports the landing and the drop line stands at the edge of the section', () => {
  const log = renderRows([sectionRow('Majors'), symbolRow('EURUSD'), sectionRow('Minors'), symbolRow('GBPUSD')]);
  const rows = mountedRows();
  bandRows(rows);

  startDrag(rows, 0, ABOVE_MIDDLE);
  dragOverRow(rows, 2, ABOVE_MIDDLE);

  // A section takes every row it heads along, so its drop line stands below the last row of the hovered one.
  expect(rows[2].getAttribute('data-drop-edge')).toBeNull();
  expect(rows[3].getAttribute('data-drop-edge')).toBe('after');

  dropOnRow(rows, 2, ABOVE_MIDDLE);

  expect(log.moved).toEqual([{ movedKey: 'section:Majors', targetKey: 'symbol:GBPUSD', edge: 'after' }]);
});

/** Renders a list that holds no rows over one connection state and hands back the calls its add button made. */
function renderEmptyList(connected: boolean): string[] {
  const calls: string[] = [];
  const addButtonRef: RefObject<HTMLButtonElement | null> = { current: null };
  render(
    <WatchlistRows
      listName={LIST_NAME}
      entries={[]}
      activeSymbol={undefined}
      connected={connected}
      addButtonRef={addButtonRef}
      onOpenSymbol={(symbol) => calls.push(`open:${symbol}`)}
      onRemoveSymbol={(symbol) => calls.push(`remove:${symbol}`)}
      onAddSymbol={() => calls.push('add')}
      sectionActions={NO_SECTION_ACTIONS}
      onMoveEntry={() => undefined}
    />,
  );
  return calls;
}

test('a list that holds no rows says so and takes its first symbol from its own add button', () => {
  const calls = renderEmptyList(true);

  expect(screen.getByText('This list is empty.')).not.toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Add symbol' }));

  expect(calls).toEqual(['add']);
});

test('a list that holds no rows refuses its add button while the session is not connected', () => {
  const calls = renderEmptyList(false);

  const addButton = screen.getByRole('button', { name: 'Add symbol' });

  expect(addButton.hasAttribute('disabled')).toBe(true);
  expect(addButton.getAttribute('title')).toBe('Connect MetaTrader 5 to add symbols');

  fireEvent.click(addButton);

  expect(calls).toEqual([]);
});
