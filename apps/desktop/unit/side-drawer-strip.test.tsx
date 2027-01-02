// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import {
  SideDrawerProvider,
  useSideDrawerActions,
  useSideDrawerOpen,
  type SideDrawerId,
} from '../src/features/side-drawers/SideDrawerProvider';
import { SideDrawerStrip } from '../src/features/side-drawers/SideDrawerStrip';
import type { SideDrawerPlace } from '../src/features/side-drawers/sideDrawerCatalog';
import {
  LayersIcon,
  ObjectTreeIcon,
  TradePanelIcon,
  WatchlistIcon,
} from '../src/features/side-drawers/sideDrawerIcons';
import {
  loadSideDrawerWidth,
  saveSideDrawerWidth,
  sideDrawerWidthKey,
  SIDE_DRAWER_DEFAULT_WIDTH_PX,
  SIDE_DRAWER_MAX_WIDTH_PX,
  SIDE_DRAWER_MIN_WIDTH_PX,
} from '../src/features/side-drawers/sideDrawerWidth';
import {
  setPreferredSideDrawerWidth,
  storePreferredSideDrawerWidth,
  useAppliedSideDrawerWidth,
  useSideDrawerWidth,
} from '../src/features/side-drawers/sideDrawerWidthStore';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { candleOf } from './helpers/tradingData';

const STRIP_LABELS = ['Trade panel', 'Watchlist', 'Object tree'];

const PLACES: readonly SideDrawerPlace[] = ['trade', 'companion'];

/** The stylesheet variable each place publishes its applied width on. */
const PLACE_WIDTH_VARIABLES: Readonly<Record<SideDrawerPlace, string>> = {
  trade: '--side-drawer-width',
  companion: '--side-drawer-width-companion',
};

const WIDTH_VARIABLES = PLACES.map((place) => PLACE_WIDTH_VARIABLES[place]);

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

/** The width in pixels `place` publishes on the document element. */
function appliedWidthPx(place: SideDrawerPlace): string {
  return document.documentElement.style.getPropertyValue(PLACE_WIDTH_VARIABLES[place]);
}

/** Storage standing in for the browser's, so a test owns every width it stores. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const variable of WIDTH_VARIABLES) {
    document.documentElement.style.removeProperty(variable);
  }
  for (const place of PLACES) {
    setPreferredSideDrawerWidth(place, SIDE_DRAWER_DEFAULT_WIDTH_PX);
  }
  // Open drawers and stored widths are both kept in localStorage, so one test leaves none behind.
  localStorage.clear();
  setWindowWidth(1024);
});

// sideDrawerWidth.ts

test('the trade place keeps the storage key its width was already stored under', () => {
  expect(sideDrawerWidthKey('trade')).toBe('better-charts.side-drawer-width.v1');
});

test('each place reads back the width it stored, kept apart from the other place', () => {
  const storage = memoryStorage();
  saveSideDrawerWidth('trade', 400, storage);
  saveSideDrawerWidth('companion', 460, storage);

  expect(loadSideDrawerWidth('trade', storage)).toBe(400);
  expect(loadSideDrawerWidth('companion', storage)).toBe(460);
});

test('a stored width that is not a number falls back to the default width', () => {
  const storage = memoryStorage();
  storage.setItem(sideDrawerWidthKey('companion'), '"480"');

  expect(loadSideDrawerWidth('companion', storage)).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
});

test('a place with nothing stored starts at the default width', () => {
  expect(loadSideDrawerWidth('companion', memoryStorage())).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
});

// sideDrawerWidthStore.ts

interface PlaceWidths {
  readonly trade: number;
  readonly companion: number;
  readonly toggleDrawer: (drawer: SideDrawerId) => void;
}

/** Both places' applied widths beside the toggle that opens a drawer, so one case sees them together. */
function usePlaceWidths(): PlaceWidths {
  const { toggleDrawer } = useSideDrawerActions();
  return {
    trade: useSideDrawerWidth('trade'),
    companion: useSideDrawerWidth('companion'),
    toggleDrawer,
  };
}

function useAppliedWidths(): void {
  useAppliedSideDrawerWidth('trade');
  useAppliedSideDrawerWidth('companion');
}

/** Opens both places' drawers, so one case sees the two panels together. */
function openBothDrawers(toggleDrawer: (drawer: SideDrawerId) => void): void {
  act(() => {
    toggleDrawer('tradePanel');
  });
  act(() => {
    toggleDrawer('objectTree');
  });
}

/** The width each place prefers, before the store clamps it to the window it stands in. */
interface PreferredWidths {
  readonly trade: number;
  readonly companion: number;
}

