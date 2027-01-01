import { expect, type Locator, type Page } from '@playwright/test';
import { openTradePanel } from './panel';
import { waitForLiveChart } from './savedBarsPage';
import { brokerSymbolFixture, gotoWithStub } from './tauriStub';
import { drawerStripButton } from './watchlistPage';

export { closeWatchlistDrawer, openWatchlistDrawer, watchlistDrawer } from './watchlistPage';

export const WATCHLIST_LABEL = 'Watchlist';
export const OBJECT_TREE_LABEL = 'Object tree';

export const DOCK_LEFT_OF_CHART = 'Left of the chart';
export const DOCK_RIGHT_OF_TRADE_PANEL = 'Right of the trade panel';

/** The gap the docker leaves between neighbouring panels and between a panel and the chart. */
export const DOCK_GAP_PX = 8;
/** A panel docked left of the chart stands just right of the strip. */
export const LEFT_DOCK_X_PX = 60;

const POSITION_TOLERANCE_PX = 0.5;
const DRAG_STEPS = 5;
const TITLE_BAR_GRAB_INSET_PX = 16;
const CHART_SELECTOR = '.chart-section';
const TRADE_PANEL_SELECTOR = 'aside.trade-panel';
const OBJECT_TREE_SELECTOR = 'aside[aria-label="Object tree"]';
const TITLE_BAR_SELECTOR = '.companion-title-bar';
const DROP_LINE_SELECTOR = '.companion-drop-line';
const POSITION_MENU_NAME = 'Panel position';

export interface LayoutBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PointerAnchor {
  readonly x: number;
  readonly y: number;
}

/** Opens the app with the stubbed bridge and waits for the live chart to render. */
export async function openCompanionApp(page: Page): Promise<void> {
  await gotoWithStub(page, { symbolInfo: brokerSymbolFixture('EURUSD', 'Euro / US Dollar', { stopsLevel: 10 }) });
  await waitForLiveChart(page);
}

export function chartCard(page: Page): Locator {
  return page.locator(CHART_SELECTOR);
}

export function tradePanelDrawer(page: Page): Locator {
  return page.locator(TRADE_PANEL_SELECTOR);
}

export function objectTreeDrawer(page: Page): Locator {
  return page.locator(OBJECT_TREE_SELECTOR);
}

/** The drop line a running panel drag paints where the release will dock it. */
export function dropLine(page: Page): Locator {
  return page.locator(DROP_LINE_SELECTOR);
}

/** The title bar of the companion drawer headed `label`. */
export function companionTitleBar(page: Page, label: string): Locator {
  return page.locator(TITLE_BAR_SELECTOR).filter({ has: page.getByRole('heading', { name: label, exact: true }) });
}

/** Opens the trade panel when it is closed and hands back its drawer. */
export async function openTradePanelDrawer(page: Page): Promise<Locator> {
  await openTradePanel(page);
  return tradePanelDrawer(page);
}

/** Opens the object tree from the strip when it is closed and hands back its drawer. */
export async function openObjectTree(page: Page): Promise<Locator> {
  const drawer = objectTreeDrawer(page);
  if (await drawer.isVisible()) {
    return drawer;
  }
  await drawerStripButton(page, OBJECT_TREE_LABEL).click();
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Picks the dock `option` from the companion panel's position menu. */
export async function chooseDock(page: Page, label: string, option: string): Promise<void> {
  await companionTitleBar(page, label)
    .getByRole('button', { name: `Move ${label}`, exact: true })
    .click();
  const menu = page.getByRole('menu', { name: POSITION_MENU_NAME });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitemradio', { name: option, exact: true }).click();
  await expect(menu).toBeHidden();
}

/** The element's layout box; throws when it is not rendered. */
export async function layoutBox(locator: Locator): Promise<LayoutBox> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('The measured element is not laid out.');
  }
  return box;
}

/** Gap from `left`'s right edge to `right`'s left edge; negative while they overlap. */
export async function gapBetween(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([layoutBox(left), layoutBox(right)]);
  return rightBox.x - (leftBox.x + leftBox.width);
}

/** Waits until `locator`'s left edge settles at `expectedX`. */
export async function waitForX(locator: Locator, expectedX: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await layoutBox(locator)).x - expectedX))
    .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
}

/** Waits until `locator`'s rendered width settles at `expectedWidth`. */
export async function waitForWidth(locator: Locator, expectedWidth: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await layoutBox(locator)).width - expectedWidth))
    .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
}

/** Waits until `locator`'s right edge settles at `expectedRight`. */
export async function waitForRightEdge(locator: Locator, expectedRight: number): Promise<void> {
  await expect
    .poll(async () => {
      const box = await layoutBox(locator);
      return Math.abs(box.x + box.width - expectedRight);
    })
    .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
}

/** Waits until `right` stands `expectedGap` right of `left`. */
export async function waitForGap(left: Locator, right: Locator, expectedGap: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await gapBetween(left, right)) - expectedGap))
    .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
}

async function pressAt(page: Page, point: PointerAnchor): Promise<void> {
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
}

/** Starts dragging the companion title bar and hands back the pointer anchor. */
export async function beginPanelDrag(page: Page, label: string): Promise<PointerAnchor> {
  const box = await layoutBox(companionTitleBar(page, label));
  const anchor = {
    x: box.x + Math.min(TITLE_BAR_GRAB_INSET_PX, box.width / 2),
    y: box.y + box.height / 2,
  };
  await pressAt(page, anchor);
  return anchor;
}

/** Moves the pointer to `targetX` while the anchor drag runs. */
export async function movePanelDrag(page: Page, anchor: PointerAnchor, targetX: number): Promise<void> {
  await page.mouse.move(targetX, anchor.y, { steps: DRAG_STEPS });
}

/** Drags the companion title bar to `targetX` and releases it there. */
export async function dragPanel(page: Page, label: string, targetX: number): Promise<void> {
  const anchor = await beginPanelDrag(page, label);
  await movePanelDrag(page, anchor, targetX);
  await page.mouse.up();
}

/** Drags the open watchlist's resize handle `deltaX` to the right. */
export async function dragWatchlistResizeHandle(page: Page, deltaX: number): Promise<void> {
  const handleBox = await layoutBox(page.getByRole('separator', { name: `Resize ${WATCHLIST_LABEL}` }));
  const anchor = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 };
  await pressAt(page, anchor);
  await movePanelDrag(page, anchor, anchor.x + deltaX);
  await page.mouse.up();
}
