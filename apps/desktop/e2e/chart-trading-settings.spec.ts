import { expect, test, type Locator, type Page } from '@playwright/test';

import { MINUS_SIGN } from '../src/shared/format';
import { canvasPaints, clearCanvasPaints, recordCanvasText } from './helpers/canvasText';
import { openChartSettingsTab } from './helpers/chartSettingsDialog';
import { openChart } from './helpers/openChart';
import { openTradePanel } from './helpers/panel';
import { chooseOption } from './helpers/select';
import { brokerSymbolFixture, gotoWithStub } from './helpers/tauriStub';
import { tradingPortfolio } from './helpers/tradingPortfolio';

const EURUSD = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar', {
  digits: 4,
  tickSize: '0.0001',
  pointSize: '0.0001',
  tickValueProfit: '10.0000',
  tickValueLoss: '10.0000',
});

const POSITIONS_AND_ORDERS = 'Positions and orders';
const PROFIT_AND_LOSS = 'Profit and loss value';
const TRADING_CONTROLS = 'Trading controls';
const POSITIONS = 'Positions';
const BRACKETS = 'Brackets';
const EXTENDED_PRICE_LINES = 'Extended price lines across the entire chart width';
const ALIGNMENT = 'Order and position alignment';

/** The switches of the Trading tab's Appearance section. */
const APPEARANCE_SWITCHES = [POSITIONS_AND_ORDERS, PROFIT_AND_LOSS, POSITIONS, BRACKETS, EXTENDED_PRICE_LINES];

/** The choices of the Appearance section, which Positions and Brackets share a name with. */
const APPEARANCE_CHOICES = [TRADING_CONTROLS, POSITIONS, BRACKETS, ALIGNMENT];

const MOUSE_OVER = 'Visible on mouse over';

const PNL_LABEL = 'P&L';
/** The position's volume text, which stays on the label with its P&L amount switched off. */
const VOLUME_TEXT = /0\.10? units/;

/** The id the chart groups the stubbed position's marks under. */
const POSITION_GROUP_ID = '885001';

/** The exits the staged draft test types: one whole point-size step either side of the stub's 1.0850 ask. */
const DRAFT_STOP_LOSS = '1.0840';
const DRAFT_TAKE_PROFIT = '1.0860';
/** The rows a staged draft paints: its entry and both exits. */
const DRAFT_ROWS = 3;

/** One trading mark the chart paints, in chart CSS pixels. */
type MarkPoint = { x: number; y: number };

/** One painted label row: the group and level it belongs to, and the box it fills. */
type LabelMark = MarkPoint & { id: string; level: string; w: number; h: number };

/** What the chart paints for the positions and orders of the stubbed portfolio. */
type ChartTrading = {
  labels: LabelMark[];
  positionLines: MarkPoint[];
  orderLines: MarkPoint[];
  slLines: MarkPoint[];
  tpLines: MarkPoint[];
  posCloses: MarkPoint[];
  posPartials: MarkPoint[];
  orderCancels: MarkPoint[];
  slClears: MarkPoint[];
  tpClears: MarkPoint[];
  displayOptions: { extendedPriceLines: boolean };
  hoveredGroupId: string | null;
};

/** The hook the stubbed widget mounts for a test, which reports what the chart paints. */
type StagedWindow = {
  __stagedWidgetTest: { realTrading: () => ChartTrading; geometry: () => DraftGeometry };
};

/** A painted box in chart CSS pixels. */
type Box = { x: number; y: number; w: number; h: number };

/** One row the staged draft paints: the line it belongs to, and the box the row occupies. */
type DraftRow = { id: string; level: 'entry' | 'sl' | 'tp'; lineY: number; box: Box };

/** What the chart paints of a staged draft. */
type DraftGeometry = { staged: boolean; labels: DraftRow[] };

/** The x of the position's label and of the close button resting on it. */
type LabelXs = { label: number; close: number };

