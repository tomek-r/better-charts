// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import { afterEach, expect, test } from 'vitest';
import { WatchlistRows } from '../src/features/watchlist/WatchlistRows';
import type { WatchlistEntry } from '../src/features/watchlist/watchlists';

/** The name of every list a case renders; the rows wear it as their list's name. */
const LIST_NAME = 'Forex';

/** The two symbols most cases list, in list order. */
const ROW_SYMBOLS: readonly string[] = ['EURUSD', 'GBPUSD'];

afterEach(cleanup);

/** A row a list holds: a symbol the user follows. */
function symbolRow(symbol: string): WatchlistEntry {
  return { kind: 'symbol', symbol };
}

/** A row a list holds: a section titling the rows under it. */
function sectionRow(title: string): WatchlistEntry {
  return { kind: 'section', title, isCollapsed: false };
}

/** What a case recorded: the symbols its rows opened on the chart and the symbols they removed. */
interface RowsLog {
  opened: string[];
  removed: string[];
}

/** The panel in miniature: the add button its header keeps, beside the rows of the one list it shows. */
interface RowsHostProps {
  readonly entries: readonly WatchlistEntry[];
  readonly activeSymbol: string | undefined;
  readonly connected: boolean;
  readonly log: RowsLog;
}

function RowsHost({ entries, activeSymbol, connected, log }: RowsHostProps) {
  const addButtonRef = useRef<HTMLButtonElement>(null);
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
      />
    </>
  );
}

/** The chart symbol and the connection a case renders its rows with; rows start connected to no symbol. */
interface RowsOptions {
  readonly activeSymbol?: string;
  readonly connected?: boolean;
}

/** Renders the rows of one list over the case's options and hands back the log the rows wrote to. */
function renderRows(entries: readonly WatchlistEntry[], options: RowsOptions = {}): RowsLog {
  const log: RowsLog = { opened: [], removed: [] };
  render(
    <RowsHost entries={entries} activeSymbol={options.activeSymbol} connected={options.connected ?? true} log={log} />,
  );
  return log;
}

/** The rows of the mounted list, in list order. */
function mountedRows(): HTMLElement[] {
  return within(screen.getByRole('list', { name: LIST_NAME })).getAllByRole('listitem');
}

test('the rows are one list named by the list, holding its rows in list order', () => {
  renderRows([symbolRow('EURUSD'), sectionRow('Majors'), symbolRow('GBPUSD')]);

  const rows = mountedRows();

  expect(rows).toHaveLength(3);
  expect(rows[0].textContent).toContain('EURUSD');
  expect(rows[1].textContent).toBe('Majors');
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
  { name: 'ArrowDown leaves the row alone', key: 'ArrowDown', removes: false },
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

for (const key of CHART_KEYS) {
  test(`${key} in a row removes the row and never reaches a window keydown listener`, () => {
    const log = renderRows(ROW_SYMBOLS.map(symbolRow));
    const chartHeard: string[] = [];
    const chartKeyListener = (event: KeyboardEvent): void => {
      chartHeard.push(event.key);
    };
    window.addEventListener('keydown', chartKeyListener);

    fireEvent.keyDown(screen.getByRole('button', { name: 'GBPUSD' }), { key });

    window.removeEventListener('keydown', chartKeyListener);

    expect(log.removed).toEqual(['GBPUSD']);
    expect(chartHeard).toEqual([]);
  });
}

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

test('a section entry shows its title as a heading row of the list', () => {
  renderRows([symbolRow('EURUSD'), sectionRow('Majors')]);

  const heading = screen.getByRole('heading', { level: 2, name: 'Majors' });
  const section = mountedRows()[1];

  expect(within(section).getByRole('heading', { level: 2, name: 'Majors' })).toBe(heading);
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
