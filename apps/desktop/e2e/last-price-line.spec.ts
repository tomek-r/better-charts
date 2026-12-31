import { expect, test, type Page } from '@playwright/test';
import type { LastPriceDrawingState } from '../src/features/chart/engine/surface/chartScalesAppearance';
import type { BidAskDrawings } from '../src/features/chart/scalesAndLinesMenu/bidAskDrawingMode';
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
 * The last price line and its label: the drawings they put on the chart beside Bid and ask, the two submenu
 * boxes that turn one of them over each, and the settings the Scales and lines tab offers them. Follow MT5
 * draws both while the candles on screen come from the last price, each of the four drawings names exactly
 * what it draws, and a quote without a last price leaves the last price undrawn.
 */

/** How MT5 charts a symbol: from its bid, or from the last price its candles are then built from. */
type SymbolChartMode = 'bid' | 'last';

/** The chart overrides a case stores before the chart loads. */
interface ChartOverrides {
  readonly scales?: Record<string, unknown>;
  readonly chartPrice?: 'last';
}

/** One box of one of the chart menu's submenus, and the state it shows before it is clicked. */
interface SubmenuBox {
  readonly submenu: string;
  readonly box: string;
  readonly checked: boolean;
}

/** Twenty ticks a second apart inside the newest minute, which build two whole bars of ten. */
const FEED_TICK_COUNT = 20;
/** The ticks one bar of the interval the feed case switches to groups. */
const TICKS_PER_BAR = 10;
/** The row of the Scales and lines menu the Lines submenu hangs from. */
const LINES_ROW_LABEL = 'Lines';
/** The row of the Scales and lines menu the Labels submenu hangs from. */
const LABELS_ROW_LABEL = 'Labels';
/** The box the Lines submenu offers the last price line under, beside the quote's own lines. */
const LAST_PRICE_LINE_BOX_LABEL = 'Last price line';
/** The box the Labels submenu offers the last price label under, beside the quote's own label. */
const LAST_PRICE_LABEL_BOX_LABEL = 'Last price label';
/** The two drawings of the last price on, which follow MT5 draws while the candles end on it. */
const LINE_AND_LABEL: BidAskDrawings = { lines: true, labels: true };
/** The last price line drawn and its label not, which the line mode draws. */
const LINE_ONLY: BidAskDrawings = { lines: true, labels: false };
/** The last price label drawn and its line not, which the label mode draws. */
const LABEL_ONLY: BidAskDrawings = { lines: false, labels: true };
/** Neither drawing of the last price, which the hidden mode draws. */
const NEITHER_DRAWN: BidAskDrawings = { lines: false, labels: false };

/** The price of one tick of the feed, a step above the one before it. */
function feedPriceOf(index: number): string {
  return (1.085 + index * 0.001).toFixed(4);
}

/** The ticks MT5 recorded inside the newest minute, a second apart and rising a point each. */
const FEED_TICKS: IndicatorTick[] = Array.from({ length: FEED_TICK_COUNT }, (_, index) =>
  tickAt(STUB_NOW - (FEED_TICK_COUNT - 1 - index) * MS_PER_SECOND, feedPriceOf(index)),
);
const FEED: RecordedTicks[] = [{ symbol: 'EURUSD', ticks: FEED_TICKS }];

/** The last price as the chart draws it: whether its line and its label are on, and the colour they draw in. */
async function lastPriceOn(page: Page): Promise<LastPriceDrawingState> {
  return page.evaluate(() => window.__chartTest!.scales().lastPrice);
}

/** Which of the two drawings of the last price the chart draws right now. */
async function lastPriceDrawingsOn(page: Page): Promise<BidAskDrawings> {
  const { lineVisible, labelVisible } = await lastPriceOn(page);
  return { lines: lineVisible, labels: labelVisible };
}

/** Waits until the chart draws exactly these two drawings of the last price. */
async function expectLastPriceDrawings(page: Page, drawings: BidAskDrawings): Promise<void> {
  await expect.poll(() => lastPriceDrawingsOn(page)).toEqual(drawings);
}

/** Waits until the chart draws the last price in this colour. */
async function expectLastPriceColor(page: Page, color: string): Promise<void> {
  await expect.poll(async () => (await lastPriceOn(page)).color).toBe(color);
}

/** Whether the chart draws the Bid and ask lines. */
async function bidAskLinesVisible(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__chartTest!.scales().bidAsk.linesVisible);
}

/** Opens one of the chart's submenus, checks the state its box shows, and turns that one box over. */
async function flipSubmenuBox(page: Page, { submenu, box, checked }: SubmenuBox): Promise<void> {
  const menu = await openScalesAndLinesMenu(page);
  await menu.getByRole('menuitem', { name: submenu }).click();
  const submenuLevel = page.getByRole('menu', { name: submenu, exact: true });
  await expect(submenuLevel).toBeVisible();
  const boxRow = submenuLevel.getByRole('menuitemcheckbox', { name: box });
  await expect(boxRow).toHaveAttribute('aria-checked', String(checked));
  await boxRow.click();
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

/** Opens a bid-charted EURUSD chart whose last price is set to Line and label, and waits for both drawings. */
async function openWithLineAndLabel(page: Page): Promise<{ pageErrors: string[]; consoleErrors: string[] }> {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'lineAndLabel' } });
  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  return collected;
}

