import { expect, type Locator, type Page } from '@playwright/test';
import { setupGuideDialog } from './setupGuide';

/** The bridge version refusal, worded as the Rust handshake words it. */
export const OUTDATED_BRIDGE_MESSAGE =
  'App requires MT5 bridge version 1.012, but installed bridge version is 1.006. Update and reattach BetterChartsBridge in MT5.';

/** The history reader version refusal, worded as the Rust handshake words it. */
export const OUTDATED_HISTORY_READER_MESSAGE =
  'App requires MT5 history reader version 1.008, but installed history reader version is 1.007. Update and reattach the history reader in MT5.';

/** The refusal the bridge reports while the EA is not the version this app requires. */
export const OUTDATED_BRIDGE_STATUS = {
  state: 'protocol_error' as const,
  message: OUTDATED_BRIDGE_MESSAGE,
  componentOutdated: true,
};

/** The refusal a live session reports while its history reader is not the version this app requires. */
export const OUTDATED_HISTORY_READER_STATUS = {
  state: 'connected' as const,
  componentOutdated: true,
  historyReaderConnected: false,
  message: OUTDATED_HISTORY_READER_MESSAGE,
};

/** The full-window screen that waits for the update on a device past its setup. */
export const UPDATE_SCREEN_NAME = 'MetaTrader 5 needs an update';

/** The app chrome the update screen must leave nowhere on screen while it holds the window. */
const HIDDEN_CHROME_SELECTORS = [
  'header.topbar',
  '.tool-rail',
  'main.dashboard',
  'main.dashboard canvas',
  '[role="tab"]',
];

/** The guide backdrop, the one layer the update screen may stand behind. */
const GUIDE_BACKDROP_SELECTOR = '.setup-guide-backdrop';

/** The top strip of the window carries the title bar and its window buttons, above the update screen. */
const TITLE_BAR_BAND_PX = 64;

/** The fractions of the window the update screen is probed at, window edges included. */
const PROBE_FRACTIONS = [0.02, 0.25, 0.5, 0.75, 0.98];

/** Sub-pixel rounding leaves a full-window box a hair off the window's own size. */
const WINDOW_EDGE_TOLERANCE_PX = 1;

/** A rectangle in window pixels. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The width and height of the window the page is drawn in, in pixels. */
interface Size {
  width: number;
  height: number;
}

/** A point of the window the update screen is probed at, in pixels. */
interface ProbePoint {
  x: number;
  y: number;
}

/** What the in-page probe needs to find anything of the app still answering a hit test. */
interface ScreenProbe {
  chromeSelectors: string[];
  guideBackdropSelector: string;
  points: ProbePoint[];
}

/** The reason the locked guide gives, at the top of its body. */
function updateReason(guide: Locator): Locator {
  return guide.locator('.setup-guide-update-reason');
}

/** The full-window screen that waits for the update on a device whose MetaTrader 5 is too old. */
export function updateScreen(page: Page): Locator {
  return page.getByRole('region', { name: UPDATE_SCREEN_NAME });
}

/** Asserts the guide says why MetaTrader 5 has to be updated and offers no way out of it. */
export async function expectGuideLocked(guide: Locator, reason: string): Promise<void> {
  await expect(guide).toBeVisible();
  await expect(updateReason(guide)).toHaveText(reason);
  await expect(guide.getByRole('button', { name: 'Close setup guide' })).toHaveCount(0);
}

/**
 * Asserts the update screen fills the window with a solid background, and that nothing of the app
 * but the setup guide locking it stands anywhere on the window.
 */
export async function expectOnlyUpdateScreenBehindGuide(page: Page): Promise<void> {
  const screen = updateScreen(page);
  await expect(screen).toBeVisible();
  await expectCoversWindow(page, screen);
  await expectSolidScreen(screen);
  await expectNothingElseOnScreen(page, screen);
}

/** Asserts the update screen spans the whole window, edges included. */
async function expectCoversWindow(page: Page, screen: Locator): Promise<void> {
  const box = await screen.boundingBox();
  const view = await windowSize(page);
  expect(spansWindow(box, view), 'the update screen fills the whole window').toBe(true);
}

/** Asserts the update screen paints over the whole window: an opaque background at full opacity. */
async function expectSolidScreen(screen: Locator): Promise<void> {
  const style = await screen.evaluate((element) => {
    const computed = window.getComputedStyle(element);
    return { background: computed.backgroundColor, opacity: computed.opacity };
  });
  expect(isOpaqueColor(style.background), `background ${style.background} must be opaque`).toBe(true);
  expect(style.opacity, 'the update screen must be fully opaque').toBe('1');
}

