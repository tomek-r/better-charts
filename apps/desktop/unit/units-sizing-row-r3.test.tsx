// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, Dispatch, RefObject, SetStateAction } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { UnitsSizingRow } from '../src/features/order-ticket/sizing/UnitsSizingRow';
import type { RiskUnitsMode, UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';

/** The row's two sizing-mode menu triggers and the way a case takes the row off the page again. */
interface Triggers {
  /** The row label, which opens the menu from the left of the field. */
  readonly label: HTMLElement;
  /** The in-field mode indicator, the menu's second trigger. */
  readonly indicator: HTMLElement;
  unmount(): void;
}

/** The row in manual units mode, every callback a spy, so no press needs a ticket behind it. */
function rowProps(): ComponentProps<typeof UnitsSizingRow> {
  const unitsAutoMode: RefObject<RiskUnitsMode> = { current: 'equity' };
  return {
    instrument: undefined,
    unitsMode: 'units',
    orderVolume: '0.50',
    riskAmount: '100.00',
    setOrderVolume: vi.fn<Dispatch<SetStateAction<string>>>(),
    setVolumeManual: vi.fn<Dispatch<SetStateAction<boolean>>>(),
    setRiskAmount: vi.fn<(value: string) => void>(),
    applyUnitsMode: vi.fn<(mode: UnitsMode) => void>(),
    currency: 'USD',
    unitsAutoMode,
  };
}

function mountRow(): Triggers {
  const view = render(<UnitsSizingRow {...rowProps()} />);
  return {
    label: screen.getByRole('button', { name: 'Units' }),
    indicator: screen.getByRole('button', { name: 'Sizing mode' }),
    unmount: view.unmount,
  };
}

/** The menu item the open menu hands focus to: the mode the row is in, which is checked. */
function focusedItem(): HTMLElement {
  return screen.getByRole('menuitemradio', { name: /^Units/ });
}

/** Presses Escape, which shuts the open menu and leaves the row label reading closed. */
function escapeShutsMenu(label: HTMLElement): void {
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(label.getAttribute('aria-expanded')).toBe('false');
}

afterEach(cleanup);

test('the row label opens the menu on its checked item and Escape shuts it, focus back on the label', () => {
  const row = mountRow();

  fireEvent.click(row.label);

  expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Sizing mode');
  expect(row.label.getAttribute('aria-expanded')).toBe('true');
  expect(row.indicator.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(focusedItem());

  escapeShutsMenu(row.label);
  expect(row.indicator.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(row.label);
});

test('a second press on the row label shuts the menu it opened again', () => {
  const row = mountRow();

  fireEvent.click(row.label);
  expect(screen.getByRole('menu')).not.toBeNull();

  fireEvent.click(row.label);

  expect(screen.queryByRole('menu')).toBeNull();
  expect(row.label.getAttribute('aria-expanded')).toBe('false');
});

test('a key other than Escape leaves the menu the row label opened standing', () => {
  const row = mountRow();
  fireEvent.click(row.label);

  fireEvent.keyDown(document, { key: 'Enter' });

  expect(screen.getByRole('menu')).not.toBeNull();
  expect(row.label.getAttribute('aria-expanded')).toBe('true');
});

test('Escape shuts the menu the indicator opened and hands focus back to the indicator', () => {
  const row = mountRow();

  fireEvent.click(row.indicator);
  expect(screen.getByRole('menu')).not.toBeNull();

  escapeShutsMenu(row.label);
  expect(document.activeElement).toBe(row.indicator);
});

test('a press outside the open menu shuts it', () => {
  const row = mountRow();
  fireEvent.click(row.label);

  fireEvent.mouseDown(document.body);

  expect(screen.queryByRole('menu')).toBeNull();
  expect(row.indicator.getAttribute('aria-expanded')).toBe('false');
});

test('unmounting the row with the menu open takes the menu and its document listeners along', () => {
  const row = mountRow();
  fireEvent.click(row.label);

  row.unmount();

  expect(screen.queryByRole('menu')).toBeNull();
  expect(() => {
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.body);
  }).not.toThrow();
  expect(document.activeElement).toBe(document.body);
});
