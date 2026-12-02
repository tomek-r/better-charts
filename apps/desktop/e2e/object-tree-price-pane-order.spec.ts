import { expect, test, type Locator, type Page } from '@playwright/test';
import { readSavedIndicators, type SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import { chartDrawings, savedDrawings } from './helpers/drawingToolbarPage';
import { PRICE_PANE_GROUP, openObjectTree, paneGroup } from './helpers/indicatorObjectTree';
import { seriesOrderOf } from './helpers/indicatorOrder';
import { openChart } from './helpers/openChart';
import { failOnPageNoise } from './helpers/pageNoise';
import { savedProfile } from './helpers/savedProfile';
import { EURUSD_CHART, storedIndicators } from './helpers/savedIndicators';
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

/** Whether the chart paints the profile's host series over the EMA's plots: they share the pane's one series order. */
async function profilePaintsOverEma(page: Page): Promise<boolean> {
  const [profileOrder, emaOrder] = [
    await drawingSeriesOrder(page, PROFILE_DRAWING_ID),
    await seriesOrderOf(page, EMA_INSTANCE_ID),
  ];
  return profileOrder !== null && emaOrder !== null && profileOrder > emaOrder;
}

/** The height the profile's stored record carries, which a row move writes into the stub. */
async function profileStoredHeight(page: Page): Promise<number | null> {
  const record = (await savedDrawings(page)).find((stored) => stored.id === PROFILE_DRAWING_ID);
  return typeof record?.zOrder === 'number' ? record.zOrder : null;
}

/** The height the EMA's stored entry carries, which a row move writes into the chart's settings. */
async function emaStoredHeight(page: Page): Promise<number | null> {
  const saved = readSavedIndicators(await storedIndicators(page)) ?? [];
  return saved.find((indicator) => indicator.instanceId === EMA_INSTANCE_ID)?.zOrder ?? null;
}

/** Whether the saved heights put the profile under the EMA and still over the bars. */
async function profileSavedUnderEma(page: Page): Promise<boolean> {
  const [profile, ema] = [await profileStoredHeight(page), await emaStoredHeight(page)];
  return profile !== null && ema !== null && profile < ema && profile > 0;
}

/** Whether the saved heights put the profile back over the EMA, which is over the bars. */
async function profileSavedOverEma(page: Page): Promise<boolean> {
  const [profile, ema] = [await profileStoredHeight(page), await emaStoredHeight(page)];
  return profile !== null && ema !== null && profile > ema && ema > 0;
}

test('a drawing row moved past an indicator row paints the drawing under it and back over it', async ({ page }) => {
  await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { indicators: [SAVED_EMA_9] } },
    chartDrawings: { [EURUSD_CHART]: [savedProfile(PROFILE_DRAWING_ID, EDITABLE_PROFILE)] },
  });
  await openChart(page);
  await expect.poll(async () => (await chartDrawings(page)).length).toBe(1);
  await openObjectTree(page);

  // The profile was saved before drawings had heights, so it paints a legacy step over the bars, above the EMA.
  await expect(listedRows(page).first()).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect(listedRows(page).nth(1)).toHaveAttribute(INSTANCE_ID_ATTRIBUTE, EMA_INSTANCE_ID);
  await expect.poll(() => profilePaintsOverEma(page)).toBe(true);

  const profileName = profileRowName(page);
  await profileName.focus();
  await page.keyboard.press('Alt+ArrowDown');

  await expect(listedRows(page).first()).toHaveAttribute(INSTANCE_ID_ATTRIBUTE, EMA_INSTANCE_ID);
  await expect(listedRows(page).nth(1)).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect(profileName).toBeFocused();
  await expect.poll(() => profilePaintsOverEma(page)).toBe(false);
  await expect.poll(() => profileSavedUnderEma(page)).toBe(true);

  await page.keyboard.press('Alt+ArrowUp');

  await expect(listedRows(page).first()).toHaveAttribute(DRAWING_ID_ATTRIBUTE, PROFILE_DRAWING_ID);
  await expect.poll(() => profilePaintsOverEma(page)).toBe(true);
  await expect.poll(() => profileSavedOverEma(page)).toBe(true);
});
