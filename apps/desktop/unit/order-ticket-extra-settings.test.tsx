// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketExtraSettings } from '../src/features/order-ticket/exits/OrderTicketExtraSettings';
import { createTicketTree } from './helpers/ticketTree';

/** The choices the time-in-force list offers, in order: the label the user reads and the value the ticket keeps. */
const TIME_IN_FORCE_CHOICES: readonly (readonly [label: string, value: string])[] = [
  ['GTC', 'gtc'],
  ['Day', 'day'],
  ['IOC', 'ioc'],
  ['FOK', 'fok'],
];

/** jsdom has neither a layout observer nor scrolling: the opened list only needs both to exist and do nothing. */
class NoopResizeObserver {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  Element.prototype.scrollIntoView = (): void => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The collapse header that opens and closes the extra settings. */
function extraSettingsToggle(): HTMLElement {
  return screen.getByRole('button', { name: /^Extra settings/ });
}

/** The glyph in the header, which says whether the section is open. */
function toggleGlyph(): string {
  return extraSettingsToggle().querySelector('span')?.textContent ?? '';
}

/** The time-in-force select's button, which shows the choice the ticket holds. */
function timeInForceButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Time in force' });
}

/** Opens the extra settings section, which reveals the time-in-force row. */
function openExtraSettings(): void {
  fireEvent.click(extraSettingsToggle());
}

/** The header reads collapsed, its glyph shows the closed arrow and the time-in-force row is gone. */
function expectExtraSettingsCollapsed(): void {
  expect(extraSettingsToggle().getAttribute('aria-expanded')).toBe('false');
  expect(toggleGlyph()).toBe('▸');
  expect(screen.queryByText('Time in force')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Time in force' })).toBeNull();
}

/** Opens the time-in-force list and returns the choices it shows, in the order it shows them. */
function openTimeInForceList(): HTMLElement[] {
  fireEvent.click(timeInForceButton());
  return screen.getAllByRole('option');
}

/** The label each choice of the open list shows: its first span, the one before the check mark. */
function optionLabels(options: readonly HTMLElement[]): string[] {
  return options.map((option) => option.firstElementChild?.textContent ?? '');
}

/** The choice of the open list that reads `label`. */
function optionLabelled(options: readonly HTMLElement[], label: string): HTMLElement {
  const found = options.find((option) => option.firstElementChild?.textContent === label);
  if (found === undefined) {
    throw new Error(`no option is labelled ${label}`);
  }
  return found;
}

interface ExtraSettingsRig {
  /** The stores of the mounted ticket. */
  readonly stores: OrderTicketStores;
}

/** Mounts the extra settings inside the ticket providers the app mounts them in. */
function renderExtraSettings(): ExtraSettingsRig {
  const tree = createTicketTree();
  render(<OrderTicketExtraSettings />, { wrapper: tree.Providers });
  return { stores: tree.stores };
}

test('the extra settings start collapsed and show no time-in-force row', () => {
  renderExtraSettings();

  expectExtraSettingsCollapsed();
});

test('clicking the header opens the time-in-force row and clicking it again closes the row', () => {
  renderExtraSettings();

  openExtraSettings();
  expect(extraSettingsToggle().getAttribute('aria-expanded')).toBe('true');
  expect(toggleGlyph()).toBe('▾');
  expect(screen.getByText('Time in force').textContent).toBe('Time in force');
  expect(timeInForceButton().textContent).toBe('GTC');

  fireEvent.click(extraSettingsToggle());
  expectExtraSettingsCollapsed();
});

test('the open list offers the four time-in-force choices and marks the one the ticket holds', () => {
  renderExtraSettings();

  openExtraSettings();
  const options = openTimeInForceList();

  const selected = options.map((option) => option.getAttribute('aria-selected'));
  expect(optionLabels(options)).toEqual(['GTC', 'Day', 'IOC', 'FOK']);
  expect(selected).toEqual(['true', 'false', 'false', 'false']);
});

for (const [label, value] of TIME_IN_FORCE_CHOICES) {
  test(`choosing ${label} in the time-in-force list stores ${value} on the ticket`, () => {
    const { stores } = renderExtraSettings();

    openExtraSettings();
    fireEvent.click(optionLabelled(openTimeInForceList(), label));

    expect(stores.draft.getState().timeInForce).toBe(value);
    expect(timeInForceButton().textContent).toBe(label);
  });
}
