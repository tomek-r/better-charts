// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { hostCallbacksOf, MENU_NAME, partialCloseButtonOf } from './helpers/partialCloseButtonHost';

/** The preset rows the one-lot limits earn, with the volume each row hands the host and the amount it shows. */
const PRESET_ROWS = [
  { percent: 25, volume: '0.25', units: '0.25 units' },
  { percent: 50, volume: '0.5', units: '0.5 units' },
  { percent: 75, volume: '0.75', units: '0.75 units' },
] as const;

interface ButtonRig {
  readonly onClosePart: (volume: string) => void;
  readonly onCustomVolume: () => void;
  /** Re-renders the same host button with another disabled state, as a host row does. */
  setDisabled(disabled: boolean): void;
  unmount(): void;
}

/** Mounts the trigger as a portfolio row or chart chip does, with a spy behind each callback it takes. */
function renderButton(disabled = false): ButtonRig {
  const host = hostCallbacksOf();
  const view = render(partialCloseButtonOf(host, disabled, 'chip-button'));
  return {
    ...host,
    setDisabled: (isDisabled) => view.rerender(partialCloseButtonOf(host, isDisabled, 'chip-button')),
    unmount: () => view.unmount(),
  };
}

/** The trigger, as the user finds it. */
function trigger(): HTMLElement {
  return screen.getByRole('button', { name: MENU_NAME });
}

/** The menu's items, in the order the menu renders them. */
function menuItems(): HTMLElement[] {
  return screen.getAllByRole('menuitem');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('the trigger starts closed, keeps the host className and advertises a menu it has not opened', () => {
  renderButton();
  const button = trigger();

  expect(button.getAttribute('class')).toBe('chip-button');
  expect(button.getAttribute('type')).toBe('button');
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.getAttribute('aria-haspopup')).toBe('menu');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.querySelector('svg')?.getAttribute('class')).toBe('ticket-caret');
  expect(button.parentElement?.getAttribute('class')).toBe('partial-menu-anchor');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('menuitem')).toBeNull();
});

test('a disabled trigger is marked disabled and shows no menu', () => {
  renderButton(true);

  expect(trigger().hasAttribute('disabled')).toBe(true);
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu')).toBeNull();
});

test('clicking the trigger opens the menu and clicking it again closes it', () => {
  const rig = renderButton();

  fireEvent.click(trigger());
  expect(trigger().getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('menu').getAttribute('aria-label')).toBe(MENU_NAME);
  expect(screen.getByRole('menu').getAttribute('class')).toBe('ticket-menu partial-menu');
  expect(rig.onClosePart).not.toHaveBeenCalled();

  fireEvent.click(trigger());
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu')).toBeNull();
});

test('the open menu lists each preset with its amount in units, then the custom entry', () => {
  renderButton();
  fireEvent.click(trigger());

  const items = menuItems();
  expect(items).toHaveLength(PRESET_ROWS.length + 1);
  PRESET_ROWS.forEach((row, index) => {
    const item = items[index];
    expect(item.getAttribute('class')).toBe('ticket-menu-item');
    expect(item.querySelector('span')?.textContent).toBe(`Close ${row.percent}%`);
    expect(item.querySelector('.partial-menu-lots')?.textContent).toBe(row.units);
  });
  expect(items[PRESET_ROWS.length].getAttribute('class')).toBe('ticket-menu-item');
  expect(items[PRESET_ROWS.length].textContent).toBe('Custom volume…');
  expect(screen.getByRole('separator').getAttribute('class')).toBe('partial-menu-separator');
});

for (const [rowIndex, row] of PRESET_ROWS.entries()) {
  test(`choosing the ${row.percent}% preset hands ${row.volume} to the host and closes the menu`, () => {
    const rig = renderButton();
    fireEvent.click(trigger());

    fireEvent.click(menuItems()[rowIndex]);

    expect(rig.onClosePart).toHaveBeenCalledTimes(1);
    expect(rig.onClosePart).toHaveBeenCalledWith(row.volume);
    expect(rig.onCustomVolume).not.toHaveBeenCalled();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
  });
}

test('choosing Custom volume hands the host its callback and closes the menu', () => {
  const rig = renderButton();
  fireEvent.click(trigger());

  fireEvent.click(menuItems()[PRESET_ROWS.length]);

  expect(rig.onCustomVolume).toHaveBeenCalledTimes(1);
  expect(rig.onCustomVolume).toHaveBeenCalledWith();
  expect(rig.onClosePart).not.toHaveBeenCalled();
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu')).toBeNull();
});

test('Escape closes the open menu, another key does not, and a closed menu stays closed', () => {
  renderButton();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();

  fireEvent.click(trigger());
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(screen.queryByRole('menu')).not.toBeNull();

  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu')).toBeNull();
});

test('a pointer press outside the anchor closes the open menu and one inside keeps it open', () => {
  renderButton();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();

  fireEvent.click(trigger());
  fireEvent.pointerDown(screen.getByRole('menu'));
  expect(screen.queryByRole('menu')).not.toBeNull();

  fireEvent.pointerDown(document.body);
  expect(trigger().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('menu')).toBeNull();
});

test('a trigger disabled while its menu is open hides the menu and shows it again once enabled', () => {
  const rig = renderButton();
  fireEvent.click(trigger());
  expect(screen.queryByRole('menu')).not.toBeNull();

  rig.setDisabled(true);
  expect(trigger().getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('menu')).toBeNull();

  rig.setDisabled(false);
  expect(screen.queryByRole('menu')).not.toBeNull();
});

test('unmounting removes every Escape and outside-pointer listener the button added', () => {
  const added = vi.spyOn(document, 'addEventListener');
  const removed = vi.spyOn(document, 'removeEventListener');
  const rig = renderButton();
  fireEvent.click(trigger());

  const dismissals = added.mock.calls.filter(([type]) => type === 'keydown' || type === 'pointerdown');
  // A closed menu adds one inert pointer handler; opening swaps it for a pointer press and an Escape pair.
  expect(dismissals).toHaveLength(3);
  rig.unmount();
  for (const [type, listener] of dismissals) {
    expect(removed.mock.calls).toContainEqual([type, listener]);
  }
});
