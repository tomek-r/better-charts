// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useWatchlistColumns } from '../src/features/watchlist/useWatchlistColumns';
import { WATCHLIST_PRICE_COLUMNS } from '../src/features/watchlist/watchlistSort';

/** The device's entry the visible price columns are kept in. */
const COLUMNS_KEY = 'better-charts.watchlist-columns';

/** Every price column visible, in table order, which is what a device that hides none shows. */
const ALL_COLUMNS = 'last,change,changePercent';

afterEach(() => {
  cleanup();
  localStorage.removeItem(COLUMNS_KEY);
});

/** The hook on a page of its own: the columns it gives, beside one button that toggles each of them. */
function ColumnsProbe() {
  const { columns, toggleColumn } = useWatchlistColumns();
  return (
    <>
      <output>{columns.join(',')}</output>
      {WATCHLIST_PRICE_COLUMNS.map((column) => (
        <button key={column} type="button" onClick={() => toggleColumn(column)}>
          {column}
        </button>
      ))}
    </>
  );
}

/** The columns the page shows, in the order the hook gives them. */
function shownColumns(): string {
  return screen.getByRole('status').textContent ?? '';
}

/** Presses the probe's button that toggles one column. */
function pressToggle(column: string): void {
  fireEvent.click(screen.getByRole('button', { name: column }));
}

/** Renders a fresh hook and presses the toggles of a case, in the order it names them. */
function toggleColumns(...columns: string[]): void {
  render(<ColumnsProbe />);
  for (const column of columns) {
    pressToggle(column);
  }
}

test('every price column shows until the user hides one', () => {
  render(<ColumnsProbe />);

  expect(shownColumns()).toBe(ALL_COLUMNS);
});

test('a hidden column leaves the table and comes back in its own place', () => {
  toggleColumns('change');

  expect(shownColumns()).toBe('last,changePercent');

  pressToggle('change');

  expect(shownColumns()).toBe(ALL_COLUMNS);
});

test('a hidden column is written to the device and remembered by the next visit', () => {
  toggleColumns('last');

  expect(localStorage.getItem(COLUMNS_KEY)).toBe('["change","changePercent"]');

  cleanup();
  render(<ColumnsProbe />);

  expect(shownColumns()).toBe('change,changePercent');
});

test('hiding every column is allowed and remembered', () => {
  toggleColumns('last', 'change', 'changePercent');

  expect(localStorage.getItem(COLUMNS_KEY)).toBe('[]');

  cleanup();
  render(<ColumnsProbe />);

  expect(shownColumns()).toBe('');
});

test('stored names the watchlist does not know are ignored', () => {
  localStorage.setItem(COLUMNS_KEY, JSON.stringify(['volume', 'change', 'last']));

  render(<ColumnsProbe />);

  expect(shownColumns()).toBe('last,change');
});

test('stored columns show in table order however they were stored', () => {
  localStorage.setItem(COLUMNS_KEY, JSON.stringify(['changePercent', 'last']));

  render(<ColumnsProbe />);

  expect(shownColumns()).toBe('last,changePercent');
});

test('a stored entry the device cannot read shows every column', () => {
  localStorage.setItem(COLUMNS_KEY, '{not json');

  render(<ColumnsProbe />);

  expect(shownColumns()).toBe(ALL_COLUMNS);
});
