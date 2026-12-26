// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import {
  SideDrawerProvider,
  useSideDrawerOpen,
  type SideDrawerId,
} from '../src/features/side-drawers/SideDrawerProvider';
import { SideDrawerStrip } from '../src/features/side-drawers/SideDrawerStrip';
import { LayersIcon, ObjectTreeIcon, TradePanelIcon } from '../src/features/side-drawers/sideDrawerIcons';
import { sideDrawerWidthKey } from '../src/features/side-drawers/sideDrawerWidth';
import {
  setPreferredSideDrawerWidth,
  storePreferredSideDrawerWidth,
  useAppliedSideDrawerWidth,
  useSideDrawerWidth,
} from '../src/features/side-drawers/sideDrawerWidthStore';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { candleOf } from './helpers/tradingData';

const STRIP_LABELS = ['Trade panel', 'Object tree'];

const LAYERS_PATH_DATA = ['M12 4 21 9l-9 5-9-5z', 'm3 14 9 5 9-5'];

const DRAWN_CANDLE = candleOf({ tickVolume: 12, spread: 1, realVolume: 0 });

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true });
}

function requiredElement<T extends Element>(element: T | null, name: string): T {
  if (element === null) {
    throw new Error(`missing ${name}`);
  }
  return element;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty('--side-drawer-width');
  localStorage.removeItem(sideDrawerWidthKey);
  setWindowWidth(1024);
  setPreferredSideDrawerWidth(340);
});

// sideDrawerWidthStore.ts

test('the preferred width starts at the default when storage is empty', () => {
  const { result: width } = renderHook(() => useSideDrawerWidth());
  expect(width.current).toBe(340);
});

test('a preferred width set for a drag is clamped to the window', () => {
  setPreferredSideDrawerWidth(420);
  setWindowWidth(1024);
  const { result: width } = renderHook(() => useSideDrawerWidth());
  expect(width.current).toBe(420);
});

test('the width follows a window resize and returns to the preference when the window grows', () => {
  setPreferredSideDrawerWidth(480);
  setWindowWidth(500);
  const { result: width } = renderHook(() => useSideDrawerWidth());
  expect(width.current).toBe(440);

  setWindowWidth(1200);
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  expect(width.current).toBe(480);
});

test('the resize listener is added for resize and removed with the same handler on unmount', () => {
  const addSpy = vi.spyOn(window, 'addEventListener');
  const { unmount } = renderHook(() => useSideDrawerWidth());
  const resizeAdd = addSpy.mock.calls.find((call) => call[0] === 'resize');
  expect(resizeAdd).toBeDefined();
  if (resizeAdd === undefined) {
    return;
  }

  const removeSpy = vi.spyOn(window, 'removeEventListener');
  unmount();
  expect(removeSpy).toHaveBeenCalledWith('resize', resizeAdd[1]);
});

test('storing the preference persists the preferred width', () => {
  setPreferredSideDrawerWidth(460);
  storePreferredSideDrawerWidth();
  expect(localStorage.getItem(sideDrawerWidthKey)).toBe('460');
});

test('the applied width is written to the stylesheet variable in pixels', () => {
  setPreferredSideDrawerWidth(340);
  setWindowWidth(1024);
  renderHook(() => useAppliedSideDrawerWidth());
  expect(document.documentElement.style.getPropertyValue('--side-drawer-width')).toBe('340px');
});

test('the applied width rewrites the stylesheet variable when the preference changes', () => {
  setPreferredSideDrawerWidth(340);
  setWindowWidth(1024);
  renderHook(() => useAppliedSideDrawerWidth());
  act(() => {
    setPreferredSideDrawerWidth(400);
  });
  expect(document.documentElement.style.getPropertyValue('--side-drawer-width')).toBe('400px');
});

// sideDrawerIcons.tsx

function renderIconSvg(icon: ReactElement): Element {
  const { container } = render(icon);
  return requiredElement(container.querySelector('svg'), 'icon svg');
}

function iconPathData(svg: Element): readonly (string | null)[] {
  return Array.from(svg.querySelectorAll('path')).map((path) => path.getAttribute('d'));
}

