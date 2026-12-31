import { expect, test, type Locator, type Page } from '@playwright/test';
import type { IndicatorTick } from '../src/shared/bridge/types';
import { darkPalette, palette } from '../src/shared/theme/palette';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { openScalesAndLinesMenu } from './helpers/chartMenu';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { openChart } from './helpers/openChart';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { savedOverrides } from './helpers/savedOverrides';
import { chartBars, chooseInterval, tickAt } from './helpers/tickChartPage';
import {
  STUB_NOW,
  brokerSymbolFixture,
  eurusdQuote,
  expectNoErrors,
  gotoWithStub,
  pushEvent,
  type RecordedTicks,
} from './helpers/tauriStub';

/**
 * The last price line: its own setting on the Scales and lines tab and the line it draws on the chart beside
 * Bid and ask. Follow MT5 draws it while the candles on screen come from the last price, Always wherever the
 * broker sends one and Hidden never, and a quote without a last price leaves it undrawn.
 */

/** How MT5 charts a symbol: from its bid, or from the last price its candles are then built from. */
type SymbolChartMode = 'bid' | 'last';

/** The chart overrides a case stores before the chart loads. */
interface ChartOverrides {
  readonly scales?: Record<string, unknown>;
  readonly chartPrice?: 'last';
}

/** Twenty ticks a second apart inside the newest minute, which build two whole bars of ten. */
const FEED_TICK_COUNT = 20;
/** The ticks one bar of the interval the feed case switches to groups. */
const TICKS_PER_BAR = 10;
/** The row of the Scales and lines menu the Lines submenu hangs from. */
const LINES_ROW_LABEL = 'Lines';
/** The box the Lines submenu offers the last price line beside the quote's own lines. */
const LAST_PRICE_BOX_LABEL = 'Last price line';

/** The price of one tick of the feed, a step above the one before it. */
function feedPriceOf(index: number): string {
  return (1.085 + index * 0.001).toFixed(4);
}

/** The ticks MT5 recorded inside the newest minute, a second apart and rising a point each. */
const FEED_TICKS: IndicatorTick[] = Array.from({ length: FEED_TICK_COUNT }, (_, index) =>
  tickAt(STUB_NOW - (FEED_TICK_COUNT - 1 - index) * MS_PER_SECOND, feedPriceOf(index)),
);
const FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: FEED_TICKS }];

/** The last price line as the chart draws it: whether it is on, and the colour it draws it in. */
async function lastPriceDrawn(page: Page): Promise<{ visible: boolean; color: string }> {
  return page.evaluate(() => window.__chartTest!.scales().lastPrice);
}

/** Whether the chart draws the Bid and ask lines. */
async function bidAskLinesVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__chartTest!.scales().bidAsk.linesVisible);
}

/** Waits until the last price line is on (or off) the chart. */
async function expectLastPriceVisible(page: Page, visible: boolean): Promise<void> {
  await expect.poll(async () => (await lastPriceDrawn(page)).visible).toBe(visible);
}

/** Opens the Lines submenu of the chart's Scales and lines menu, and returns its last price box. */
async function openLastPriceBox(page: Page): Promise<Locator> {
  const menu = await openScalesAndLinesMenu(page);
  await menu.getByRole('menuitem', { name: LINES_ROW_LABEL }).click();
  const submenu = page.getByRole('menu', { name: LINES_ROW_LABEL, exact: true });
  await expect(submenu).toBeVisible();
  return submenu.getByRole('menuitemcheckbox', { name: LAST_PRICE_BOX_LABEL });
}

/**
 * Opens a EURUSD chart whose symbol MT5 charts from `priceBasis`, with `overrides` stored and the ticks a
 * tick-built case reads from the host.
 */
async function openLastPricePage(
  page: Page,
  priceBasis: SymbolChartMode,
  overrides: ChartOverrides = {},
  recordedTicks?: RecordedTicks[],
): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const instrument = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { priceBasis });
  const ticksOption = recordedTicks === undefined ? {} : { recordedTicks };
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: overrides },
    ...ticksOption,
  });
  await openChart(page);
  await pushEvent(page, 'symbol-info', instrument);
  return collected;
}

/** Opens a bid-charted EURUSD chart whose last price line is set to Always, and waits for the line. */
async function openWithLastPriceAlways(page: Page): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'always' } });
  await expectLastPriceVisible(page, true);
  return collected;
}

