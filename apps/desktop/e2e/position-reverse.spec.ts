import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ChartDrawingRecord } from '../src/features/chart/engine/drawings/drawingRecord';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../src/features/tools/forecastMeasureRailGroup';
import { reversedPositionRecord } from '../src/features/tools/positions/reversePosition';
import { drawingToolbar, savedDrawings, selectedDrawing } from './helpers/drawingToolbarPage';
import {
  clickAnchors,
  placeDrawing,
  savedDrawingsSummary,
  savedSettings,
  type AnchorClick,
} from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { gotoWithStub } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

/**
 * The reverse command of the position tools: the pure turning of one position record into the other
 * side of the same trade, and the more-actions row that runs it on the plotted drawing.
 */

/** The ids the two position tools store their drawings under, and the rail label they are picked by. */
const LONG_POSITION_TOOL_ID = 'longPosition';
const SHORT_POSITION_TOOL_ID = 'shortPosition';
const LONG_POSITION_LABEL = 'Long position';

/** The entry, the stop and the target of the long position the pure checks reverse. */
const ENTRY_PRICE = '1.1000';
const STOP_PRICE = '1.0950';
const TARGET_PRICE = '1.1150';

/** The times the anchors of the pure checks sit at, three minutes apart. */
const ENTRY_TIME_MS = 1_700_000_000_000;
const RIGHT_EDGE_TIME_MS = ENTRY_TIME_MS + 180_000;

/** Where a position keeps its levels among its anchors: the stop third, the target fourth. */
const STOP_POINT = 2;
const TARGET_POINT = 3;

/** How many anchors a position is stored with: its entry, its right edge, its stop and its target. */
const POSITION_ANCHOR_COUNT = 4;

/** A long position as the pure checks store it, with every field a reversal must leave alone. */
const LONG_POSITION_RECORD: ChartDrawingRecord = {
  id: 'position-1',
  toolId: LONG_POSITION_TOOL_ID,
  locked: false,
  visible: true,
  belowBars: false,
  zOrder: 2,
  timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
  paneId: 'pane-1',
  settings: { 'line.width': 2 },
  points: [
    { timeMs: ENTRY_TIME_MS, price: ENTRY_PRICE },
    { timeMs: RIGHT_EDGE_TIME_MS, price: ENTRY_PRICE },
    { timeMs: ENTRY_TIME_MS, price: STOP_PRICE },
    { timeMs: ENTRY_TIME_MS, price: TARGET_PRICE },
  ],
};

/** The one press a position places with, over a bar in the middle of the stub's ten-bar window. */
const POSITION_ANCHORS: readonly AnchorClick[] = [[4, 0.5]];

/** The two anchors of a trendline, four bars apart, low left and high right. */
const TRENDLINE_ANCHORS: readonly AnchorClick[] = [
  [3, 0.3],
  [7, 0.7],
];

/** The rail group both position tools sit under, the way their plugins name it to the rail. */
const POSITION_RAIL_GROUP = forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting);

/** The chart host the desk renders once its data has arrived. */
const CHART_HOST = '.chart-host';

/** The labels the toolbar buttons and the more-actions rows of the browser cases are found by. */
const MORE_ACTIONS_LABEL = 'More actions';
const REVERSE_LABEL = 'Reverse';
const BRING_TO_FRONT_LABEL = 'Bring to front';
const LOCK_DRAWING_LABEL = 'Lock drawing';
const CLONE_LABEL = 'Clone';

/** How many rows the more-actions menu of a position lists: its own command, four paint orders, the copy. */
const POSITION_MENU_ROW_COUNT = 6;

/** How many drawings the plot holds once the position on it has been copied. */
const CLONED_DRAWING_COUNT = 2;

/** The long position record with its entry, its stop and its target replaced, for the checks of other levels. */
function recordWithPrices(entryPrice: string, stopPrice: string, targetPrice: string): ChartDrawingRecord {
  const prices: readonly string[] = [entryPrice, entryPrice, stopPrice, targetPrice];
  return {
    ...LONG_POSITION_RECORD,
    points: LONG_POSITION_RECORD.points.map((point, index) => ({ ...point, price: prices[index] ?? point.price })),
  };
}