/** Asserts a hit test anywhere on the window finds only the update screen, its ancestors and the guide. */
async function expectNothingElseOnScreen(page: Page, screen: Locator): Promise<void> {
  await expect
    .poll(() => screenLeaks(page, screen), {
      message: 'only the update screen and the guide locking it may stand on screen',
    })
    .toEqual([]);
}

/** Every trace of the app the probe still finds on screen: visible chrome and strangers under the pointer. */
async function screenLeaks(page: Page, screen: Locator): Promise<string[]> {
  const probe: ScreenProbe = {
    chromeSelectors: HIDDEN_CHROME_SELECTORS,
    guideBackdropSelector: GUIDE_BACKDROP_SELECTOR,
    points: await probePoints(page, await guidePanelBox(page)),
  };
  return screen.evaluate((screenElement, options) => {
    const isVisible = (element: Element): boolean => {
      const box = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const backdrops = Array.from(document.querySelectorAll(options.guideBackdropSelector));
    const standsWithScreen = (element: Element): boolean =>
      screenElement.contains(element) ||
      element.contains(screenElement) ||
      backdrops.some((backdrop) => backdrop.contains(element) || element.contains(backdrop));
    const describe = (element: Element): string => {
      const name = element.tagName.toLowerCase();
      const className = element.getAttribute('class');
      return className === null ? name : `${name}.${className}`;
    };
    const leaks = new Set<string>();
    for (const selector of options.chromeSelectors) {
      if (Array.from(document.querySelectorAll(selector)).some(isVisible)) {
        leaks.add(`${selector} still shows on screen`);
      }
    }
    for (const point of options.points) {
      const stack = document.elementsFromPoint(point.x, point.y);
      const stranger = stack.find((element) => !standsWithScreen(element));
      if (stranger !== undefined) {
        leaks.add(`${describe(stranger)} still answers a hit test`);
      }
    }
    return Array.from(leaks);
  }, probe);
}

/** The points across the window probed for leaks: below the title bar and off the guide panel. */
async function probePoints(page: Page, guidePanel: Box | null): Promise<ProbePoint[]> {
  const view = await windowSize(page);
  const bodyHeight = view.height - TITLE_BAR_BAND_PX;
  const points: ProbePoint[] = [];
  for (const yFraction of PROBE_FRACTIONS) {
    for (const xFraction of PROBE_FRACTIONS) {
      const point = {
        x: Math.round(view.width * xFraction),
        y: Math.round(TITLE_BAR_BAND_PX + bodyHeight * yFraction),
      };
      if (!insideBox(guidePanel, point)) {
        points.push(point);
      }
    }
  }
  return points;
}

/** Whether a probe point lands on the guide panel, where the guide may show over the update screen. */
function insideBox(box: Box | null, point: ProbePoint): boolean {
  if (box === null) {
    return false;
  }
  const withinX = point.x >= box.x && point.x <= box.x + box.width;
  const withinY = point.y >= box.y && point.y <= box.y + box.height;
  return withinX && withinY;
}

/** The guide panel's box while the guide shows, or null while no guide is on screen. */
async function guidePanelBox(page: Page): Promise<Box | null> {
  const guide = setupGuideDialog(page);
  if (!(await guide.isVisible())) {
    return null;
  }
  return guide.boundingBox();
}

/** The width and height of the window the page is drawn in, in pixels. */
async function windowSize(page: Page): Promise<Size> {
  return page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
}

/** Whether `box` spans the whole window, edges included. */
function spansWindow(box: Box | null, size: Size): boolean {
  if (box === null) {
    return false;
  }
  return (
    Math.abs(box.x) <= WINDOW_EDGE_TOLERANCE_PX &&
    Math.abs(box.y) <= WINDOW_EDGE_TOLERANCE_PX &&
    Math.abs(box.width - size.width) <= WINDOW_EDGE_TOLERANCE_PX &&
    Math.abs(box.height - size.height) <= WINDOW_EDGE_TOLERANCE_PX
  );
}

/** Whether a computed CSS colour has no transparency, whatever syntax the browser resolved it to. */
function isOpaqueColor(color: string): boolean {
  const components = color
    .replace(/^[a-z-]+\(/, '')
    .replace(/\)$/, '')
    .split(/[\s,/]+/)
    .filter(Boolean);
  return components.length < 4 || Number(components[3]) === 1;
}
