// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, type ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PopupMenuPanel } from '../src/shared/ui/popup/PopupMenuPanel';
import { handleMenuKey } from '../src/shared/ui/popup/popupMenuKeys';

/** The two calls that close the menu; each case starts with both cleared. */
const onClose = vi.fn<() => void>();
const onDismiss = vi.fn<() => void>();

/** The simulated page has no layout, so placement's observer only needs to exist and hears of no size change. */
function createInertResizeObserver(): ResizeObserver {
  return { observe: () => undefined, unobserve: () => undefined, disconnect: () => undefined };
}

/** The open panel over its real trigger, with the key handler the app's menus hand it. */
function MenuPanelHost(): ReactElement {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={triggerRef} type="button">
        Open
      </button>
      <PopupMenuPanel
        triggerRef={triggerRef}
        className="order-menu"
        label="Order actions"
        onKeyDown={handleMenuKey}
        onClose={onClose}
        onDismiss={onDismiss}
      >
        <button type="button" role="menuitem" tabIndex={-1}>
          Buy market
        </button>
        <button type="button" role="menuitemradio" aria-checked="false" tabIndex={-1}>
          Limit order
        </button>
        <button type="button" role="menuitemradio" aria-checked="true" tabIndex={-1}>
          Stop order
        </button>
      </PopupMenuPanel>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', createInertResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onClose.mockClear();
  onDismiss.mockClear();
});

/** Renders the panel open and hands back the menu it drew. */
function renderMenu(): HTMLElement {
  render(<MenuPanelHost />);
  return screen.getByRole('menu', { name: 'Order actions' });
}

test('the panel draws the shared popup surface with its own class and its rows', () => {
  const menu = renderMenu();
  const radioLabels = screen.getAllByRole('menuitemradio').map((row) => row.textContent);

  expect(menu.className).toBe('popup-surface order-menu');
  expect(radioLabels).toEqual(['Limit order', 'Stop order']);
});

test('the panel hangs under its trigger as it opens', () => {
  const menu = renderMenu();

  expect(menu.dataset.placement).toBe('below');
  expect(menu.style.top).toBe('8px');
});

test('the panel takes the focus to its checked row as it opens', () => {
  renderMenu();

  expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: 'Stop order' }));
});

test('the panel walks its rows and closes on Escape through the key handler it is given', () => {
  const menu = renderMenu();

  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Buy market' }));

  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('the panel dismisses on a press outside it and listens no more once it goes away', () => {
  const menu = renderMenu();

  fireEvent.pointerDown(menu);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Open' }));
  expect(onDismiss).not.toHaveBeenCalled();

  fireEvent.pointerDown(document.body);
  expect(onDismiss).toHaveBeenCalledTimes(1);

  cleanup();
  fireEvent.pointerDown(document.body);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