test('Follow MT5 draws the last price line and label only while the symbol is charted by it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'followMt5' } });

  await expectLastPriceDrawings(page, NEITHER_DRAWN);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { priceBasis: 'last' }));
  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  await pushEvent(page, 'symbol-info', brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', { priceBasis: 'bid' }));
  await expectLastPriceDrawings(page, NEITHER_DRAWN);
  expectNoErrors(collected);
});

test('Follow MT5 draws the last price in the theme colour when the candles come from it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last', { scales: { lastPrice: 'followMt5' } });

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  await expectLastPriceColor(page, darkPalette.textTertiary);
  expectNoErrors(collected);
});

test('Line and label draws the last price in its own colour on a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', {
    scales: { lastPrice: 'lineAndLabel', lastPriceColor: '#778899' },
  });

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  await expectLastPriceColor(page, '#778899');
  expectNoErrors(collected);
});

test('Line draws the last price line and no label on a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'line' } });

  await expectLastPriceDrawings(page, LINE_ONLY);
  expectNoErrors(collected);
});

test('Label draws the last price label and no line on a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'label' } });

  await expectLastPriceDrawings(page, LABEL_ONLY);
  expectNoErrors(collected);
});

test('Hidden draws no last price even when the candles come from it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last', { scales: { lastPrice: 'hidden' } });

  await expectLastPriceDrawings(page, NEITHER_DRAWN);
  expectNoErrors(collected);
});

test('a chart saved with the older always mode still draws the last price line and label', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'always' } });

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  expectNoErrors(collected);
});

test('Line and label stops drawing the last price while the broker sends none, and draws it again after', async ({
  page,
}) => {
  const collected = await openWithLineAndLabel(page);

  await pushEvent(page, 'quote-update', { ...eurusdQuote(STUB_NOW + 1000), last: null });
  await expectLastPriceDrawings(page, NEITHER_DRAWN);

  await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + 2000));
  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  expectNoErrors(collected);
});

test('Line and label draws the last price while the Bid and ask lines are hidden', async ({ page }) => {
  const bidAsk = { mode: 'hidden', bid: palette.down, ask: palette.up };
  const collected = await openLastPricePage(page, 'bid', { scales: { bidAsk, lastPrice: 'lineAndLabel' } });

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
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

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  expectNoErrors(collected);
});

test('choosing Hidden removes the last price colour row and OK keeps the last price off the chart', async ({
  page,
}) => {
  const collected = await openWithLineAndLabel(page);

  const dialog = await openChartSettingsTab(page, 'Scales and lines');
  const lastPriceColour = dialog.getByRole('button', { name: 'Last price colour', exact: true });
  await expect(lastPriceColour).toBeVisible();
  await dialog.getByRole('button', { name: 'Last price', exact: true }).click();
  await page.getByRole('option', { name: 'Hidden', exact: true }).click();
  await expect(lastPriceColour).toHaveCount(0);

  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await expectLastPriceDrawings(page, NEITHER_DRAWN);
  expectNoErrors(collected);
});

test('the Lines submenu turns the last price line on and off for a symbol charted by the bid', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid');
  await expectLastPriceDrawings(page, NEITHER_DRAWN);

  const lineBox: SubmenuBox = { submenu: LINES_ROW_LABEL, box: LAST_PRICE_LINE_BOX_LABEL, checked: false };
  await flipSubmenuBox(page, lineBox);
  await expectLastPriceDrawings(page, LINE_ONLY);

  await flipSubmenuBox(page, { ...lineBox, checked: true });
  await expectLastPriceDrawings(page, NEITHER_DRAWN);
  expectNoErrors(collected);
});

test('the Lines submenu shows the last price line as on where Follow MT5 draws it', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last');
  await expectLastPriceDrawings(page, LINE_AND_LABEL);

  await flipSubmenuBox(page, { submenu: LINES_ROW_LABEL, box: LAST_PRICE_LINE_BOX_LABEL, checked: true });
  await expectLastPriceDrawings(page, LABEL_ONLY);
  expectNoErrors(collected);
});

test('switching the last price line off and on again on a Follow MT5 symbol saves no override', async ({ page }) => {
  const collected = await openLastPricePage(page, 'last');
  const lineBox: SubmenuBox = { submenu: LINES_ROW_LABEL, box: LAST_PRICE_LINE_BOX_LABEL, checked: true };

  await flipSubmenuBox(page, lineBox);
  await expectLastPriceDrawings(page, LABEL_ONLY);
  await flipSubmenuBox(page, { ...lineBox, checked: false });

  await expectLastPriceDrawings(page, LINE_AND_LABEL);
  const saved = await savedOverrides(page);
  expect(saved[saved.length - 1]).toEqual({});
  expectNoErrors(collected);
});

test('the Labels submenu turns the last price label on and off, keeping the line it draws', async ({ page }) => {
  const collected = await openLastPricePage(page, 'bid', { scales: { lastPrice: 'line' } });
  await expectLastPriceDrawings(page, LINE_ONLY);

  const labelBox: SubmenuBox = { submenu: LABELS_ROW_LABEL, box: LAST_PRICE_LABEL_BOX_LABEL, checked: false };
  await flipSubmenuBox(page, labelBox);
  await expectLastPriceDrawings(page, LINE_AND_LABEL);

  await flipSubmenuBox(page, { ...labelBox, checked: true });
  await expectLastPriceDrawings(page, LINE_ONLY);
  expectNoErrors(collected);
});
