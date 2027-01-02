import { expect, test, type Locator, type Page } from '@playwright/test';
import { SIDE_DRAWER_DEFAULT_WIDTH_PX } from '../src/features/side-drawers/sideDrawerWidth';
import {
  beginPanelDrag,
  chartCard,
  chooseDock,
  closeWatchlistDrawer,
  DOCK_GAP_PX,
  DOCK_LEFT_OF_CHART,
  DOCK_RIGHT_OF_TRADE_PANEL,
  dragPanel,
  dragWatchlistResizeHandle,
  dropLine,
  gapBetween,
  layoutBox,
  LEFT_DOCK_X_PX,
  movePanelDrag,
  openCompanionApp,
  openObjectTree,
  openTradePanelDrawer,
  openWatchlistDrawer,
  tradePanelDrawer,
  waitForGap,
  waitForRightEdge,
  waitForWidth,
  waitForX,
  WATCHLIST_LABEL,
  watchlistDrawer,
} from './helpers/companionDockPage';
import { openDomProbe, windowListenerCounts } from './helpers/detachedElements';
import { openOrderTicket } from './helpers/panel';
import { waitForLiveChart } from './helpers/savedBarsPage';

const VIEWPORT_WIDTH_PX = 1440;
const VIEWPORT_HEIGHT_PX = 800;
const NARROW_VIEWPORT_WIDTH_PX = 1000;
const LEFT_HALF_TARGET_X_PX = 200;
const RIGHT_DRAG_FRACTION = 0.75;
const WIDEN_BY_PX = 100;
const WIDENED_WIDTH_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX + WIDEN_BY_PX;
/** The strip's width: a panel docked at the strip ends this far off the window's right edge. */
const STRIP_WIDTH_PX = 60;
const MENU_MOVES = 5;
const DRAG_MOVES = 5;
const LISTENER_EVENT_TYPES = ['keydown', 'pointermove', 'resize'];

test.use({ viewport: { width: VIEWPORT_WIDTH_PX, height: VIEWPORT_HEIGHT_PX } });

interface OpenPanels {
  readonly chart: Locator;
  readonly trade: Locator;
  readonly watchlist: Locator;
}

interface CompanionDockedLeft {
  readonly chart: Locator;
  readonly watchlist: Locator;
}

/** Opens the trade panel and the companion at its default dock and waits for them to settle side by side. */
async function openBothPanels(page: Page): Promise<OpenPanels> {
  await openCompanionApp(page);
  const trade = await openTradePanelDrawer(page);
  const watchlist = await openWatchlistDrawer(page);
  await waitForGap(watchlist, trade, DOCK_GAP_PX);
  return { chart: chartCard(page), trade, watchlist };
}

/** Opens the companion docked left of the chart and waits for it to settle at the strip. */
async function openDockedLeft(page: Page): Promise<CompanionDockedLeft> {
  await openCompanionApp(page);
  const watchlist = await openWatchlistDrawer(page);
  await chooseDock(page, WATCHLIST_LABEL, DOCK_LEFT_OF_CHART);
  await waitForX(watchlist, LEFT_DOCK_X_PX);
  return { chart: chartCard(page), watchlist };
}

/** Opens both panels and waits until the watchlist stands right of the trade panel. */
async function openPanelsWithWatchlistRightOfTrade(page: Page): Promise<OpenPanels> {
  const panels = await openBothPanels(page);
  await chooseDock(page, WATCHLIST_LABEL, DOCK_RIGHT_OF_TRADE_PANEL);
  await waitForGap(panels.trade, panels.watchlist, DOCK_GAP_PX);
  return panels;
}

/** Waits until the trade panel has slid to the strip, its right edge a strip's width off the window's edge. */
async function waitForTradePanelAtStrip(trade: Locator): Promise<void> {
  await waitForRightEdge(trade, VIEWPORT_WIDTH_PX - STRIP_WIDTH_PX);
}

async function settleDock(page: Page, option: string): Promise<void> {
  if (option === DOCK_LEFT_OF_CHART) {
    await waitForX(watchlistDrawer(page), LEFT_DOCK_X_PX);
    await waitForTradePanelAtStrip(tradePanelDrawer(page));
    return;
  }
  await waitForGap(tradePanelDrawer(page), watchlistDrawer(page), DOCK_GAP_PX);
}

test('Left of the chart docks the watchlist at the strip and keeps the trade panel in place', async ({ page }) => {
  const { chart, trade, watchlist } = await openBothPanels(page);
  const tradeXBefore = (await layoutBox(trade)).x;

  await chooseDock(page, WATCHLIST_LABEL, DOCK_LEFT_OF_CHART);

  await waitForX(watchlist, LEFT_DOCK_X_PX);
  await waitForGap(watchlist, chart, DOCK_GAP_PX);
  await waitForX(trade, tradeXBefore);
});

test('Right of the trade panel puts the watchlist and the trade panel beside the chart', async ({ page }) => {
  const { chart, trade, watchlist } = await openBothPanels(page);

  await chooseDock(page, WATCHLIST_LABEL, DOCK_RIGHT_OF_TRADE_PANEL);

  await waitForGap(chart, trade, DOCK_GAP_PX);
  await waitForGap(trade, watchlist, DOCK_GAP_PX);
});