/** The settings dialog the chart opens. */
function settingsDialog(page: Page): Locator {
  return page.getByRole('dialog');
}

/** A Trading tab switch, which the Positions and Brackets choices share a name with. */
function appearanceSwitch(dialog: Locator, name: string): Locator {
  return dialog.getByRole('checkbox', { name, exact: true });
}

/** A Trading tab choice, which draws as a button carrying the combobox role. */
function appearanceChoice(dialog: Locator, name: string): Locator {
  return dialog.getByRole('button', { name, exact: true });
}

/** The canvas the chart paints the trading marks on. */
function chartCanvas(page: Page): Locator {
  return page.locator('canvas').first();
}

/** Opens the chart on a stubbed EURUSD holding one open position and one pending order. */
async function openStubbedChart(page: Page): Promise<void> {
  await gotoWithStub(page, {
    responses: { get_portfolio_snapshot: tradingPortfolio, get_instrument_snapshot: EURUSD },
  });
  await openChart(page);
}

/** Opens the stubbed chart with the settings dialog on its Trading tab. */
async function openTradingTab(page: Page): Promise<void> {
  await openStubbedChart(page);
  await openChartSettingsTab(page, 'Trading');
}

/** What the chart paints for the positions and orders right now. */
function readTrading(page: Page): Promise<ChartTrading> {
  return page.evaluate(() => (window as unknown as StagedWindow).__stagedWidgetTest.realTrading());
}

/** What the chart paints of the staged draft right now. */
function readDraft(page: Page): Promise<DraftGeometry> {
  return page.evaluate(() => (window as unknown as StagedWindow).__stagedWidgetTest.geometry());
}

/** The x of the topmost draft row's box, which the alignment setting moves. */
async function topRowX(page: Page): Promise<number> {
  const [top] = (await readDraft(page)).labels;

  if (!top) {
    throw new Error('the chart paints no draft row');
  }

  return top.box.x;
}

/**
 * Opens the chart on a stubbed EURUSD whose portfolio is empty, so the only trading rows
 * on the pane are the staged draft's.
 */
async function openDraftChart(page: Page): Promise<void> {
  await gotoWithStub(page, { responses: { get_instrument_snapshot: EURUSD } });
  await openChart(page);
}

/** Stages a market buy with both exits typed, and waits until the chart paints its entry and exits. */
async function stageDraft(page: Page): Promise<void> {
  await openTradePanel(page);
  await page.locator('section.order-ticket .ticket-quote-side.buy').click();
  await page.getByLabel('Take profit enabled').check();
  await page.getByLabel('Take profit price').fill(DRAFT_TAKE_PROFIT);
  await page.getByLabel('Stop loss enabled').check();
  await page.getByLabel('Stop loss price').fill(DRAFT_STOP_LOSS);
  await expect
    .poll(async () => {
      const geometry = await readDraft(page);
      return geometry.staged && geometry.labels.length === DRAFT_ROWS;
    })
    .toBe(true);
}

/** How many marks the chart paints for its positions and orders. */
function markCounts(trading: ChartTrading): Record<string, number> {
  return {
    labels: trading.labels.length,
    positionLines: trading.positionLines.length,
    orderLines: trading.orderLines.length,
    slLines: trading.slLines.length,
    tpLines: trading.tpLines.length,
    posCloses: trading.posCloses.length,
    orderCancels: trading.orderCancels.length,
  };
}

const NO_MARKS = {
  labels: 0,
  positionLines: 0,
  orderLines: 0,
  slLines: 0,
  tpLines: 0,
  posCloses: 0,
  orderCancels: 0,
};

/** How many of the buttons that rest on the marks the chart paints. */
function controlCounts(trading: ChartTrading): Record<string, number> {
  return {
    posCloses: trading.posCloses.length,
    orderCancels: trading.orderCancels.length,
    slClears: trading.slClears.length,
    tpClears: trading.tpClears.length,
  };
}

const NO_CONTROLS = { posCloses: 0, orderCancels: 0, slClears: 0, tpClears: 0 };

