import { expect, test, type Locator, type Page } from '@playwright/test';
import { drawingToolbar } from './helpers/drawingToolbarPage';
import type { AnchorClick } from './helpers/drawingToolsPage';
import { attachSma, attachedIndicators } from './helpers/indicatorsDialog';
import { openChart } from './helpers/openChart';
import { openTradePanel } from './helpers/panel';
import {
  HIDE_SWITCH,
  anchorPoint,
  chooseRailRow,
  openDeskOnChart,
  openDeskWithTrendLine,
  openRailMenu,
  placeTrendLine,
  railHead,
  savedLineCount,
  savedLineVisible,
} from './helpers/railModeSwitchPage';
import { brokerSymbolFixture, gotoWithStub } from './helpers/tauriStub';
import { tradingPortfolio } from './helpers/tradingPortfolio';

/**
 * The hide's rail entry and what its four parts hide: the eye that switches the part its mode names, the menu of
 * the four parts behind the arrow tab beside it, the drawings it keeps off the chart, and the positions and
 * orders it takes off it.
 */

/** The rows the hide's menu offers, in the order it lists them, with the title each one gives the head. */
const HIDE_ROWS: readonly { readonly row: string; readonly showTitle: string }[] = [
  { row: 'Hide drawings', showTitle: 'Show drawings' },
  { row: 'Hide indicators', showTitle: 'Show indicators' },
  { row: 'Hide positions and orders', showTitle: 'Show positions and orders' },
  { row: 'Hide all', showTitle: 'Show all' },
];

/** The keys the hide shortcut answers to, as the browser delivers them. */
const HIDE_SHORTCUT = 'Control+Alt+h';

/** Half way along the line the cases place, where a press hits it. */
const LINE_MIDPOINT: AnchorClick = [5, 0.5];

/** A spot on the chart no drawing covers, where a press clears the selection. */
const EMPTY_SPOT: AnchorClick = [1, 0.15];

/** The quote of the stubbed EURUSD: four decimals and one-point ticks, which the portfolio's amounts read. */
const EURUSD_QUOTE = {
  digits: 4,
  tickSize: '0.0001',
  pointSize: '0.0001',
  tickValueProfit: '10.0000',
  tickValueLoss: '10.0000',
};

/** The symbol the stubbed portfolio's position and order are quoted in. */
const EURUSD = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', EURUSD_QUOTE);

/** What the chart paints of the positions and orders, of which the cases read the position lines. */
interface PaintedTrading {
  readonly positionLines: readonly unknown[];
}

/** The hook the stubbed widget mounts for the browser cases, which reports what the chart paints. */
interface TradingWindow {
  readonly __stagedWidgetTest: { readonly realTrading: () => PaintedTrading };
}

/** The hide's head button. */
function hideHead(page: Page): Locator {
  return railHead(page, HIDE_SWITCH);
}

/** The eye the head draws: open while nothing is hidden, crossed while a part is. */
function hideEyeIcon(page: Page): Locator {
  return hideHead(page).locator('svg');
}

/**
 * The head's title: the words it names its next press by, then the hide shortcut in brackets. The shortcut
 * reads Ctrl+Alt+H everywhere, in macOS key symbols on macOS.
 */
function hideTitle(words: string): RegExp {
  return new RegExp(`^${words} \\((?:Ctrl\\+Alt\\+H|⌃⌥H)\\)$`);
}

/** Boots the desk on a stubbed EURUSD whose portfolio holds one open position and one pending order. */
async function openPortfolioChart(page: Page): Promise<void> {
  await gotoWithStub(page, {
    responses: { get_portfolio_snapshot: tradingPortfolio, get_instrument_snapshot: EURUSD },
  });
  await openChart(page);
}

/** How many position lines the chart paints right now. */
function paintedPositionLines(page: Page): Promise<number> {
  return page.evaluate(() => {
    const chart = (window as unknown as TradingWindow).__stagedWidgetTest;
    return chart.realTrading().positionLines.length;
  });
}

/** How many indicators the chart's display layer draws right now: those not hidden, with a visible plot. */
function paintedIndicatorCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const painted = window
      .__chartTest!.indicators()
      .filter((indicator) => !indicator.hidden && indicator.plots.some((plot) => plot.visible));
    return painted.length;
  });
}

