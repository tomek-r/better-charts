import { expect, test, type Locator, type Page } from '@playwright/test';
import { chartDrawings, drawingToolbar, savedDrawings } from './helpers/drawingToolbarPage';
import { SHAPES_GROUP, SHAPES_MENU, panePoint, pickTool, savedSettings } from './helpers/drawingToolsPage';
import { data, ready } from './helpers/fixedRangeProfilePage';
import type { PaneSpot } from './helpers/multiPointPlacement';
import { openChart } from './helpers/openChart';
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

/** One brush-like tool whose stroke a case starts left of the oldest loaded bar. */
interface CrossingStrokeTool {
  readonly label: string;
  readonly toolId: string;
}

/** The two tools whose whole stroke must survive starting left of the oldest loaded bar. */
const CROSSING_STROKE_TOOLS: readonly CrossingStrokeTool[] = [
  { label: 'Brush', toolId: 'brush' },
  { label: 'Highlighter', toolId: 'highlighter' },
];

/** The bar slot of the oldest loaded bar, which the crossing stroke starts before and ends after. */
const OLDEST_BAR_SLOT = 0;

/** How far left of the oldest bar's slot the crossing stroke is pressed, in pane px. */
const LEFT_OF_OLDEST_PX = 200;

/** How far past the oldest bar's slot the crossing stroke is released, in pane px. */
const PAST_OLDEST_PX = 40;

/** The pointer step between moves of the crossing stroke, in pane px. */
const CROSSING_STROKE_STEP_PX = 10;

/** The pointer moves from the press to the release: ten-pixel steps across the 240 px between them. */
const CROSSING_STROKE_MOVES = (LEFT_OF_OLDEST_PX + PAST_OLDEST_PX) / CROSSING_STROKE_STEP_PX;

/** How far down the chart host the crossing stroke runs, as a fraction of its height. */
const CROSSING_STROKE_DOWN = 0.4;

/** Milliseconds in one second, for the seconds the chart data reports a bar's time in. */
const MILLISECONDS_PER_SECOND = 1000;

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

/** Presses left of the oldest bar, drags across it in ten-pixel steps and releases past it. */
async function drawCrossingStroke(page: Page): Promise<void> {
  const oldest = await panePoint(page, OLDEST_BAR_SLOT, CROSSING_STROKE_DOWN);
  const startX = oldest.x - LEFT_OF_OLDEST_PX;
  await page.mouse.move(startX, oldest.y);
  await page.mouse.down();
  for (let move = 1; move <= CROSSING_STROKE_MOVES; move += 1) {
    await page.mouse.move(startX + move * CROSSING_STROKE_STEP_PX, oldest.y);
  }
  await page.mouse.up();
}

/** Waits for the one stroke of `toolId` and checks it starts before and ends after the oldest bar. */
async function expectCrossingStroke(page: Page, toolId: string): Promise<void> {
  const oldestBarMs = (await data(page))[0].time * MILLISECONDS_PER_SECOND;
  await expect
    .poll(async () => crossingStrokeState(page, toolId, oldestBarMs))
    .toEqual({ count: 1, startsBeforeOldest: true, endsAfterOldest: true });
}

/** How many strokes of `toolId` there are, and whether the one spans the oldest bar's instant. */
async function crossingStrokeState(
  page: Page,
  toolId: string,
  oldestBarMs: number,
): Promise<{ count: number; startsBeforeOldest: boolean; endsAfterOldest: boolean }> {
  const strokes = (await chartDrawings(page)).filter((record) => record.toolId === toolId);
  if (strokes.length !== 1) {
    return { count: strokes.length, startsBeforeOldest: false, endsAfterOldest: false };
  }
  const points = strokes[0].points;
  const firstTimeMs = points[0]?.timeMs ?? null;
  const lastTimeMs = points[points.length - 1]?.timeMs ?? null;
  return {
    count: strokes.length,
    startsBeforeOldest: firstTimeMs !== null && firstTimeMs < oldestBarMs,
    endsAfterOldest: lastTimeMs !== null && lastTimeMs > oldestBarMs,
  };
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

/**
 * Draws one stroke of the brush-like tool `label` and selects it, then checks the toolbar it opens offers a
 * line colour beside no fill and no line style, naming `startWidth` on its Line width button.
 */
async function drawAndExpectBrushToolbar(page: Page, label: string, startWidth: string): Promise<void> {
  await drawAndSelectStroke(page, label);
  await expect(page.getByRole('button', { name: 'Line color', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fill color', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Line style', exact: true })).toHaveCount(0);
  await expect(lineWidthButton(page)).toHaveText(`— ${startWidth}`);
}

test('a Highlighter toolbar edits its line colour and offers the eight widths it declares', async ({ page }) => {
  await gotoWithStub(page);
  await ready(page);
  await drawAndExpectBrushToolbar(page, 'Highlighter', HIGHLIGHTER_START_WIDTH);

  await pickLineWidth(page, HIGHLIGHTER_PICK);
});

test('a Brush toolbar has no fill while its background is off, and its width pick stores the number', async ({
  page,
}) => {
  await gotoWithStub(page);
  await ready(page);
  await drawAndExpectBrushToolbar(page, 'Brush', BRUSH_START_WIDTH);

  await pickLineWidth(page, BRUSH_PICK);
});

for (const { label, toolId } of CROSSING_STROKE_TOOLS) {
  test(`a ${label} stroke started left of the oldest bar is drawn across the bars`, async ({ page }) => {
    await gotoWithStub(page);
    await openChart(page);
    await pickTool(page, label, SHAPES_GROUP, SHAPES_MENU);
    await drawCrossingStroke(page);
    await expectCrossingStroke(page, toolId);
  });
}