/** The first mark of a list, which the stubbed portfolio always paints one of. */
function firstPoint(points: MarkPoint[]): MarkPoint {
  const [first] = points;

  if (!first) {
    throw new Error('the chart paints no such trading mark');
  }

  return first;
}

/** The position's entry label mark, beside which the mouse over setting reveals the ✕ chip. */
function positionEntryLabel(trading: ChartTrading): LabelMark {
  const row = trading.labels.find((mark) => mark.id === POSITION_GROUP_ID && mark.level === 'entry');

  if (!row) {
    throw new Error('the chart paints no entry label for the position');
  }

  return row;
}

/** Where the position's label and its close button stand right now. */
async function labelXs(page: Page): Promise<LabelXs> {
  const trading = await readTrading(page);
  return { label: firstPoint(trading.labels).x, close: firstPoint(trading.posCloses).x };
}

/** Rests the pointer on the position's line, half way across the chart. */
async function hoverPosition(page: Page): Promise<void> {
  const line = firstPoint((await readTrading(page)).positionLines);
  const box = await chartCanvas(page).boundingBox();

  if (!box) {
    throw new Error('the chart canvas has no box to hover inside');
  }

  await page.mouse.move(box.x + box.width / 2, line.y);
}

/** Chooses an alignment and waits for the label and its button to stand right of the previous ones. */
async function moveAlignment(page: Page, dialog: Locator, option: string, previous: LabelXs): Promise<LabelXs> {
  await chooseOption(appearanceChoice(dialog, ALIGNMENT), option);
  await expect.poll(async () => (await labelXs(page)).label).toBeGreaterThan(previous.label);

  const moved = await labelXs(page);
  expect(moved.close).toBeGreaterThan(previous.close);

  return moved;
}

/** Whether a painted frame holds the given text or matches the given pattern. */
function frameHolds(frame: string, text: string | RegExp): boolean {
  return typeof text === 'string' ? frame.includes(text) : text.test(frame);
}

/** Waits until the painted text holds every wanted text and none of the unwanted ones. */
async function expectPaintedFrame(
  page: Page,
  wanted: ReadonlyArray<string | RegExp>,
  unwanted: string[] = [],
): Promise<void> {
  await expect
    .poll(async () => {
      const frame = (await canvasPaints(page)).map((paint) => paint.text).join(' ');
      const holdsWanted = wanted.every((text) => frameHolds(frame, text));
      return holdsWanted && unwanted.every((text) => !frameHolds(frame, text));
    })
    .toBe(true);
}

/** Turns the trading controls into mouse over ones from the Trading tab, and closes the dialog on them. */
async function enableHoverControls(page: Page): Promise<void> {
  await openChartSettingsTab(page, 'Trading');
  const dialog = settingsDialog(page);
  await chooseOption(appearanceChoice(dialog, TRADING_CONTROLS), MOUSE_OVER);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
}

/** Switches the brackets to points and waits for the chart to paint both exits in points. */
async function expectBracketPoints(page: Page, dialog: Locator): Promise<void> {
  await clearCanvasPaints(page);
  await chooseOption(appearanceChoice(dialog, BRACKETS), 'Points');
  await expectPaintedFrame(page, [`${MINUS_SIGN}10 pts`, '+10 pts']);
}

test('the Trading tab lists the appearance controls it holds', async ({ page }) => {
  await openTradingTab(page);
  const dialog = settingsDialog(page);

  await expect(dialog.getByText('Appearance', { exact: true })).toBeVisible();
  for (const name of APPEARANCE_SWITCHES) {
    await expect(appearanceSwitch(dialog, name)).toBeVisible();
  }
  for (const name of APPEARANCE_CHOICES) {
    await expect(appearanceChoice(dialog, name)).toBeVisible();
  }
});