test('Follow MT5 draws the last price only while the symbol is charted by it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'followMt5' } });

  await expectLastPriceVisible(page, false);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { priceBasis: 'last' }));
  await expectLastPriceVisible(page, true);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { priceBasis: 'bid' }));
  await expectLastPriceVisible(page, false);
  expectNoErrors(collected);
});

test('Follow MT5 draws the last price in the theme colour when the candles come from it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last', { scales: { lastPrice: 'followMt5' } });

  await expectLastPriceVisible(page, true);
  await expect.poll(async () => (await lastPriceDrawn(page)).color).toBe(darkPalette.textTertiary);
  expectNoErrors(collected);
});

test('Always draws the last price in its own colour on a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', {
    scales: { lastPrice: 'always', lastPriceColor: '#778899' },
  });

  await expectLastPriceVisible(page, true);
  await expect.poll(async () => (await lastPriceDrawn(page)).color).toBe('#778899');
  expectNoErrors(collected);
});

test('Hidden draws no last price even when the candles come from it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last', { scales: { lastPrice: 'hidden' } });

  await expectLastPriceVisible(page, false);
  expectNoErrors(collected);
});

test('Always stops drawing the last price while the broker sends none and draws it again on the next', async ({
  page,
}) => {
  const collected = await openWithLastPriceAlways(page);

  await pushEvent(page, 'quote-update', { ...eurusdQuote(STUB_NOW + 1000), last: null });
  await expectLastPriceVisible(page, false);

  await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + 2000));
  await expectLastPriceVisible(page, true);
  expectNoErrors(collected);
});

test('Always draws the last price while the Bid and ask lines are hidden', async ({ page }) => {
  const bidAsk = { mode: 'hidden', bid: palette.down, ask: palette.up };
  const collected = await openLastPricePage(page, 'bid', {
    scales: { bidAsk, lastPrice: 'always' },
  });

  await expectLastPriceVisible(page, true);
  await expect.poll(() => bidAskLinesVisible(page)).toBe(false);
  expectNoErrors(collected);
});

test('Follow MT5 draws the last price on a tick chart whose chart price was chosen as Last', async ({ page }) => {
  const collected = await openLastPricePage(
    page,
    'bid',
    { chartPrice: 'last', scales: { lastPrice: 'followMt5' } },
    FEED,
  );
  await chooseInterval(page, '10 ticks');
  await expect.poll(async () => (await chartBars(page)).length).toBe(FEED_TICK_COUNT / TICKS_PER_BAR);

  await expectLastPriceVisible(page, true);
  expectNoErrors(collected);
});

test('choosing Hidden removes the last price colour row and OK keeps the last price off the chart', async ({
  page,
}) => {
  const collected = await openWithLastPriceAlways(page);

  const dialog = await openChartSettingsTab(page, 'Scales and lines');
  const lastPriceColour = dialog.getByRole('button', { name: 'Last price colour', exact: true });
  await expect(lastPriceColour).toBeVisible();
  await dialog.getByRole('button', { name: 'Last price', exact: true }).click();
  await page.getByRole('option', { name: 'Hidden', exact: true }).click();
  await expect(lastPriceColour).toHaveCount(0);

  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await expectLastPriceVisible(page, false);
  expectNoErrors(collected);
});

test('the Lines submenu turns the last price on and off for a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid');

  const box = await openLastPriceBox(page);
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await expectLastPriceVisible(page, false);

  await box.click();
  await expectLastPriceVisible(page, true);

  const reopenedBox = await openLastPriceBox(page);
  await expect(reopenedBox).toHaveAttribute('aria-checked', 'true');
  await reopenedBox.click();
  await expectLastPriceVisible(page, false);
  expectNoErrors(collected);
});

test('the Lines submenu shows the last price as on where Follow MT5 draws it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last');
  await expectLastPriceVisible(page, true);

  const box = await openLastPriceBox(page);
  await expect(box).toHaveAttribute('aria-checked', 'true');
  await box.click();
  await expectLastPriceVisible(page, false);

  const reopenedBox = await openLastPriceBox(page);
  await reopenedBox.click();
  await expectLastPriceVisible(page, true);
  const saved = await savedOverrides(page);
  expect(saved[saved.length - 1]).toEqual({});
  expectNoErrors(collected);
});