test('the trade panel icon draws its glyph in the strip icon class', () => {
  expect(renderIconSvg(<TradePanelIcon />).getAttribute('class')).toBe('side-drawer-icon');
});

test('the layers icon draws both rhombus paths under its own class', () => {
  const svg = renderIconSvg(<LayersIcon className="custom-layers" />);
  expect(svg.getAttribute('class')).toBe('custom-layers');
  expect(iconPathData(svg)).toEqual(LAYERS_PATH_DATA);
});

test('the object tree icon draws the layers glyph in the strip icon class', () => {
  expect(renderIconSvg(<ObjectTreeIcon />).getAttribute('class')).toBe('side-drawer-icon');
});

// SideDrawerStrip.tsx

interface StripRig {
  readonly container: HTMLElement;
  readonly session: BridgeSession;
  readonly nav: HTMLElement;
  readonly buttons: readonly HTMLElement[];
}

function DrawerProbe() {
  const tradePanelOpen = useSideDrawerOpen('tradePanel');
  const objectTreeOpen = useSideDrawerOpen('objectTree');
  return (
    <div>
      <span data-drawer-probe="tradePanel">{String(tradePanelOpen)}</span>
      <span data-drawer-probe="objectTree">{String(objectTreeOpen)}</span>
    </div>
  );
}

function renderStrip(): StripRig {
  const session = createIsolatedBridgeSession();
  const { container } = render(
    <BridgeSessionScope session={session}>
      <SideDrawerProvider>
        <SideDrawerStrip />
        <DrawerProbe />
      </SideDrawerProvider>
    </BridgeSessionScope>,
  );
  return {
    container,
    session,
    nav: requiredElement(container.querySelector('nav'), 'strip nav'),
    buttons: Array.from(container.querySelectorAll('button')),
  };
}

function buttonAt(rig: StripRig, index: number): HTMLElement {
  return requiredElement(rig.buttons[index] ?? null, `strip button ${index}`);
}

function drawerOpen(container: HTMLElement, drawer: SideDrawerId): string {
  const probe = requiredElement(container.querySelector(`[data-drawer-probe="${drawer}"]`), `${drawer} probe`);
  return probe.textContent ?? '';
}

test('the strip shows one tool rail button per drawer and waits while no chart is drawn', () => {
  const rig = renderStrip();

  expect(rig.nav.getAttribute('class')).toBe('side-drawer-strip side-drawer-strip-waiting');
  expect(rig.buttons.map((button) => button.getAttribute('aria-label'))).toEqual(STRIP_LABELS);
  expect(rig.buttons.map((button) => button.getAttribute('title'))).toEqual(STRIP_LABELS);
  for (const button of rig.buttons) {
    expect(button.getAttribute('class')).toBe('tool-rail-btn');
    expect(button.getAttribute('aria-pressed')).toBe('false');
  }
});

test('the strip drops the waiting class once a chart is drawn', () => {
  const rig = renderStrip();

  act(() => {
    rig.session.setLatestCandle(DRAWN_CANDLE);
  });

  expect(rig.nav.getAttribute('class')).toBe('side-drawer-strip');
});

test('clicking a strip button toggles its own drawer and presses only that button', () => {
  const rig = renderStrip();
  const tradeButton = buttonAt(rig, 0);
  const treeButton = buttonAt(rig, 1);

  fireEvent.click(tradeButton);
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('true');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('false');
  expect(tradeButton.getAttribute('class')).toBe('tool-rail-btn active');
  expect(tradeButton.getAttribute('aria-pressed')).toBe('true');
  expect(treeButton.getAttribute('class')).toBe('tool-rail-btn');

  fireEvent.click(treeButton);
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('false');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('true');
  expect(treeButton.getAttribute('class')).toBe('tool-rail-btn active');
  expect(treeButton.getAttribute('aria-pressed')).toBe('true');
  expect(tradeButton.getAttribute('class')).toBe('tool-rail-btn');
});

test('the strip publishes the applied drawer width on the document root', () => {
  setPreferredSideDrawerWidth(340);
  setWindowWidth(1024);
  renderStrip();

  expect(document.documentElement.style.getPropertyValue('--side-drawer-width')).toBe('340px');
});