test('the Trading tab holds back the controls a switch turned off no longer needs', async ({ page }) => {
  await openTradingTab(page);
  const dialog = settingsDialog(page);

  await appearanceSwitch(dialog, POSITIONS_AND_ORDERS).uncheck();
  await expect(appearanceChoice(dialog, TRADING_CONTROLS)).toBeHidden();

  await appearanceSwitch(dialog, POSITIONS_AND_ORDERS).check();
  await appearanceSwitch(dialog, PROFIT_AND_LOSS).uncheck();
  for (const name of [POSITIONS, BRACKETS]) {
    await expect(appearanceSwitch(dialog, name)).toBeHidden();
    await expect(appearanceChoice(dialog, name)).toBeHidden();
  }
});

test('Cancel puts back the trading marks the Trading tab previewed away', async ({ page }) => {
  await openTradingTab(page);
  await appearanceSwitch(settingsDialog(page), POSITIONS_AND_ORDERS).uncheck();
  await settingsDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(settingsDialog(page)).toHaveCount(0);

  await expect.poll(async () => markCounts(await readTrading(page)).labels).toBeGreaterThan(0);

  await openChartSettingsTab(page, 'Trading');
  await expect(appearanceSwitch(settingsDialog(page), POSITIONS_AND_ORDERS)).toBeChecked();
});

test('unchecking Positions and orders clears every position and order mark', async ({ page }) => {
  await openTradingTab(page);
  const dialog = settingsDialog(page);
  const positionsAndOrders = appearanceSwitch(dialog, POSITIONS_AND_ORDERS);

  await expect.poll(async () => markCounts(await readTrading(page)).labels).toBeGreaterThan(0);
  const shown = markCounts(await readTrading(page));

  await positionsAndOrders.uncheck();
  await expect.poll(async () => markCounts(await readTrading(page))).toEqual(NO_MARKS);

  await positionsAndOrders.check();
  await expect.poll(async () => markCounts(await readTrading(page))).toEqual(shown);
});

test('Visible on mouse over keeps the trading controls under the pointer only', async ({ page }) => {
  await openStubbedChart(page);
  await enableHoverControls(page);
  await expect.poll(async () => controlCounts(await readTrading(page))).toEqual(NO_CONTROLS);

  const resting = positionEntryLabel(await readTrading(page));
  await hoverPosition(page);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBe(POSITION_GROUP_ID);
  await expect.poll(async () => controlCounts(await readTrading(page)).posCloses).toBeGreaterThan(0);

  // Left-aligned hover chips expand rightward so the handle stays anchored at the left inset.
  const revealed = positionEntryLabel(await readTrading(page));
  expect(revealed.x).toBe(resting.x);
  expect(revealed.x + revealed.w).toBeGreaterThan(resting.x + resting.w);

  await page.mouse.move(0, 0);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBeNull();
  await expect.poll(async () => controlCounts(await readTrading(page))).toEqual(NO_CONTROLS);

  await openChartSettingsTab(page, 'Trading');
  const rightDialog = settingsDialog(page);
  await chooseOption(appearanceChoice(rightDialog, ALIGNMENT), 'Right');
  await rightDialog.getByRole('button', { name: 'OK' }).click();
  await expect(rightDialog).toHaveCount(0);

  const restingRight = positionEntryLabel(await readTrading(page));
  const canvasBox = (await chartCanvas(page).boundingBox())!;
  const leftInset = resting.x - canvasBox.x;
  const rightInset = canvasBox.x + canvasBox.width - (restingRight.x + restingRight.w);
  expect(Math.abs(rightInset - leftInset)).toBeLessThanOrEqual(1);

  await hoverPosition(page);
  await expect.poll(async () => controlCounts(await readTrading(page)).posCloses).toBeGreaterThan(0);
  const revealedRight = positionEntryLabel(await readTrading(page));
  expect(revealedRight.x + revealedRight.w).toBe(restingRight.x + restingRight.w);
  expect(revealedRight.x).toBeLessThan(restingRight.x);
});

