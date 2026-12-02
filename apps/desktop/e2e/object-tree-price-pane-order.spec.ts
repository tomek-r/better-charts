import { expect, test, type Locator, type Page } from '@playwright/test';
import { readSavedIndicators, type SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import {
  BRING_TO_FRONT_LABEL,
  MORE_ACTIONS_LABEL,
  SEND_BACKWARD_LABEL,
} from '../src/features/tools/drawingToolbar/drawingCommandLabels';
import { chartDrawings, drawingToolbar, savedDrawings, selectedDrawing } from './helpers/drawingToolbarPage';
import { PRICE_PANE_GROUP, openObjectTree, paneGroup } from './helpers/indicatorObjectTree';
import { seriesOrderOf } from './helpers/indicatorOrder';
import { openChart } from './helpers/openChart';
import { failOnPageNoise } from './helpers/pageNoise';
import { savedProfile } from './helpers/savedProfile';
import { EURUSD_CHART, openWithSavedIndicators, storedIndicators } from './helpers/savedIndicators';
import { placeDrawing, type AnchorClick } from './helpers/drawingToolsPage';
import { gotoWithStub } from './helpers/tauriStub';

failOnPageNoise();

/**
 * The price pane holds one order, so moving a drawing's row past an indicator's row moves the drawing on the chart:
 * before, the drawings and the indicators kept two separate orders, and a move of one row past the other kind
 * changed nothing the user could see. The move renumbers the heights of both of them, and the chart paints the rows
 * in exactly the order the tree then lists.
 */

/** The saved indicator these cases seed, and the seeded profile the tree lists in the same price pane. */
const EMA_INSTANCE_ID = 'ema-1';
const SAVED_EMA_9: SavedIndicator = { instanceId: EMA_INSTANCE_ID, definitionId: 'ema', settings: {} };
const PROFILE_DRAWING_ID = 'profile-1';
const EDITABLE_PROFILE = { locked: false, visible: true };

/** The name the seeded profile's row goes by, which its name button carries. */
const PROFILE_ROW_NAME = 'Fixed range volume profile';

/** The row attributes that name one row: a drawing by its id, an indicator by its instance id. */
const DRAWING_ID_ATTRIBUTE = 'data-drawing-id';
const INSTANCE_ID_ATTRIBUTE = 'data-instance-id';

/** The price pane's rows, in the order the tree lists them. */
function listedRows(page: Page): Locator {
  return paneGroup(page, PRICE_PANE_GROUP).locator('li.object-tree-row');
}

/** The name button of the seeded profile's row, which the row keys land on. */
function profileRowName(page: Page): Locator {
  return paneGroup(page, PRICE_PANE_GROUP)
    .locator(`[${DRAWING_ID_ATTRIBUTE}="${PROFILE_DRAWING_ID}"]`)
    .getByRole('button', { name: PROFILE_ROW_NAME, exact: true });
}

/** The index the price pane series that paints the drawing holds, which a greater index paints over. */
async function drawingSeriesOrder(page: Page, drawingId: string): Promise<number | null> {
  const hosts = await page.evaluate(() => window.__chartTest!.drawingHosts());
  return hosts.find((host) => host.drawingIds.includes(drawingId))?.seriesOrder ?? null;
}

/** Whether the chart paints the drawing's host series over the EMA's plots: they share the pane's one series order. */
async function paintsOverEma(page: Page, drawingId: string): Promise<boolean> {
  const [drawingOrder, emaOrder] = [
    await drawingSeriesOrder(page, drawingId),
    await seriesOrderOf(page, EMA_INSTANCE_ID),
  ];
  return drawingOrder !== null && emaOrder !== null && drawingOrder > emaOrder;
}

/** The height the drawing's stored record carries, which a move writes into the stub. */
async function storedHeight(page: Page, drawingId: string): Promise<number | null> {
  const record = (await savedDrawings(page)).find((stored) => stored.id === drawingId);
  return typeof record?.zOrder === 'number' ? record.zOrder : null;
}

/** The height the EMA's stored entry carries, which a row move writes into the chart's settings. */
async function emaStoredHeight(page: Page): Promise<number | null> {
  const saved = readSavedIndicators(await storedIndicators(page)) ?? [];
  return saved.find((indicator) => indicator.instanceId === EMA_INSTANCE_ID)?.zOrder ?? null;
}

/** Whether the saved heights put the drawing under the EMA and still over the bars. */
async function savedUnderEma(page: Page, drawingId: string): Promise<boolean> {
  const [drawing, ema] = [await storedHeight(page, drawingId), await emaStoredHeight(page)];
  return drawing !== null && ema !== null && drawing < ema && drawing > 0;
}

/** Whether the saved heights put the drawing over the EMA, which is over the bars. */
async function savedOverEma(page: Page, drawingId: string): Promise<boolean> {
  const [drawing, ema] = [await storedHeight(page, drawingId), await emaStoredHeight(page)];
  return drawing !== null && ema !== null && drawing > ema && ema > 0;
}

/** Boots the chart with the saved EMA and profile and opens the object tree drawer on their rows. */
async function openTreeWithEmaAndProfile(page: Page): Promise<void> {
  await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { indicators: [SAVED_EMA_9] } },
    chartDrawings: { [EURUSD_CHART]: [savedProfile(PROFILE_DRAWING_ID, EDITABLE_PROFILE)] },
  });
  await openChart(page);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(1);
  await openObjectTree(page);
}

