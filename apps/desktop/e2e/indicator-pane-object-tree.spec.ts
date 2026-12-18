import { expect, test, type Locator, type Page } from '@playwright/test';
import { REMOVE_INDICATOR_LABEL } from '../src/features/chart/engine/legend/indicatorLegendLabels';
import { chartDrawings, drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { PRICE_PANE_GROUP, openObjectTree, paneGroup } from './helpers/indicatorObjectTree';
import { openChart } from './helpers/openChart';
import { failOnPageNoise } from './helpers/pageNoise';
import { savedProfile } from './helpers/savedProfile';
import { EURUSD_CHART } from './helpers/savedIndicators';
import { gotoWithStub } from './helpers/tauriStub';

failOnPageNoise();

const SAVED_RSI = { instanceId: 'rsi-1', definitionId: 'rsi', settings: {} };
const RSI_PANE_GROUP = 'Pane 2';
const ROW_SELECTOR = 'li.object-tree-row';
const DRAWING_ROW_NAME = 'Horizontal line';
const DRAWINGS_LIST_NAME = 'Drawings and indicators';
const INDICATORS_LIST_NAME = 'Indicators';
const RSI_DRAWING_ID = 'rsi-pane-line';
const PRICE_DRAWING_ID = 'price-pane-line';
const ORPHAN_DRAWING_ID = 'orphan-pane-line';
/** What selecting a drawing turns the toolbar into, and the dialog its settings open as. */
const DRAWING_SETTINGS_BUTTON_NAME = 'Drawing settings';
const HORIZONTAL_LINE_DIALOG_NAME = 'Horizontal line settings';
const COORDINATES_TAB_NAME = 'Coordinates';
/** A price finer than the RSI pane's two decimals can show, and the text that pane reads it at. */
const FINE_PRICE = '50.123456';
const RSI_PANE_PRICE_TEXT = '50.12';

interface HorizontalLineSeed {
  readonly id: string;
  readonly zOrder: number;
  readonly price: string;
  /** Left out for a price-pane line. */
  readonly paneId?: string;
}

/** The bar the seeded records sit on: the first anchor of the range profile the drawing specs seed. */
function anchorTimeMs(): number {
  const anchor = savedProfile('anchor', { locked: false, visible: true }).points.at(0);
  if (anchor === undefined) {
    throw new Error('The seeded profile carries no anchor point');
  }
  return anchor.timeMs;
}

const ANCHOR_TIME_MS = anchorTimeMs();

/** One horizontal line in the shape the stub's backend holds it; a price-pane line carries no paneId. */
function savedHorizontalLine({ id, zOrder, price, paneId }: HorizontalLineSeed) {
  const placement: { paneId?: string } = {};
  if (paneId !== undefined) {
    placement.paneId = paneId;
  }
  return {
    ...placement,
    id,
    toolId: 'horizontalLine',
    locked: false,
    visible: true,
    belowBars: false,
    zOrder,
    settings: {},
    points: [{ timeMs: ANCHOR_TIME_MS, price }],
  };
}

async function bootWithDrawings(page: Page, records: readonly Record<string, unknown>[]): Promise<void> {
  await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { indicators: [SAVED_RSI] } },
    chartDrawings: { [EURUSD_CHART]: [...records] },
  });
  await openChart(page);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(records.length);
  await openObjectTree(page);
}

function paneRows(page: Page, group: string): Locator {
  return paneGroup(page, group).locator(ROW_SELECTOR);
}

function drawingRowSelector(drawingId: string): string {
  return `${ROW_SELECTOR}[data-drawing-id="${drawingId}"]`;
}

/** The row a pane group paints for a drawing. */
function drawingRow(page: Page, group: string, drawingId: string): Locator {
  return paneGroup(page, group).locator(drawingRowSelector(drawingId));
}

/** The row painted for a drawing anywhere in the tree, in whichever pane lists it. */
function drawingRowAnywhere(page: Page, drawingId: string): Locator {
  return page.locator(drawingRowSelector(drawingId));
}

function indicatorRow(page: Page, group: string, instanceId: string): Locator {
  return paneGroup(page, group).locator(`${ROW_SELECTOR}[data-instance-id="${instanceId}"]`);
}

/** The list a pane group paints its rows in, named for what it holds. */
function groupList(page: Page, group: string, name: string): Locator {
  return paneGroup(page, group).getByRole('list', { name });
}

function drawingNameButton(page: Page, group: string, drawingId: string): Locator {
  return drawingRow(page, group, drawingId).getByRole('button', { name: DRAWING_ROW_NAME, exact: true });
}

async function savedZOrder(page: Page, drawingId: string): Promise<number> {
  const records = await savedDrawings(page);
  const record = records.find((candidate) => candidate.id === drawingId);
  if (record === undefined) {
    throw new Error(`The backend holds no drawing ${drawingId}`);
  }
  return Number(record.zOrder);
}