test('the hide starts off on hide drawings, with an open eye and its menu closed', async ({ page }) => {
  const { pageErrors } = await gotoWithStub(page);
  const head = hideHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('title', hideTitle('Hide drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect(head).not.toHaveClass(/active/);
  await expect(hideEyeIcon(page)).toHaveAttribute('data-icon', 'eye');
  await expect(page.getByRole('menu', { name: 'Hide' })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('pressing the head hides and shows, with the crossed eye, the title and aria-pressed', async ({ page }) => {
  await openDeskOnChart(page);
  const head = hideHead(page);
  await head.click();
  await expect(head).toHaveAttribute('title', hideTitle('Show drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await expect(head).toHaveClass(/active/);
  await expect(hideEyeIcon(page)).toHaveAttribute('data-icon', 'eye-crossed');
  await head.click();
  await expect(head).toHaveAttribute('title', hideTitle('Hide drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect(hideEyeIcon(page)).toHaveAttribute('data-icon', 'eye');
});

test('each menu row hides its part and is the only checked row, and choosing it again shows it', async ({ page }) => {
  await openDeskOnChart(page);
  const head = hideHead(page);
  for (const { row, showTitle } of HIDE_ROWS) {
    await chooseRailRow(page, HIDE_SWITCH, row);
    await expect(head).toHaveAttribute('title', hideTitle(showTitle));
    await expect(head).toHaveAttribute('aria-pressed', 'true');
    const menu = await openRailMenu(page, HIDE_SWITCH);
    await expect(menu.getByRole('menuitemradio', { name: row })).toHaveAttribute('aria-checked', 'true');
    for (const other of HIDE_ROWS.filter((candidate) => candidate.row !== row)) {
      await expect(menu.getByRole('menuitemradio', { name: other.row })).toHaveAttribute('aria-checked', 'false');
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await chooseRailRow(page, HIDE_SWITCH, row);
    await expect(head).toHaveAttribute('title', hideTitle(row));
    await expect(head).toHaveAttribute('aria-pressed', 'false');
  }
});

test('a press on a hidden trend line selects nothing, and the same press selects it once shown', async ({ page }) => {
  await openDeskWithTrendLine(page);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide drawings');
  // Escape puts the pointer tool back and the empty press clears the selection the placement left behind.
  await page.keyboard.press('Escape');
  const emptySpot = await anchorPoint(page, EMPTY_SPOT);
  await page.mouse.click(emptySpot.x, emptySpot.y);
  await expect(drawingToolbar(page)).toBeHidden();
  const midpoint = await anchorPoint(page, LINE_MIDPOINT);
  await page.mouse.click(midpoint.x, midpoint.y);
  await expect(drawingToolbar(page)).toBeHidden();
  await hideHead(page).click();
  await expect(hideHead(page)).toHaveAttribute('title', hideTitle('Hide drawings'));
  await page.mouse.click(midpoint.x, midpoint.y);
  await expect(drawingToolbar(page)).toBeVisible();
});

test('starting a new trend line while hidden shows everything again and places it', async ({ page }) => {
  await openDeskWithTrendLine(page);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide drawings');
  const head = hideHead(page);
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  const linesBefore = await savedLineCount(page);
  await placeTrendLine(page);
  await expect(head).toHaveAttribute('title', hideTitle('Hide drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => savedLineCount(page)).toBe(linesBefore + 1);
});

test('Ctrl+Alt+H toggles the hide, and a text field keeps its keys', async ({ page }) => {
  await openDeskOnChart(page);
  const head = hideHead(page);
  await page.keyboard.press(HIDE_SHORTCUT);
  await expect(head).toHaveAttribute('title', hideTitle('Show drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press(HIDE_SHORTCUT);
  await expect(head).toHaveAttribute('title', hideTitle('Hide drawings'));
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await openTradePanel(page);
  await page.getByLabel('Stop loss enabled').check();
  await page.getByLabel('Stop loss price').focus();
  await page.keyboard.press(HIDE_SHORTCUT);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('aria-pressed', 'false');
});

test('hiding positions and orders takes the painted position line off the chart', async ({ page }) => {
  await openPortfolioChart(page);
  await expect.poll(() => paintedPositionLines(page)).toBeGreaterThan(0);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide positions and orders');
  await expect.poll(() => paintedPositionLines(page)).toBe(0);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide positions and orders');
  await expect.poll(() => paintedPositionLines(page)).toBeGreaterThan(0);
});

test('hiding indicators takes an added SMA off the chart and showing it again keeps its settings', async ({ page }) => {
  await openDeskOnChart(page);
  await attachSma(page);
  await expect.poll(() => paintedIndicatorCount(page)).toBe(1);
  const attachedBeforeHide = await attachedIndicators(page);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide indicators');
  await expect.poll(() => paintedIndicatorCount(page)).toBe(0);
  expect(await attachedIndicators(page)).toEqual(attachedBeforeHide);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide indicators');
  await expect.poll(() => paintedIndicatorCount(page)).toBe(1);
  expect(await attachedIndicators(page)).toEqual(attachedBeforeHide);
});

test('the mode survives a page reload while nothing stays hidden', async ({ page }) => {
  await openDeskWithTrendLine(page);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide indicators');
  await expect(hideHead(page)).toHaveAttribute('title', hideTitle('Show indicators'));
  await page.reload();
  const head = hideHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('title', hideTitle('Hide indicators'));
  await expect(head).toHaveAttribute('aria-pressed', 'false');
  await expect(hideEyeIcon(page)).toHaveAttribute('data-icon', 'eye');
  const menu = await openRailMenu(page, HIDE_SWITCH);
  await expect(menu.getByRole('menuitemradio', { name: 'Hide indicators' })).toHaveAttribute('aria-checked', 'false');
});

test('hiding the drawings keeps each drawing its own visible flag in the saved drawings', async ({ page }) => {
  await openDeskWithTrendLine(page);
  const ownFlag = await savedLineVisible(page);
  const linesBefore = await savedLineCount(page);
  await chooseRailRow(page, HIDE_SWITCH, 'Hide drawings');
  await expect(hideHead(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await savedLineVisible(page)).toEqual(ownFlag);
  expect(await savedLineCount(page)).toBe(linesBefore);
});