/** Renders both places open in a `windowWidth` px window, at the widths `preferred` names. */
function renderBothPlacesOpen(windowWidth: number, preferred: PreferredWidths): { readonly current: PlaceWidths } {
  setPreferredSideDrawerWidth('trade', preferred.trade);
  setPreferredSideDrawerWidth('companion', preferred.companion);
  setWindowWidth(windowWidth);
  const { result } = renderHook(usePlaceWidths, { wrapper: SideDrawerProvider });
  openBothDrawers(result.current.toggleDrawer);
  return result;
}

/** Publishes both places' applied widths, each place preferring `preferredWidth` px. */
function renderAppliedWidths(windowWidth: number, preferredWidth: number): void {
  setPreferredSideDrawerWidth('trade', preferredWidth);
  setPreferredSideDrawerWidth('companion', preferredWidth);
  setWindowWidth(windowWidth);
  renderHook(useAppliedWidths, { wrapper: SideDrawerProvider });
}

test('each place starts at the default width when storage is empty', () => {
  const { result } = renderHook(usePlaceWidths, { wrapper: SideDrawerProvider });

  expect(result.current.trade).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
  expect(result.current.companion).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
});

test('a preferred width set for a drag is clamped to the window', () => {
  setPreferredSideDrawerWidth('companion', 420);
  setWindowWidth(1024);
  const { result } = renderHook(usePlaceWidths, { wrapper: SideDrawerProvider });

  expect(result.current.companion).toBe(420);
});

test('the width follows a window resize and returns to the preference when the window grows', () => {
  setPreferredSideDrawerWidth('trade', 480);
  setWindowWidth(500);
  const { result } = renderHook(usePlaceWidths, { wrapper: SideDrawerProvider });
  expect(result.current.trade).toBe(440);

  setWindowWidth(1200);
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  expect(result.current.trade).toBe(480);
});

test('the trade panel keeps its preference while the companion beside it takes the room left at 1400px', () => {
  const result = renderBothPlacesOpen(1400, { trade: 480, companion: 480 });

  expect(result.current.trade).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
  expect(result.current.companion).toBe(384);
  /* 1400px less the chart's 400px minimum and the layout's 136px of padding and gaps. */
  expect(result.current.trade + result.current.companion).toBe(864);
  storePreferredSideDrawerWidth('companion');
  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBe('480');
});

test('the two panels share the room the chart minimum leaves at 1280px', () => {
  const result = renderBothPlacesOpen(1280, { trade: 480, companion: 480 });

  expect(result.current.trade).toBe(404);
  expect(result.current.companion).toBe(SIDE_DRAWER_MIN_WIDTH_PX);
  /* 1280px less the chart's 400px minimum and the layout's 136px of padding and gaps. */
  expect(result.current.trade + result.current.companion).toBe(744);
});

test('widening the trade panel narrows the companion and returning it gives the width back', () => {
  const result = renderBothPlacesOpen(1400, { trade: 400, companion: 480 });
  expect(result.current.trade).toBe(400);
  expect(result.current.companion).toBe(464);

  act(() => {
    setPreferredSideDrawerWidth('trade', 480);
  });
  expect(result.current.trade).toBe(480);
  expect(result.current.companion).toBe(384);

  act(() => {
    setPreferredSideDrawerWidth('trade', 400);
  });
  expect(result.current.companion).toBe(464);
});

test('a panel clamped beside the other one returns to its preference once that place closes', () => {
  const result = renderBothPlacesOpen(1400, { trade: 480, companion: 480 });

  expect(result.current.companion).toBe(384);

  act(() => {
    result.current.toggleDrawer('tradePanel');
  });

  expect(result.current.companion).toBe(480);
  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBeNull();
});

test('both panels keep their preferences from 1216px and the companion gives way at 1215px', () => {
  const result = renderBothPlacesOpen(1215, { trade: 480, companion: 480 });

  expect(result.current.trade).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
  expect(result.current.companion).toBe(SIDE_DRAWER_MAX_WIDTH_PX);

  setWindowWidth(1216);
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });

  expect(result.current.trade).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
  expect(result.current.companion).toBe(SIDE_DRAWER_DEFAULT_WIDTH_PX);
});

test('under the two-panel threshold the companion takes only the room left of the trade panel', () => {
  const result = renderBothPlacesOpen(1000, { trade: 480, companion: 480 });

  expect(result.current.trade).toBe(472);
  expect(result.current.companion).toBe(460);
});

test('the resize listener is added for resize and removed with the same handler on unmount', () => {
  const addSpy = vi.spyOn(window, 'addEventListener');
  const { unmount } = renderHook(() => useSideDrawerWidth('trade'), { wrapper: SideDrawerProvider });
  const resizeAdd = addSpy.mock.calls.find((call) => call[0] === 'resize');
  expect(resizeAdd).toBeDefined();
  if (resizeAdd === undefined) {
    return;
  }

  const removeSpy = vi.spyOn(window, 'removeEventListener');
  unmount();
  expect(removeSpy).toHaveBeenCalledWith('resize', resizeAdd[1]);
});