test('switching Profit and loss value off drops the amount but keeps the position text', async ({ page }) => {
  await recordCanvasText(page);
  await openTradingTab(page);

  await clearCanvasPaints(page);
  await appearanceSwitch(settingsDialog(page), PROFIT_AND_LOSS).uncheck();
  await expectPaintedFrame(page, [VOLUME_TEXT], [PNL_LABEL]);
});

test('the Positions and Brackets choices paint the amount in points and in percent', async ({ page }) => {
  await recordCanvasText(page);
  await openTradingTab(page);
  const dialog = settingsDialog(page);

  await clearCanvasPaints(page);
  await chooseOption(appearanceChoice(dialog, POSITIONS), 'Points');
  await expectPaintedFrame(page, ['+2 pts']);

  await clearCanvasPaints(page);
  await chooseOption(appearanceChoice(dialog, POSITIONS), 'Percent');
  await expectPaintedFrame(page, ['+0.02%']);

  await expectBracketPoints(page, dialog);
});

test('the alignment moves the position label and its close button rightward', async ({ page }) => {
  await openTradingTab(page);
  const dialog = settingsDialog(page);

  const left = await labelXs(page);
  const center = await moveAlignment(page, dialog, 'Center', left);
  await moveAlignment(page, dialog, 'Right', center);
});

test('OK keeps the alignment and the extended price lines the Trading tab set', async ({ page }) => {
  await openTradingTab(page);
  const dialog = settingsDialog(page);

  await chooseOption(appearanceChoice(dialog, ALIGNMENT), 'Right');
  await appearanceSwitch(dialog, EXTENDED_PRICE_LINES).uncheck();
  await expect.poll(async () => (await readTrading(page)).displayOptions.extendedPriceLines).toBe(false);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);

  await openChartSettingsTab(page, 'Trading');
  const reopened = settingsDialog(page);
  await expect(appearanceChoice(reopened, ALIGNMENT)).toHaveText('Right');
  await expect(appearanceSwitch(reopened, EXTENDED_PRICE_LINES)).not.toBeChecked();
});

test('the Trading tab moves the staged draft rows right and paints their brackets in points', async ({ page }) => {
  await recordCanvasText(page);
  await openDraftChart(page);
  await stageDraft(page);
  const left = await topRowX(page);

  // The draft's rows obey the same Appearance settings as the live position and order rows.
  const dialog = await openChartSettingsTab(page, 'Trading');
  await chooseOption(appearanceChoice(dialog, ALIGNMENT), 'Right');
  await expect.poll(async () => topRowX(page)).toBeGreaterThan(left);

  await expectBracketPoints(page, dialog);
});

test('Visible on mouse over keeps hover active across the gap to a floating SL handle', async ({ page }) => {
  await gotoWithStub(page, {
    responses: {
      get_instrument_snapshot: EURUSD,
      get_portfolio_snapshot: {
        ...tradingPortfolio,
        positions: [{ ...tradingPortfolio.positions[0], stopLoss: undefined }],
        orders: [],
      },
    },
  });
  await openChart(page);
  await enableHoverControls(page);

  await hoverPosition(page);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBe(POSITION_GROUP_ID);

  const revealed = await readTrading(page);
  const entry = positionEntryLabel(revealed);
  const sl = revealed.labels.find((mark) => mark.id === POSITION_GROUP_ID && mark.level === 'sl');
  expect(sl).toBeDefined();

  // The labels report page coordinates, so the gap midpoint needs no canvas offset.
  await page.mouse.move(sl!.x + sl!.w / 2, (entry.y + entry.h + sl!.y) / 2);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBe(POSITION_GROUP_ID);
  expect((await readTrading(page)).labels.some((m) => m.id === POSITION_GROUP_ID && m.level === 'sl')).toBe(true);

  await page.mouse.move(sl!.x + sl!.w / 2, sl!.y + sl!.h / 2);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBe(POSITION_GROUP_ID);

  await page.mouse.move(0, 0);
  await expect.poll(async () => (await readTrading(page)).hoveredGroupId).toBeNull();
});
