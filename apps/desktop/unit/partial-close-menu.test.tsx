// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { PartialCloseMenu } from '../src/features/partial-close/PartialCloseMenu';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

/** 0.36 lots in 0.01 steps: every preset fits, at 0.09, 0.18 and 0.27 lots. */
const SPLITTABLE_LIMITS: PartialCloseLimits = { volume: '0.36', min: '0.01', step: '0.01' };

/** 0.03 lots: 25 % rounds down to zero and below the minimum, so only the 0.01 and 0.02 lot presets remain. */
const THIN_LIMITS: PartialCloseLimits = { volume: '0.03', min: '0.01', step: '0.01' };

afterEach(cleanup);

/** The menuitem buttons of the one menu a test renders, in the order a keyboard walks them. */
function menuEntries(): HTMLElement[] {
  return screen.getAllByRole('menuitem');
}

/** The texts one entry shows: its label and lots spans, or its own text when it has no spans. */
function entryTexts(entry: HTMLElement): string[] {
  const spans = Array.from(entry.querySelectorAll('span'));
  const parts = spans.length > 0 ? spans : [entry];
  return parts.map((part) => part.textContent ?? '');
}

/** Sends one key press to the menu the way a browser does, and hands the event back for its verdict. */
function pressKey(menu: HTMLElement, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    menu.dispatchEvent(event);
  });
  return event;
}

/** Takes the menuitem role off every entry under `host`, leaving the menu nothing to focus or walk to. */
function stripMenuitemRoles(host: ParentNode): void {
  for (const entry of host.querySelectorAll('[role="menuitem"]')) {
    entry.removeAttribute('role');
  }
}

/** Renders the menu with typed handler mocks. */
function renderMenu(limits: PartialCloseLimits = SPLITTABLE_LIMITS) {
  const onClosePart = vi.fn<(volume: string) => void>();
  const onCustomVolume = vi.fn<() => void>();
  const menu = <PartialCloseMenu limits={limits} onClosePart={onClosePart} onCustomVolume={onCustomVolume} />;
  const view = render(menu);
  return {
    onClosePart,
    onCustomVolume,
    rerender: (next: PartialCloseLimits) =>
      view.rerender(<PartialCloseMenu limits={next} onClosePart={onClosePart} onCustomVolume={onCustomVolume} />),
  };
}

/** What one arrow-key press did: the entries it could walk, where focus ended and whether the default died. */
interface KeyPress {
  readonly entries: HTMLElement[];
  readonly active: Element | null;
  readonly prevented: boolean;
}

/** Renders the menu, focuses entry `from`, presses `key` and reports what the menu made of it. */
function pressOnEntry(from: number, key: string): KeyPress {
  renderMenu();
  const entries = menuEntries();
  entries[from].focus();
  const keyEvent = pressKey(screen.getByRole('menu'), key);
  return { entries, active: document.activeElement, prevented: keyEvent.defaultPrevented };
}

test('every valid preset renders its percentage and lots before the separator and the custom entry', () => {
  renderMenu();
  const menu = screen.getByRole('menu');

  expect(menuEntries().map(entryTexts)).toEqual([
    ['Close 25%', '0.09 units'],
    ['Close 50%', '0.18 units'],
    ['Close 75%', '0.27 units'],
    ['Custom volume…'],
  ]);
  expect(menu.className).toBe('ticket-menu partial-menu');
  expect(menu.getAttribute('aria-label')).toBe('Close part of position');
  expect(screen.getByRole('separator').className).toBe('partial-menu-separator');
  expect(menuEntries()[0].className).toBe('ticket-menu-item');
  expect(menuEntries()[2].querySelector('.partial-menu-lots')?.textContent).toBe('0.27 units');
});

test('a preset that rounds below the minimum lots is left out of the menu', () => {
  renderMenu(THIN_LIMITS);

  expect(menuEntries().map(entryTexts)).toEqual([
    ['Close 50%', '0.01 units'],
    ['Close 75%', '0.02 units'],
    ['Custom volume…'],
  ]);
});

test('mounting the menu puts focus on its first entry', () => {
  renderMenu();

  expect(document.activeElement).toBe(menuEntries()[0]);
});

test('a rerender leaves focus on the entry the user moved it to', () => {
  const { rerender } = renderMenu();
  const customEntry = menuEntries()[3];
  customEntry.focus();

  rerender({ ...SPLITTABLE_LIMITS });

  expect(document.activeElement).toBe(customEntry);
});

/** One wrapped arrow-key step over the four entries of the splittable menu. */
const ARROW_STEPS: readonly {
  readonly description: string;
  readonly from: number;
  readonly key: 'ArrowDown' | 'ArrowUp';
  readonly to: number;
}[] = [
  { description: 'down from the first preset to the second', from: 0, key: 'ArrowDown', to: 1 },
  { description: 'down from the last preset to the custom entry', from: 2, key: 'ArrowDown', to: 3 },
  { description: 'down from the custom entry round to the first preset', from: 3, key: 'ArrowDown', to: 0 },
  { description: 'up from the first preset round to the custom entry', from: 0, key: 'ArrowUp', to: 3 },
  { description: 'up from the custom entry to the last preset', from: 3, key: 'ArrowUp', to: 2 },
  { description: 'up from the second preset to the first', from: 1, key: 'ArrowUp', to: 0 },
];

for (const step of ARROW_STEPS) {
  test(`pressing ${step.key} moves focus ${step.description} and cancels the browser default`, () => {
    const press = pressOnEntry(step.from, step.key);

    expect(press.active).toBe(press.entries[step.to]);
    expect(press.prevented).toBe(true);
  });
}

/** Keys the menu leaves to the page: only the two arrow keys walk the entries. */
const PASSED_THROUGH_KEYS = ['Enter', 'a', 'ArrowLeft', ''] as const;

for (const key of PASSED_THROUGH_KEYS) {
  test(`the ${JSON.stringify(key)} key leaves focus and the browser default alone`, () => {
    const press = pressOnEntry(1, key);

    expect(press.active).toBe(press.entries[1]);
    expect(press.prevented).toBe(false);
  });
}

test('the arrow keys walk nothing when the menu has no entry left to move to', () => {
  renderMenu();
  const focused = document.activeElement;
  const menu = screen.getByRole('menu');
  stripMenuitemRoles(menu);

  const keyEvent = pressKey(menu, 'ArrowDown');

  expect(keyEvent.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(focused);
});

test('clicking a preset closes that part with its lots, and the custom entry asks for the form', () => {
  const { onClosePart, onCustomVolume } = renderMenu();

  for (const percent of [25, 50, 75]) {
    fireEvent.click(screen.getByText(`Close ${percent}%`));
  }
  fireEvent.click(screen.getByText('Custom volume…'));

  expect(onClosePart.mock.calls).toEqual([['0.09'], ['0.18'], ['0.27']]);
  expect(onCustomVolume).toHaveBeenCalledTimes(1);
});