async function savedDrawingIds(page: Page): Promise<string[]> {
  const records = await savedDrawings(page);
  return records.map((record) => String(record.id));
}

/** Opens the settings dialog of the selected drawing and shows its coordinates tab. */
async function openDrawingCoordinates(page: Page): Promise<void> {
  await drawingToolbar(page).getByRole('button', { name: DRAWING_SETTINGS_BUTTON_NAME, exact: true }).click();
  const settings = page.getByRole('dialog', { name: HORIZONTAL_LINE_DIALOG_NAME });
  await settings.getByRole('tab', { name: COORDINATES_TAB_NAME, exact: true }).click();
}

const RSI_PANE_LINE = savedHorizontalLine({
  id: RSI_DRAWING_ID,
  zOrder: 1024,
  price: '50',
  paneId: SAVED_RSI.instanceId,
});

const PRICE_PANE_LINE = savedHorizontalLine({ id: PRICE_DRAWING_ID, zOrder: 2048, price: '1.08' });

const ORPHAN_PANE_LINE = savedHorizontalLine({
  id: ORPHAN_DRAWING_ID,
  zOrder: 3072,
  price: '1.08',
  paneId: 'gone-1',
});

test("a pane's drawings are listed with its indicator, not on the price pane", async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE, ORPHAN_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  await expect(rsiRows).toHaveCount(2);
  await expect(rsiRows.nth(0)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(groupList(page, RSI_PANE_GROUP, DRAWINGS_LIST_NAME)).toBeVisible();
  const pricePane = paneGroup(page, PRICE_PANE_GROUP);
  await expect(pricePane.locator(drawingRowSelector(PRICE_DRAWING_ID))).toBeVisible();
  await expect(pricePane.locator(drawingRowSelector(RSI_DRAWING_ID))).toHaveCount(0);
  await expect(drawingRowAnywhere(page, ORPHAN_DRAWING_ID)).toHaveCount(0);
});

test("a drawing moved under the indicator's row paints behind its plots", async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  const nameButton = drawingNameButton(page, RSI_PANE_GROUP, RSI_DRAWING_ID);
  await nameButton.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(rsiRows.nth(0)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(nameButton).toBeFocused();
  await expect.poll(() => savedZOrder(page, RSI_DRAWING_ID)).toBeLessThan(0);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rsiRows.nth(0)).toHaveAttribute('data-drawing-id', RSI_DRAWING_ID);
  await expect(rsiRows.nth(1)).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect.poll(() => savedZOrder(page, RSI_DRAWING_ID)).toBeGreaterThan(0);
});

test('removing an indicator removes the drawings of its pane', async ({ page }) => {
  await bootWithDrawings(page, [RSI_PANE_LINE, PRICE_PANE_LINE]);
  const rsiIndicator = indicatorRow(page, RSI_PANE_GROUP, SAVED_RSI.instanceId);
  await rsiIndicator.hover();
  await rsiIndicator.getByRole('button', { name: REMOVE_INDICATOR_LABEL }).click();
  await expect.poll(() => savedDrawingIds(page)).toEqual([PRICE_DRAWING_ID]);
});

test('a pane without drawings lists its indicator alone', async ({ page }) => {
  await bootWithDrawings(page, [PRICE_PANE_LINE]);
  const rsiRows = paneRows(page, RSI_PANE_GROUP);
  await expect(rsiRows).toHaveCount(1);
  await expect(rsiRows.first()).toHaveAttribute('data-instance-id', SAVED_RSI.instanceId);
  await expect(groupList(page, RSI_PANE_GROUP, INDICATORS_LIST_NAME)).toBeVisible();
  expect(await rsiRows.first().getAttribute('draggable')).toBeNull();
});

const RSI_FINE_LINE = savedHorizontalLine({
  id: RSI_DRAWING_ID,
  zOrder: 1024,
  price: FINE_PRICE,
  paneId: SAVED_RSI.instanceId,
});

test('the coordinates of a drawing on an indicator pane read with the decimals of that pane', async ({ page }) => {
  await bootWithDrawings(page, [RSI_FINE_LINE]);
  await drawingNameButton(page, RSI_PANE_GROUP, RSI_DRAWING_ID).click();
  await openDrawingCoordinates(page);
  await expect(page.getByLabel('#1 price', { exact: true })).toHaveValue(RSI_PANE_PRICE_TEXT);
});

test('a drawing whose indicator is not on the chart stays saved', async ({ page }) => {
  await bootWithDrawings(page, [PRICE_PANE_LINE, ORPHAN_PANE_LINE]);
  const priceRow = drawingRow(page, PRICE_PANE_GROUP, PRICE_DRAWING_ID);
  await priceRow.hover();
  await priceRow.getByRole('button', { name: /^(Remove|Delete)/ }).click();
  await expect.poll(() => savedDrawingIds(page)).toEqual([ORPHAN_DRAWING_ID]);
});
