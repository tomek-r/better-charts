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
import { SIDE_DRAWER_DEFAULT_WIDTH_PX } from '../src/features/side-drawers/sideDrawerWidth';
import { setPreferredSideDrawerWidth } from '../src/features/side-drawers/sideDrawerWidthStore';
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

/** The key the provider keeps the open drawers under, so a case starts with the trade panel open. */
const STORED_OPEN_DRAWERS_KEY = 'better-charts.side-drawer-open.v1';

/** How far the press sits from the point the drag reaches, well past the drag's start distance. */
const DRAG_LEAD_PX = 80;

/** Presses the title bar and drags the pointer far enough left to show the drop line. */
function pressAndDragLeft(bar: HTMLElement): void {
  fireEvent(bar, pointerEvent('pointerdown', { clientX: PRESS_X_PX }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: DRAG_TARGET_X_PX }));
}

/** The drop line the drag in progress shows, which the panel portals onto the body. */
function dropLine(): HTMLElement {
  const line = document.querySelector('.companion-drop-line');
  if (!(line instanceof HTMLElement)) {
    throw new Error('the drag shows no drop line');
  }
  return line;
}

/** Drags the pointer to `pointerX`, releases there and reports where the drop line stood. */
function dragAndReleaseTo(bar: HTMLElement, pointerX: number): HTMLElement {
  fireEvent(bar, pointerEvent('pointerdown', { clientX: pointerX - DRAG_LEAD_PX }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: pointerX }));
  const line = dropLine();
  fireEvent(bar, pointerEvent('pointerup', { clientX: pointerX }));
  return line;
}

/** Renders the title bar at `tradeRight` beside an open trade panel, in a `windowWidth` px window. */
function renderTradeRightBar(windowWidth: number, tradeWidth: number, companionWidth: number): HTMLElement {
  setWindowWidth(windowWidth);
  setPreferredSideDrawerWidth('trade', tradeWidth);
  setPreferredSideDrawerWidth('companion', companionWidth);
  setCompanionDock('tradeRight');
  localStorage.setItem(STORED_OPEN_DRAWERS_KEY, JSON.stringify({ trade: 'tradePanel' }));
  return renderTitleBar().bar;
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
  setPreferredSideDrawerWidth('trade', SIDE_DRAWER_DEFAULT_WIDTH_PX);
  setPreferredSideDrawerWidth('companion', SIDE_DRAWER_DEFAULT_WIDTH_PX);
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

test('the drop line stands at the trade panel edges the panel widths really give', () => {
  const bar = renderTradeRightBar(1440, 480, 400);

  /* 1440px less the 60px right inset, the 8px gap and the 400px companion: a 972px right edge. */
  /* The line stands mid-gap, 4px outside that edge, and a right-half release keeps tradeRight. */
  expect(dragAndReleaseTo(bar, 1200).style.left).toBe('976px');
  expect(currentCompanionDock()).toBe('tradeRight');
  /* That right edge less the 480px trade panel: a 492px left edge, and the line 4px outside it. */
  expect(dragAndReleaseTo(bar, 725).style.left).toBe('488px');
});

test('the drop line follows a panel width changed after the first render', () => {
  const bar = renderTradeRightBar(1440, 480, 400);
  /* A right-half release docks tradeRight, so the second drag measures from that same dock. */
  expect(dragAndReleaseTo(bar, 1200).style.left).toBe('976px');

  act(() => {
    setPreferredSideDrawerWidth('companion', 360);
  });

  /* The companion shrank by 40px, so the gap the line marks stands 40px further right. */
  expect(dragAndReleaseTo(bar, 1200).style.left).toBe('1016px');
});

test('a key other than Escape leaves the drag running to its release', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();
  pressAndDragLeft(bar);
  const otherKey = new KeyboardEvent('keydown', { key: 'a', cancelable: true });
  act(() => {
    window.dispatchEvent(otherKey);
  });
  fireEvent(bar, pointerEvent('pointerup', { clientX: DRAG_TARGET_X_PX }));

  expect(otherKey.defaultPrevented).toBe(false);
  expect(currentCompanionDock()).toBe('chartLeft');
  expect(document.querySelector('.companion-drop-line')).toBeNull();
});

test('a press with the right button starts no drag', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();

  fireEvent(bar, pointerEvent('pointerdown', { clientX: PRESS_X_PX, button: 2 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: DRAG_TARGET_X_PX }));
  fireEvent(bar, pointerEvent('pointerup', { clientX: DRAG_TARGET_X_PX }));

  expect(bar.classList.contains('dragging')).toBe(false);
  expect(document.querySelector('.companion-drop-line')).toBeNull();
  expect(currentCompanionDock()).toBe('tradeLeft');
});

test('a drag of exactly four pixels is a drag', () => {
  setWindowWidth(1440);
  setCompanionDock('tradeLeft');
  const { bar } = renderTitleBar();

  fireEvent(bar, pointerEvent('pointerdown', { clientX: 100 }));
  fireEvent(bar, pointerEvent('pointermove', { clientX: 96 }));

  expect(bar.classList.contains('dragging')).toBe(true);
  expect(dropLine().style.left).toBe('56px');

  fireEvent(bar, pointerEvent('pointerup', { clientX: 96 }));

  expect(currentCompanionDock()).toBe('chartLeft');
});