test('dragging the title bar shows the drop line and docks where it is released', async ({ page }) => {
  const { trade, watchlist } = await openPanelsWithWatchlistRightOfTrade(page);

  const leftAnchor = await beginPanelDrag(page, WATCHLIST_LABEL);
  await movePanelDrag(page, leftAnchor, LEFT_HALF_TARGET_X_PX);
  await expect(dropLine(page)).toBeVisible();
  await page.mouse.up();
  await expect(dropLine(page)).toHaveCount(0);
  await waitForX(watchlist, LEFT_DOCK_X_PX);
  await waitForTradePanelAtStrip(trade);

  const tradeBox = await layoutBox(trade);
  const rightAnchor = await beginPanelDrag(page, WATCHLIST_LABEL);
  await movePanelDrag(page, rightAnchor, tradeBox.x + tradeBox.width * RIGHT_DRAG_FRACTION);
  await expect(dropLine(page)).toBeVisible();
  await page.mouse.up();
  await expect(dropLine(page)).toHaveCount(0);
  await waitForGap(trade, watchlist, DOCK_GAP_PX);
});

test('Escape cancels a drag without moving the panel or losing a staged order', async ({ page }) => {
  await openCompanionApp(page);
  const ticket = await openOrderTicket(page);
  await ticket.locator('.ticket-quote-side.buy').click();
  await expect(ticket.locator('.ticket-cta')).toBeEnabled();
  const trade = tradePanelDrawer(page);
  const watchlist = await openWatchlistDrawer(page);
  await waitForGap(watchlist, trade, DOCK_GAP_PX);
  const xBefore = (await layoutBox(watchlist)).x;
  const targetX = 120;

  const anchor = await beginPanelDrag(page, WATCHLIST_LABEL);
  await movePanelDrag(page, anchor, targetX);
  await expect(dropLine(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();

  await expect(dropLine(page)).toHaveCount(0);
  await waitForX(watchlist, xBefore);
  await expect(ticket.locator('.ticket-cta')).toBeEnabled();
});

test('the object tree opens in the position the watchlist was moved to', async ({ page }) => {
  const { trade } = await openPanelsWithWatchlistRightOfTrade(page);

  const objectTree = await openObjectTree(page);

  await waitForGap(trade, objectTree, DOCK_GAP_PX);
});

test('position, width and the open watchlist survive a reload', async ({ page }) => {
  const { watchlist } = await openDockedLeft(page);
  await dragWatchlistResizeHandle(page, WIDEN_BY_PX);
  await expect.poll(async () => (await layoutBox(watchlist)).width).toBe(WIDENED_WIDTH_PX);

  await page.reload();
  await waitForLiveChart(page);

  const reopened = watchlistDrawer(page);
  await expect(reopened).toBeVisible();
  await waitForX(reopened, LEFT_DOCK_X_PX);
  await waitForWidth(reopened, WIDENED_WIDTH_PX);
});

test('docked left, dragging the resize handle right widens the watchlist and narrows the chart', async ({ page }) => {
  const { chart, watchlist } = await openDockedLeft(page);
  const chartWidthBefore = (await layoutBox(chart)).width;

  await dragWatchlistResizeHandle(page, WIDEN_BY_PX);

  await expect.poll(async () => (await layoutBox(watchlist)).width).toBe(WIDENED_WIDTH_PX);
  await expect.poll(async () => (await layoutBox(chart)).width).toBeLessThan(chartWidthBefore);
});

test.describe('a window too narrow for two panels beside the chart', () => {
  test.use({ viewport: { width: NARROW_VIEWPORT_WIDTH_PX, height: VIEWPORT_HEIGHT_PX } });

  test('a left-docked watchlist lies over the chart without changing its box', async ({ page }) => {
    await openCompanionApp(page);
    await openTradePanelDrawer(page);
    await waitForGap(chartCard(page), tradePanelDrawer(page), DOCK_GAP_PX);
    await openWatchlistDrawer(page);
    await chooseDock(page, WATCHLIST_LABEL, DOCK_LEFT_OF_CHART);
    await waitForX(watchlistDrawer(page), LEFT_DOCK_X_PX);
    await closeWatchlistDrawer(page);

    const chart = chartCard(page);
    const chartBefore = await layoutBox(chart);
    const reopened = await openWatchlistDrawer(page);

    await waitForX(reopened, LEFT_DOCK_X_PX);
    await expect.poll(async () => (await gapBetween(chart, reopened)) < 0).toBe(true);
    await waitForX(chart, chartBefore.x);
    await waitForWidth(chart, chartBefore.width);
  });
});

test('moving the panel from the menu and by drag leaves window listener counts unchanged', async ({ page }) => {
  const { trade, watchlist } = await openBothPanels(page);
  const probe = await openDomProbe(page);
  const before = await windowListenerCounts(probe, LISTENER_EVENT_TYPES);

  for (let index = 0; index < MENU_MOVES; index += 1) {
    const option = index % 2 === 0 ? DOCK_LEFT_OF_CHART : DOCK_RIGHT_OF_TRADE_PANEL;
    await chooseDock(page, WATCHLIST_LABEL, option);
    await settleDock(page, option);
  }

  for (let index = 0; index < DRAG_MOVES; index += 1) {
    if (index % 2 === 0) {
      const tradeBox = await layoutBox(trade);
      await dragPanel(page, WATCHLIST_LABEL, tradeBox.x + tradeBox.width * RIGHT_DRAG_FRACTION);
      await waitForGap(trade, watchlist, DOCK_GAP_PX);
      continue;
    }
    await dragPanel(page, WATCHLIST_LABEL, LEFT_HALF_TARGET_X_PX);
    await waitForX(watchlist, LEFT_DOCK_X_PX);
    await waitForTradePanelAtStrip(trade);
  }

  const after = await windowListenerCounts(probe, LISTENER_EVENT_TYPES);
  expect(after).toEqual(before);
});