test('a drawing row moved past an indicator row paints the drawing under it and back over it', async ({ page }) => {
  await openTreeWithEmaAndProfile(page);

  // The profile was saved before drawings had heights, so it paints a legacy step over the bars, above the EMA.
  await expect(listedRows(page).first()).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect(listedRows(page).nth(1)).toHaveAttribute(INSTANCE_ID_ATTRIBUTE, EMA_INSTANCE_ID);
  await expect.poll(() => paintsOverEma(page, PROFILE_DRAWING_ID)).toBe(true);

  const profileName = profileRowName(page);
  await profileName.focus();
  await page.keyboard.press('Alt+ArrowDown');

  await expect(listedRows(page).first()).toHaveAttribute(INSTANCE_ID_ATTRIBUTE, EMA_INSTANCE_ID);
  await expect(listedRows(page).nth(1)).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect(profileName).toBeFocused();
  await expect.poll(() => paintsOverEma(page, PROFILE_DRAWING_ID)).toBe(false);
  await expect.poll(() => savedUnderEma(page, PROFILE_DRAWING_ID)).toBe(true);

  await page.keyboard.press('Alt+ArrowUp');

  await expect(listedRows(page).first()).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect.poll(() => paintsOverEma(page, PROFILE_DRAWING_ID)).toBe(true);
  await expect.poll(() => savedOverEma(page, PROFILE_DRAWING_ID)).toBe(true);
});

/** The two anchors of the trend line the toolbar case places: bar slots and how far down the chart host. */
const TRENDLINE_ANCHORS: readonly AnchorClick[] = [
  [3, 0.3],
  [7, 0.6],
];

/** Picks one paint-order command from the selected drawing's More actions menu. */
async function pickDrawingVisualOrder(page: Page, label: string): Promise<void> {
  await drawingToolbar(page).getByRole('button', { name: MORE_ACTIONS_LABEL }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

test('a placed drawing paints over the indicators, and Send backward moves it under the one under it', async ({
  page,
}) => {
  await openWithSavedIndicators(page, [SAVED_EMA_9]);
  await placeDrawing(page, 'Trendline', TRENDLINE_ANCHORS);
  const placedId = (await selectedDrawing(page))?.drawingId ?? '';

  await expect.poll(() => paintsOverEma(page, placedId)).toBe(true);

  await pickDrawingVisualOrder(page, SEND_BACKWARD_LABEL);

  await expect.poll(() => paintsOverEma(page, placedId)).toBe(false);
  await expect.poll(() => savedUnderEma(page, placedId)).toBe(true);

  await pickDrawingVisualOrder(page, BRING_TO_FRONT_LABEL);

  await expect.poll(() => paintsOverEma(page, placedId)).toBe(true);
  await expect.poll(() => savedOverEma(page, placedId)).toBe(true);
});
