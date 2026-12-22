import { expect, test, type Locator, type Page } from '@playwright/test';
import { drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { SHAPES_GROUP, SHAPES_MENU, panePoint, pickTool, savedSettings } from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import type { PaneSpot } from './helpers/multiPointPlacement';
import { gotoWithStub } from './helpers/tauriStub';

/**
 * The toolbar of a brush as the user meets it on the chart: the buttons the Brush and the Highlighter offer
 * beside their line colour, the widths their Line width menu lists, and the width one pick stores.
 */

/** The widths offered beside one pick: the labels the menu must list, the one picked and the number behind it. */
interface WidthPick {
  readonly labels: readonly string[];
  readonly label: string;
  readonly width: number;
}

/** The Highlighter's Line width menu: the eight widths it lists, and the one this case picks from them. */
const HIGHLIGHTER_PICK: WidthPick = {
  labels: ['8px', '12px', '20px', '32px', '48px', '64px', '80px', '96px'],
  label: '48px',
  width: 48,
};

/** The Brush's Line width menu: the four widths it lists, and the one this case picks from them. */
const BRUSH_PICK: WidthPick = {
  labels: ['1px', '2px', '3px', '4px'],
  label: '4px',
  width: 4,
};

/** The width a Highlighter stroke starts at, as the toolbar reads it. */
const HIGHLIGHTER_START_WIDTH = '20px';

/** The width a Brush stroke starts at, as the toolbar reads it. */
const BRUSH_START_WIDTH = '2px';

/** The first and the last spot of the stroke one case draws: the bar slot, and how far down the chart host. */
const STROKE_START: PaneSpot = [3, 0.3];
const STROKE_END: PaneSpot = [7, 0.6];

/** The middle of that stroke, which a press selects it on. */
const STROKE_MIDDLE: PaneSpot = [5, 0.45];

/** The moves the pointer makes between the stroke's ends, so the pen places a smoothed stroke of several points. */
const STROKE_MOVES = 6;

/** The Line width button of the floating toolbar. */
function lineWidthButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Line width', exact: true });
}

/** Draws one stroke across the pane with the pen the chart has picked. */
async function drawStroke(page: Page): Promise<void> {
  const from = await panePoint(page, ...STROKE_START);
  const to = await panePoint(page, ...STROKE_END);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let move = 1; move <= STROKE_MOVES; move += 1) {
    const along = move / STROKE_MOVES;
    await page.mouse.move(from.x + (to.x - from.x) * along, from.y + (to.y - from.y) * along);
  }
  await page.mouse.up();
}

/**
 * Picks a brush from the shapes flyout, draws one stroke and selects it, so its toolbar is on screen: a pen
 * stays picked after a stroke, so Escape hands the chart back to the pointer before the stroke is clicked.
 */
async function drawAndSelectStroke(page: Page, label: string): Promise<void> {
  await pickTool(page, label, SHAPES_GROUP, SHAPES_MENU);
  await drawStroke(page);
  await page.keyboard.press('Escape');
  if (!(await drawingToolbar(page).isVisible())) {
    const middle = await panePoint(page, ...STROKE_MIDDLE);
    await page.mouse.click(middle.x, middle.y);
  }
  await expect(drawingToolbar(page)).toBeVisible();
}

/** The strokeWidth the app has saved for the one drawing on the chart. */
async function savedStrokeWidth(page: Page): Promise<unknown> {
  const records = await savedDrawings(page);
  if (records.length === 0) {
    return undefined;
  }
  return savedSettings(records[0])['strokeWidth'];
}

/**
 * Opens the Line width menu, checks the widths it lists, picks one and reads it back: the button names the
 * width now in use and the drawing stores the number itself.
 */
async function pickLineWidth(page: Page, pick: WidthPick): Promise<void> {
  const button = lineWidthButton(page);
  await button.click();
  const menu = page.getByRole('menu', { name: 'Line width' });
  await expect(menu.getByRole('menuitemradio')).toHaveText([...pick.labels]);
  await menu.getByRole('menuitemradio', { name: pick.label, exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(button).toHaveText(`— ${pick.label}`);
  await expect.poll(async () => savedStrokeWidth(page)).toBe(pick.width);
}

test('a Highlighter toolbar edits its line colour and offers the eight widths it declares', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  await drawAndSelectStroke(page, 'Highlighter');

  await expect(page.getByRole('button', { name: 'Line color', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill color', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Line style', exact: true })).toHaveCount(0);
  await expect(lineWidthButton(page)).toHaveText(`— ${HIGHLIGHTER_START_WIDTH}`);

  await pickLineWidth(page, HIGHLIGHTER_PICK);
});

test('a Brush toolbar has no fill while its background is off, and its width pick stores the number', async ({
  page,
}) => {
  await gotoWithStub(page);
  await ready(page);
  await drawAndSelectStroke(page, 'Brush');

  await expect(page.getByRole('button', { name: 'Line color', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill color', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Line style', exact: true })).toHaveCount(0);
  await expect(lineWidthButton(page)).toHaveText(`— ${BRUSH_START_WIDTH}`);

  await pickLineWidth(page, BRUSH_PICK);
});