/** Reverses a record the checks expect to turn, failing loudly while the position cannot be turned. */
function reversedOrThrow(record: ChartDrawingRecord, targetToolId: string): ChartDrawingRecord {
  const reversed = reversedPositionRecord(record, targetToolId);
  if (reversed === undefined) {
    throw new Error(`The ${record.toolId} position reverses into a ${targetToolId} one.`);
  }
  return reversed;
}

test('reversing a long position keeps its levels on the other side of its entry', () => {
  const reversed = reversedOrThrow(LONG_POSITION_RECORD, SHORT_POSITION_TOOL_ID);
  expect(reversed.toolId).toBe(SHORT_POSITION_TOOL_ID);
  expect(reversed.points[STOP_POINT]?.price).toBe('1.1050');
  expect(reversed.points[TARGET_POINT]?.price).toBe('1.0850');
});

test('a reversed position reversed again is the record it started from', () => {
  const reversed = reversedOrThrow(LONG_POSITION_RECORD, SHORT_POSITION_TOOL_ID);
  expect(reversedOrThrow(reversed, LONG_POSITION_TOOL_ID)).toEqual(LONG_POSITION_RECORD);
});

test('a reversed position keeps every field but its tool and its two levels', () => {
  const reversed = reversedOrThrow(LONG_POSITION_RECORD, SHORT_POSITION_TOOL_ID);
  expect(reversed).toEqual({
    ...LONG_POSITION_RECORD,
    toolId: SHORT_POSITION_TOOL_ID,
    points: [
      LONG_POSITION_RECORD.points[0],
      LONG_POSITION_RECORD.points[1],
      { timeMs: ENTRY_TIME_MS, price: '1.1050' },
      { timeMs: ENTRY_TIME_MS, price: '1.0850' },
    ],
  });
});

test('a reversed level is written with the decimals its prices have, never binary noise', () => {
  const reversed = reversedOrThrow(recordWithPrices('1.1', '1.095', '1.115'), SHORT_POSITION_TOOL_ID);
  expect(reversed.points[STOP_POINT]?.price).toBe('1.105');
  expect(reversed.points[TARGET_POINT]?.price).toBe('1.085');
});

test('a position whose reversed level would fall to zero or below cannot be reversed', () => {
  const targetAtZero = recordWithPrices(ENTRY_PRICE, STOP_PRICE, '2.2000');
  const targetBelowZero = recordWithPrices(ENTRY_PRICE, STOP_PRICE, '2.5000');
  expect(reversedPositionRecord(targetAtZero, SHORT_POSITION_TOOL_ID)).toBeUndefined();
  expect(reversedPositionRecord(targetBelowZero, SHORT_POSITION_TOOL_ID)).toBeUndefined();
});

/** Opens the desk on the stub's chart, the surface every browser case here draws on. */
async function openChart(page: Page): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await expect(page.locator(CHART_HOST)).toBeVisible();
}

/** Picks a position tool from the rail, clicks the press that places it and waits for its toolbar. */
async function placePosition(page: Page, label: string): Promise<void> {
  await pickRailTool(page, POSITION_RAIL_GROUP, label);
  await clickAnchors(page, POSITION_ANCHORS);
  await expect(drawingToolbar(page)).toBeVisible();
}

/** Places a long position and locks it, the state the locked-drawing cases open the menu on. */
async function placeLockedLongPosition(page: Page): Promise<void> {
  await placePosition(page, LONG_POSITION_LABEL);
  await drawingToolbar(page).getByRole('button', { name: LOCK_DRAWING_LABEL }).click();
}

/** The toolbar button that opens the menu of the drawing's own commands and its paint order. */
function moreActionsButton(page: Page): Locator {
  return drawingToolbar(page).getByRole('button', { name: MORE_ACTIONS_LABEL });
}

/** One command row of the more-actions menu, by the label it carries. */
function moreActionsRow(page: Page, label: string): Locator {
  return page.getByRole('menuitem', { name: label, exact: true });
}

