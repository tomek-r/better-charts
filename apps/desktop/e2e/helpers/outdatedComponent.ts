import { expect, type Locator, type Page } from '@playwright/test';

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

/** The app chrome the update screen must cover whole while it holds the window. */
const CHROME_SELECTORS = ['header.topbar', '.tool-rail', 'main.dashboard', 'main.dashboard canvas', '[role="tab"]'];

/** The guide that locks the window, which the lock paints above the update screen. */
const GUIDE_BACKDROP_SELECTOR = '.setup-guide-backdrop';

/** The strip of the window title bar, the one other surface the lock paints above the update screen. */
const TITLE_BAR_SELECTOR = '.chart-tab-bar';

/** The blur the update screen puts on the app under it, the one the first-run setup screen paints. */
const UPDATE_SCREEN_BLUR_FILTER = 'blur(8px)';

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

/** A point of the window a hit test is taken at, in pixels. */
interface ProbePoint {
  x: number;
  y: number;
}

/** What the in-page leak finder needs: the layers the lock leaves above the screen, and the areas to hit besides. */
interface LeakProbe {
  chromeSelectors: string[];
  guideBackdropSelector: string;
  titleBarSelector: string;
  boxes: Box[];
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
 * Asserts the update screen fills the window, blurred over the app it covers: nothing but the update screen, the
 * guide locking it and the title bar strip answers a hit test anywhere on the window.
 */
export async function expectOnlyUpdateScreenBehindGuide(page: Page): Promise<void> {
  const screen = updateScreen(page);
  await expect(screen).toBeVisible();
  await expectCoversWindow(page, screen);
  await expectBlurredScreen(screen);
  await expectNothingElseOnScreen(page, screen);
}

/**
 * Asserts the update screen paints over `target`, the way it covers a dialog the lock left mounted: no point of
 * the dialog answers a hit test, and a dialog that already left the page shows nothing either.
 */
export async function expectCovered(page: Page, target: Locator): Promise<void> {
  await expect
    .poll(() => coveredLeaks(page, target), {
      message: 'only the update screen, the guide and the title bar strip may stand over the covered dialog',
    })
    .toEqual([]);
}

/** Asserts the update screen spans the whole window, edges included. */
async function expectCoversWindow(page: Page, screen: Locator): Promise<void> {
  const box = await screen.boundingBox();
  const view = await windowSize(page);
  expect(spansWindow(box, view), 'the update screen fills the whole window').toBe(true);
}

/** Asserts the update screen blurs the app under it: the overlay's blur, a translucent background at full opacity. */
async function expectBlurredScreen(screen: Locator): Promise<void> {
  const style = await screen.evaluate((element) => {
    const computed = window.getComputedStyle(element);
    return {
      background: computed.backgroundColor,
      backdropFilter: computed.getPropertyValue('backdrop-filter'),
      opacity: computed.opacity,
    };
  });
  expect(style.backdropFilter, `backdrop-filter ${style.backdropFilter} must blur the app under the screen`).toBe(
    UPDATE_SCREEN_BLUR_FILTER,
  );
  expect(isTranslucentColor(style.background), `background ${style.background} must be translucent`).toBe(true);
  expect(style.opacity, 'the update screen must be at full opacity').toBe('1');
}

/** Asserts no point of the window shows anything but the surfaces the lock leaves above the update screen. */
async function expectNothingElseOnScreen(page: Page, screen: Locator): Promise<void> {
  await expect
    .poll(() => screenLeaks(page, screen), {
      message: 'only the update screen, the guide and the title bar strip may stand on screen',
    })
    .toEqual([]);
}

/** Every element the hit test finds above the update screen anywhere on the window. */
async function screenLeaks(page: Page, screen: Locator): Promise<string[]> {
  const view = await windowSize(page);
  const windowBox: Box = { x: 0, y: 0, width: view.width, height: view.height };
  return screen.evaluate(leaksAboveScreen, leakProbe([windowBox]));
}

/** Every element the hit test finds above the update screen where the covered dialog stands. */
async function coveredLeaks(page: Page, target: Locator): Promise<string[]> {
  if ((await target.count()) === 0) {
    return [];
  }
  const box = await target.first().boundingBox();
  if (box === null) {
    return [];
  }
  return updateScreen(page).evaluate(leaksAboveScreen, leakProbe([box]));
}

/** The probe the in-page leak finder runs with: the chrome it must cover, and `boxes` beside the whole window. */
function leakProbe(boxes: Box[]): LeakProbe {
  return {
    chromeSelectors: CHROME_SELECTORS,
    guideBackdropSelector: GUIDE_BACKDROP_SELECTOR,
    titleBarSelector: TITLE_BAR_SELECTOR,
    boxes,
  };
}

/**
 * Runs inside the page: everything painted above `screenElement` at the points of `probe.boxes` and of the
 * chrome the screen must cover, except the guide and the title bar strip the lock leaves above it. Only what
 * stands before the update screen in the hit test stack counts, so whatever the screen paints over is covered
 * whatever it is. Every element is made hit-testable for this one synchronous probe, so an overlay that takes no
 * pointer events is found too.
 */
function leaksAboveScreen(screenElement: HTMLElement, probe: LeakProbe): string[] {
  const style = document.createElement('style');
  style.textContent = '* { pointer-events: auto !important; }';
  document.head.appendChild(style);
  try {
    const fractions = [0.02, 0.25, 0.5, 0.75, 0.98];
    const gridPoints = (box: Box): ProbePoint[] => {
      const points: ProbePoint[] = [];
      for (const yFraction of fractions) {
        for (const xFraction of fractions) {
          points.push({
            x: Math.round(box.x + box.width * xFraction),
            y: Math.round(box.y + box.height * yFraction),
          });
        }
      }
      return points;
    };
    const guides = Array.from(document.querySelectorAll(probe.guideBackdropSelector));
    const titleBars = Array.from(document.querySelectorAll(probe.titleBarSelector));
    const standsAboveScreen = (element: Element): boolean =>
      guides.some((guide) => guide.contains(element) || element.contains(guide)) ||
      titleBars.some((strip) => strip.contains(element) || element.contains(strip));
    const describe = (element: Element): string => {
      const name = element.tagName.toLowerCase();
      const className = element.getAttribute('class');
      return className === null ? name : `${name}.${className}`;
    };
    const leaks = new Set<string>();
    const hitPoint = (point: ProbePoint): void => {
      const stack = document.elementsFromPoint(point.x, point.y);
      const screenAt = stack.findIndex((element) => screenElement.contains(element));
      const where = `(${point.x}, ${point.y})`;
      if (screenAt === -1) {
        leaks.add(`nothing of the update screen answers a hit test at ${where}`);
        return;
      }
      for (const element of stack.slice(0, screenAt)) {
        if (!standsAboveScreen(element)) {
          leaks.add(`${describe(element)} is painted above the update screen at ${where}`);
        }
      }
    };
    const chromeBoxes = probe.chromeSelectors.flatMap((selector) =>
      Array.from(document.querySelectorAll(selector), (element) => element.getBoundingClientRect()),
    );
    for (const box of [...probe.boxes, ...chromeBoxes]) {
      for (const point of gridPoints(box)) {
        hitPoint(point);
      }
    }
    return Array.from(leaks);
  } finally {
    style.remove();
  }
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

/**
 * Whether a computed CSS colour lets the app show through: an alpha above zero and under one, whatever syntax the
 * browser resolved it to.
 */
function isTranslucentColor(color: string): boolean {
  const alpha = colorAlpha(color);
  if (alpha === undefined) {
    return false;
  }
  return alpha > 0 && alpha < 1;
}

/**
 * The alpha a computed CSS colour carries, or `undefined` when it carries none: `rgb()` and `rgba()` put it after
 * the three channels, while `color(srgb r g b / a)` names the colour space ahead of them.
 */
function colorAlpha(color: string): number | undefined {
  const components = color
    .replace(/^[a-z-]+\(/, '')
    .replace(/\)$/, '')
    .split(/[\s,/]+/)
    .filter(Boolean);
  const alphaIndex = color.startsWith('color(') ? 4 : 3;
  if (components.length <= alphaIndex) {
    return undefined;
  }
  return Number(components[alphaIndex]);
}