test('storing a place preference persists only that place width', () => {
  setPreferredSideDrawerWidth('companion', 460);
  storePreferredSideDrawerWidth('companion');

  expect(localStorage.getItem(sideDrawerWidthKey('companion'))).toBe('460');
  expect(localStorage.getItem(sideDrawerWidthKey('trade'))).toBeNull();
});

test('the applied widths are written to each place stylesheet variable in pixels', () => {
  renderAppliedWidths(1024, 340);

  expect(appliedWidthPx('trade')).toBe('340px');
  expect(appliedWidthPx('companion')).toBe('340px');
});

test('the applied width rewrites one place variable when that preference changes', () => {
  renderAppliedWidths(1024, 340);

  act(() => {
    setPreferredSideDrawerWidth('companion', 400);
  });

  expect(appliedWidthPx('trade')).toBe('340px');
  expect(appliedWidthPx('companion')).toBe('400px');
});

test('both panels may overlay the chart at the overlay breakpoint of 900px', () => {
  const result = renderBothPlacesOpen(900, { trade: SIDE_DRAWER_MAX_WIDTH_PX, companion: SIDE_DRAWER_MAX_WIDTH_PX });

  expect(result.current.trade).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
  expect(result.current.companion).toBe(SIDE_DRAWER_MAX_WIDTH_PX);
});

test('at 901px the trade panel leaves the chart the minimum width it may not take', () => {
  const result = renderBothPlacesOpen(901, { trade: SIDE_DRAWER_MAX_WIDTH_PX, companion: SIDE_DRAWER_MAX_WIDTH_PX });

  /* 901px less the layout's 128px of padding and gaps and the chart's 400px minimum. */
  expect(result.current.trade).toBe(373);
  expect(result.current.companion).toBe(460);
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

test('the watchlist icon draws three rows of a dot and a line in the strip icon class', () => {
  const svg = renderIconSvg(<WatchlistIcon />);

  expect(svg.getAttribute('class')).toBe('side-drawer-icon');
  expect(svg.querySelectorAll('circle')).toHaveLength(3);
  expect(svg.querySelectorAll('line')).toHaveLength(3);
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
  const watchlistOpen = useSideDrawerOpen('watchlist');
  const objectTreeOpen = useSideDrawerOpen('objectTree');
  return (
    <div>
      <span data-drawer-probe="tradePanel">{String(tradePanelOpen)}</span>
      <span data-drawer-probe="watchlist">{String(watchlistOpen)}</span>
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

test('clicking a strip button toggles only the drawer of its own place', () => {
  const rig = renderStrip();
  const tradeButton = buttonAt(rig, 0);
  const treeButton = buttonAt(rig, 2);

  fireEvent.click(tradeButton);
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('true');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('false');
  expect(tradeButton.getAttribute('aria-pressed')).toBe('true');
  expect(treeButton.getAttribute('aria-pressed')).toBe('false');

  fireEvent.click(treeButton);
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('true');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('true');
  expect(tradeButton.getAttribute('class')).toBe('tool-rail-btn active');
  expect(treeButton.getAttribute('class')).toBe('tool-rail-btn active');

  fireEvent.click(tradeButton);
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('false');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('true');
  expect(tradeButton.getAttribute('class')).toBe('tool-rail-btn');
  expect(treeButton.getAttribute('aria-pressed')).toBe('true');
});

test('opening the watchlist closes the object tree and leaves the trade panel open', () => {
  const rig = renderStrip();
  const tradeButton = buttonAt(rig, 0);
  const watchlistButton = buttonAt(rig, 1);
  const treeButton = buttonAt(rig, 2);

  fireEvent.click(tradeButton);
  fireEvent.click(treeButton);
  expect(drawerOpen(rig.container, 'objectTree')).toBe('true');

  fireEvent.click(watchlistButton);

  expect(drawerOpen(rig.container, 'watchlist')).toBe('true');
  expect(drawerOpen(rig.container, 'objectTree')).toBe('false');
  expect(drawerOpen(rig.container, 'tradePanel')).toBe('true');
  expect(watchlistButton.getAttribute('aria-pressed')).toBe('true');
  expect(treeButton.getAttribute('aria-pressed')).toBe('false');
});

test('the strip publishes each place applied width on its own stylesheet variable', () => {
  setPreferredSideDrawerWidth('trade', 340);
  setPreferredSideDrawerWidth('companion', 340);
  setWindowWidth(1024);
  renderStrip();

  expect(appliedWidthPx('trade')).toBe('340px');
  expect(appliedWidthPx('companion')).toBe('340px');
});