/** Opens the more-actions menu and presses one of its rows. */
async function chooseMoreAction(page: Page, label: string): Promise<void> {
  await moreActionsButton(page).click();
  await moreActionsRow(page, label).click();
}

/** The drawings the stub's backend holds, failing loudly while it holds another number of them. */
async function onlySavedDrawing(page: Page): Promise<Record<string, unknown>> {
  const saved = await savedDrawings(page);
  const [record] = saved;
  if (record === undefined || saved.length !== 1) {
    throw new Error('The plot holds one saved drawing.');
  }
  return record;
}

test.describe('position reverse', () => {
  test('reverses a long position into a selected short one and undo turns it back', async ({ page }) => {
    await openChart(page);
    await placePosition(page, LONG_POSITION_LABEL);
    const placed = await onlySavedDrawing(page);
    expect(placed.toolId).toBe(LONG_POSITION_TOOL_ID);

    await chooseMoreAction(page, REVERSE_LABEL);

    const shortSummary = [{ toolId: SHORT_POSITION_TOOL_ID, anchors: POSITION_ANCHOR_COUNT }];
    await expect.poll(() => savedDrawingsSummary(page)).toEqual(shortSummary);
    const reversed = await onlySavedDrawing(page);
    expect(reversed.id).toBe(placed.id);
    expect(savedSettings(reversed)).toEqual(savedSettings(placed));
    await expect.poll(async () => (await selectedDrawing(page))?.drawingId).toBe(placed.id);
    expect((await selectedDrawing(page))?.toolId).toBe(SHORT_POSITION_TOOL_ID);

    await page.locator(CHART_HOST).focus();
    await page.keyboard.press('Control+z');
    const longSummary = [{ toolId: LONG_POSITION_TOOL_ID, anchors: POSITION_ANCHOR_COUNT }];
    await expect.poll(() => savedDrawingsSummary(page)).toEqual(longSummary);
  });

  test('a locked position lists its reverse row above the paint order and disables it', async ({ page }) => {
    await openChart(page);
    await placeLockedLongPosition(page);
    await moreActionsButton(page).click();

    const rows = page.getByRole('menuitem');
    await expect(rows).toHaveCount(POSITION_MENU_ROW_COUNT);
    await expect(rows.first()).toHaveText(REVERSE_LABEL);
    await expect(rows.nth(1)).toHaveText(BRING_TO_FRONT_LABEL);
    await expect(moreActionsRow(page, REVERSE_LABEL)).toBeDisabled();
  });

  test('a locked position keeps its paint order and copy, which takes the first focus', async ({ page }) => {
    await openChart(page);
    await placeLockedLongPosition(page);
    await moreActionsButton(page).click();

    await expect(moreActionsRow(page, REVERSE_LABEL)).toBeDisabled();
    await expect(moreActionsRow(page, BRING_TO_FRONT_LABEL)).toBeEnabled();
    await expect(moreActionsRow(page, CLONE_LABEL)).toBeEnabled();
    await expect(moreActionsRow(page, BRING_TO_FRONT_LABEL)).toBeFocused();

    await page.keyboard.press('ArrowUp');
    await expect(moreActionsRow(page, CLONE_LABEL)).toBeFocused();

    await page.keyboard.press('ArrowDown');
    await expect(moreActionsRow(page, BRING_TO_FRONT_LABEL)).toBeFocused();

    await moreActionsRow(page, CLONE_LABEL).click();

    await expect.poll(async () => (await savedDrawings(page)).length).toBe(CLONED_DRAWING_COUNT);
  });

  test('a trendline has no reverse row', async ({ page }) => {
    await openChart(page);
    await placeDrawing(page, 'Trendline', TRENDLINE_ANCHORS);

    await moreActionsButton(page).click();

    await expect(moreActionsRow(page, REVERSE_LABEL)).toHaveCount(0);
    await expect(moreActionsRow(page, BRING_TO_FRONT_LABEL)).toBeVisible();
  });
});
