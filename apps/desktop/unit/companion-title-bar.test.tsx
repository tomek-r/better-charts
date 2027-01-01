// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { CompanionTitleBar } from '../src/features/side-drawers/CompanionTitleBar';
import { SideDrawerProvider } from '../src/features/side-drawers/SideDrawerProvider';
import {
  DEFAULT_COMPANION_DOCK,
  currentCompanionDock,
  setCompanionDock,
} from '../src/features/side-drawers/companionDock';
import { InertResizeObserver } from './helpers/inertResizeObserver';

const originalSetPointerCapture = HTMLElement.prototype.setPointerCapture;

beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  // jsdom ships no ResizeObserver, and the panel widths this bar reads are measured through one.
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
});

afterAll(() => {
  vi.unstubAllGlobals();
  if (typeof originalSetPointerCapture === 'function') {
    HTMLElement.prototype.setPointerCapture = originalSetPointerCapture;
    return;
  }
  delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
});

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

function pointerEvent(
  type: string,
  { clientX = 0, button = 0, pointerId = 1 }: { clientX?: number; button?: number; pointerId?: number } = {},
): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

function renderTitleBar(): { readonly bar: HTMLElement; readonly unmount: () => void } {
  const { unmount } = render(
    <SideDrawerProvider>
      <CompanionTitleBar drawer="watchlist" />
    </SideDrawerProvider>,
  );
  const heading = screen.getByRole('heading', { name: 'Watchlist' });
  const bar = heading.parentElement;
  if (!(bar instanceof HTMLElement)) {
    throw new Error('companion title bar is missing');
  }
  return { bar, unmount };
}

const PRESS_X_PX = 800;
const DRAG_TARGET_X_PX = 300;

/** Presses the title bar and drags the pointer far enough left to show the drop line. */
function pressAndDragLeft(bar: HTMLElement): void {
  fireEvent(bar, pointerEvent('pointerdown', { clientX: PRESS_X_PX }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: DRAG_TARGET_X_PX }));
}

beforeEach(() => {
  localStorage.clear();
  setWindowWidth(1024);
  setCompanionDock(DEFAULT_COMPANION_DOCK);
});

afterEach(() => {
  cleanup();
  setWindowWidth(1024);
  setCompanionDock(DEFAULT_COMPANION_DOCK);
  localStorage.clear();
});

test('the position menu is portalled and ticks the dock the companion stands at', () => {
  setCompanionDock('tradeLeft');
  renderTitleBar();

  fireEvent.click(screen.getByRole('button', { name: 'Move Watchlist' }));

  const menu = screen.getByRole('menu', { name: 'Panel position' });
  expect(menu.parentElement).toBe(document.body);
  expect(
    within(menu)
      .getAllByRole('menuitemradio')
      .map((row) => row.textContent?.trim()),
  ).toStrictEqual(['Left of the chart', 'Left of the trade panel', 'Right of the trade panel']);
  const checked = within(menu).getByRole('menuitemradio', { name: 'Left of the trade panel' });
  expect(checked.getAttribute('aria-checked')).toBe('true');
  expect(checked.querySelector('.companion-position-check')).not.toBeNull();
  const unchecked = within(menu).getByRole('menuitemradio', { name: 'Left of the chart' });
  expect(unchecked.getAttribute('aria-checked')).toBe('false');
  expect(unchecked.querySelector('.companion-position-check')).toBeNull();
});

test('picking a dock moves the companion there and closes the menu', () => {
  setCompanionDock('tradeLeft');
  renderTitleBar();

  fireEvent.click(screen.getByRole('button', { name: 'Move Watchlist' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Right of the trade panel' }));

  expect(currentCompanionDock()).toBe('tradeRight');
  expect(screen.queryByRole('menu', { name: 'Panel position' })).toBeNull();
});

test('a drag past four pixels shows the drop line and docks where it releases', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();

  fireEvent(bar, pointerEvent('pointerdown', { clientX: 800 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: 795 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: 300 }));

  const line = document.querySelector('.companion-drop-line');
  expect(line?.getAttribute('aria-hidden')).toBe('true');
  expect((line as HTMLElement).style.left).toBe('56px');
  expect(bar.classList.contains('dragging')).toBe(true);

  fireEvent(bar, pointerEvent('pointerup', { clientX: 300 }));

  expect(currentCompanionDock()).toBe('chartLeft');
  expect(document.querySelector('.companion-drop-line')).toBeNull();
  expect(bar.classList.contains('dragging')).toBe(false);
});

test('a press that shakes less than four pixels docks nothing', () => {
  setWindowWidth(1440);
  setCompanionDock('chartLeft');
  const { bar } = renderTitleBar();

  fireEvent(bar, pointerEvent('pointerdown', { clientX: 800 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: 803 }));
  fireEvent(bar, pointerEvent('pointerup', { clientX: 803 }));

  expect(currentCompanionDock()).toBe('chartLeft');
  expect(document.querySelector('.companion-drop-line')).toBeNull();
});

test('Escape is prevented and leaves the companion where it was', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();

  pressAndDragLeft(bar);
  const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  act(() => {
    window.dispatchEvent(escape);
  });
  fireEvent(bar, pointerEvent('pointerup', { clientX: 300 }));

  expect(escape.defaultPrevented).toBe(true);
  expect(currentCompanionDock()).toBe('tradeLeft');
  expect(document.querySelector('.companion-drop-line')).toBeNull();
});

test('a press on the move button starts no drag', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();
  const button = screen.getByRole('button', { name: 'Move Watchlist' });

  fireEvent(button, pointerEvent('pointerdown', { clientX: 800 }));
  fireEvent(button, pointerEvent('pointermove', { clientX: 300 }));
  fireEvent(button, pointerEvent('pointerup', { clientX: 300 }));

  expect(currentCompanionDock()).toBe('tradeLeft');
  expect(bar.classList.contains('dragging')).toBe(false);
  expect(document.querySelector('.companion-drop-line')).toBeNull();
});

test('a second pointer pressing mid-drag is ignored and the first press still docks the panel', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();

  fireEvent(bar, pointerEvent('pointerdown', { clientX: 800, pointerId: 1 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: 300, pointerId: 1 }));
  fireEvent(bar, pointerEvent('pointerdown', { clientX: 1300, pointerId: 2 }));
  expect(bar.classList.contains('dragging')).toBe(true);

  fireEvent(bar, pointerEvent('pointerup', { clientX: 300, pointerId: 1 }));

  expect(currentCompanionDock()).toBe('chartLeft');
  expect(document.querySelector('.companion-drop-line')).toBeNull();
});

test('unmounting mid-drag leaves no listener behind', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar, unmount } = renderTitleBar();

  pressAndDragLeft(bar);
  unmount();

  const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  window.dispatchEvent(escape);
  bar.dispatchEvent(pointerEvent('pointerup', { clientX: 300 }));

  expect(escape.defaultPrevented).toBe(false);
  expect(currentCompanionDock()).toBe('tradeLeft');
});
