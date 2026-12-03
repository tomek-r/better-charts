import { expect, test, type Page } from '@playwright/test';
import { ColorType, LineStyle } from 'lightweight-charts';
import type { ChartAppearanceState } from '../src/features/chart/engine/surface/devTestApi';
import { palette } from '../src/shared/theme/palette';
import { FAST_PLOT, frameOf, paneCount, showFrame } from './helpers/indicatorFrames';
import { decodePng, parseHexColor, pixelAt } from './helpers/pngPixels';
import { chartScopeKey, expectNoErrors, gotoWithStub } from './helpers/tauriStub';

/**
 * The chart the Canvas tab's settings draw: its background, its grid lines, the crosshair, the
 * scales' text and lines, and its margins. Every one of them is one of the chart's settings, so it
 * is the template's until this chart overrides it for the account and symbol it shows.
 */

/** The account key the stub's bridge status and account snapshot both report. */
const ACCOUNT_KEY = '50123456@Broker-Demo';
/** One chart is one account and one symbol, so the backend keys its settings that way. */
const EURUSD_CHART = chartScopeKey(ACCOUNT_KEY, 'EURUSD');
/** The bars the stub's snapshot holds. */
const STUB_BAR_COUNT = 10;
/** A gradient no default could be mistaken for. */
const SEEDED_TOP_COLOR = '#101010';
const SEEDED_BOTTOM_COLOR = '#303030';
/** Empty bars after the last one, well away from the default five. */
const SEEDED_RIGHT_MARGIN = 12;
/** A crosshair three times as thick as the default one. */
const SEEDED_CROSSHAIR_WIDTH = 3;
/** A red no palette colour is, so only the seeded crosshair can paint it. */
const SEEDED_CROSSHAIR_COLOR = '#ff0000';
/** The seeded crosshair's colour as a screenshot decodes it. */
const SEEDED_CROSSHAIR_RGB = parseHexColor(SEEDED_CROSSHAIR_COLOR).join();
/** Where in the pane the pointer rests while a crosshair line is measured. */
const POINTER = { x: 300, y: 150 };
/** Half the pane slice a line's thickness is counted across. */
const LINE_CLIP_HALF_WIDTH = 8;
/** How far above the pointer the slice is taken, clear of the horizontal line. */
const LINE_CLIP_ABOVE_POINTER = 30;
/** The id the own-pane indicator is shown under, which owns the pane under the price pane. */
const OSC_ID = 'osc';
/** How far into the pane under the price pane the vertical line is measured, clear of its top edge. */
const LOWER_PANE_INSET = 30;
/** How far above the chart host the pointer is parked to make the crosshair leave the chart. */
const POINTER_ABOVE_HOST = 40;
/** The price pane and the one own-pane indicator: how many panes the chart holds under the test. */
const TWO_PANES = 2;

/** What the chart is drawn with right now, read back through the DEV test hook. */
async function appearance(page: Page): Promise<ChartAppearanceState> {
  return page.evaluate(() => window.__chartTest!.appearance());
}

/** Waits for the stub's ten bars, so a seeded setting lands on a chart that has something to draw. */
async function openChart(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__chartTest?.data().length ?? 0)).toBe(STUB_BAR_COUNT);
}

/** Empty slots between the last bar and the pane's right edge: the right margin as the user sees it. */
async function rightGap(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest!.visibleRange()!.to - (window.__chartTest!.data().length - 1));
}

/** Selects the crosshair tool the way the owner does: the pointer group's icon, then its row in the menu. */
async function selectCrosshairTool(page: Page): Promise<void> {
  await page.locator('.tool-rail button[aria-label="Pointer tools"]').click();
  await page.locator('.tool-flyout').getByRole('menuitemradio', { name: 'Crosshair pointer' }).click();
}

/**
 * Device pixels of the crosshair's own colour across one row of the pane: how thick it draws the line.
 * `sampleY` is the page y of that row, the pointer's own pane row unless a case measures another pane.
 */
async function drawnCrosshairWidth(
  page: Page,
  pointer: { x: number; y: number },
  sampleY: number = pointer.y - LINE_CLIP_ABOVE_POINTER,
): Promise<number> {
  const clip = {
    x: pointer.x - LINE_CLIP_HALF_WIDTH,
    y: sampleY,
    width: 2 * LINE_CLIP_HALF_WIDTH,
    height: 1,
  };
  const row = decodePng(await page.screenshot({ clip }));
  const colors = Array.from({ length: row.width }, (_, x) => pixelAt(row, x, 0));
  return colors.filter((color) => color.join() === SEEDED_CROSSHAIR_RGB).length;
}

/** What the stub collected while the chart opened, for the error check at the end of a test. */
type StubErrors = Awaited<ReturnType<typeof gotoWithStub>>;

/** Seeds the thick crosshair, opens the chart and waits for that width to reach the appearance. */
async function openChartWithCrosshair(page: Page): Promise<StubErrors> {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: {
      [EURUSD_CHART]: {
        canvas: { crosshair: { color: SEEDED_CROSSHAIR_COLOR, style: 'solid', width: SEEDED_CROSSHAIR_WIDTH } },
      },
    },
  });
  await openChart(page);
  await expect.poll(async () => (await appearance(page)).crosshair.width).toBe(SEEDED_CROSSHAIR_WIDTH);
  return collected;
}

/** The chart host's top left in page px: the origin every pointer position and clip here is measured from. */
async function chartOrigin(page: Page): Promise<{ x: number; y: number }> {
  const host = (await page.locator('.chart-host').boundingBox())!;
  return { x: host.x, y: host.y };
}

/** POINTER inside the price pane, in page px. */
function pointerInPane(origin: { x: number; y: number }): { x: number; y: number } {
  return { x: origin.x + POINTER.x, y: origin.y + POINTER.y };
}

/** Selects the crosshair tool, rests the pointer at `point` and waits until it reports its lines drawn. */
async function hoverWithCrosshair(page: Page, point: { x: number; y: number }): Promise<void> {
  await selectCrosshairTool(page);
  await page.mouse.move(point.x, point.y);
  await expect.poll(async () => page.evaluate(() => window.__chartTest?.tool('crosshair')?.linesVisible())).toBe(true);
}

/** The device pixels a crosshair line of the seeded width covers on screen. */
async function drawnCrosshairDeviceWidth(page: Page): Promise<number> {
  // The tool draws whole device pixels, so a CSS px of thickness is one device pixel of the screenshot.
  const pixelRatio = await page.evaluate(() => window.devicePixelRatio);
  return Math.max(1, Math.round(SEEDED_CROSSHAIR_WIDTH * pixelRatio));
}

/** The UTC seconds of the bars the opened chart holds, which a frame's bars are keyed by. */
async function barTimes(page: Page): Promise<number[]> {
  return page.evaluate(() => window.__chartTest!.data().map((bar) => bar.time));
}

test('a default chart keeps the background, grids, scales and margins it has always had', async ({ page }) => {
  const collected = await gotoWithStub(page);
  await openChart(page);

  const defaults = await appearance(page);
  expect(defaults.layout).toEqual({
    background: { type: ColorType.Solid, color: palette.overlay },
    textColor: palette.mutedStrong,
    fontSize: 11,
  });
  expect(defaults.grid.vertLines).toEqual({ visible: true, color: palette.borderSubtle, style: LineStyle.Solid });
  expect(defaults.grid.horzLines).toEqual({ visible: true, color: palette.borderSubtle, style: LineStyle.Solid });
  expect(defaults.rightPriceScaleBorder).toBe(palette.border);
  expect(defaults.timeScaleBorder).toBe(palette.border);
  expect(defaults.scaleMargins).toEqual({ top: 0.12, bottom: 0.18 });
  expect(defaults.rightMarginBars).toBe(5);
  expect(defaults.crosshair).toEqual({ color: palette.textLabel, style: 'solid', width: 1 });
  expectNoErrors(collected);
});

test('a chart whose vertical grid was turned off draws none, and keeps the horizontal one', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: {
      [EURUSD_CHART]: { canvas: { verticalGrid: { visible: false, color: palette.borderSubtle, style: 'dashed' } } },
    },
  });
  await openChart(page);

  await expect.poll(async () => (await appearance(page)).grid.vertLines.visible).toBe(false);
  await expect.poll(async () => (await appearance(page)).grid.vertLines.style).toBe(LineStyle.LargeDashed);
  expect((await appearance(page)).grid.vertLines.color).toBe(palette.borderSubtle);
  expect((await appearance(page)).grid.horzLines.visible).toBe(true);
  expectNoErrors(collected);
});

test('a chart whose scale text was changed draws the scale numbers in it', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { canvas: { scaleText: { color: '#ffffff', fontSize: 14 } } } },
  });
  await openChart(page);

  await expect.poll(async () => (await appearance(page)).layout.fontSize).toBe(14);
  expect((await appearance(page)).layout.textColor).toBe('#ffffff');
  expectNoErrors(collected);
});

test('a chart whose background is a gradient blends its two colours', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: {
      [EURUSD_CHART]: {
        canvas: { background: { mode: 'gradient', color: SEEDED_TOP_COLOR, bottomColor: SEEDED_BOTTOM_COLOR } },
      },
    },
  });
  await openChart(page);

  await expect.poll(async () => (await appearance(page)).layout.background.type).toBe(ColorType.VerticalGradient);
  expect((await appearance(page)).layout.background).toEqual({
    type: ColorType.VerticalGradient,
    topColor: SEEDED_TOP_COLOR,
    bottomColor: SEEDED_BOTTOM_COLOR,
  });
  expectNoErrors(collected);
});

test('a chart whose price margins were changed fits the bars into them', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { canvas: { topMargin: 5, bottomMargin: 10 } } },
  });
  await openChart(page);

  await expect.poll(async () => (await appearance(page)).scaleMargins).toEqual({ top: 0.05, bottom: 0.1 });
  expectNoErrors(collected);
});

test('a chart whose right margin was widened keeps that many empty bars after the last one', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { canvas: { rightMargin: SEEDED_RIGHT_MARGIN } } },
  });
  await openChart(page);

  await expect.poll(async () => (await appearance(page)).rightMarginBars).toBe(SEEDED_RIGHT_MARGIN);
  await expect.poll(async () => Math.abs((await rightGap(page)) - SEEDED_RIGHT_MARGIN)).toBeLessThan(0.5);
  expectNoErrors(collected);
});

test('a chart whose crosshair was recoloured draws the pointer lines in that colour and dash', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartSettingOverrides: { [EURUSD_CHART]: { canvas: { crosshair: { color: '#ff0000', style: 'dashed' } } } },
  });
  await openChart(page);

  const crosshair = { color: '#ff0000', style: 'dashed', width: 1 };
  await expect.poll(async () => (await appearance(page)).crosshair).toEqual(crosshair);
  expectNoErrors(collected);
});

test('a chart whose crosshair was made thicker draws the pointer lines that many pixels wide', async ({ page }) => {
  const collected = await openChartWithCrosshair(page);

  const pointer = pointerInPane(await chartOrigin(page));
  await hoverWithCrosshair(page, pointer);

  const drawnWidth = await drawnCrosshairDeviceWidth(page);
  await expect.poll(async () => drawnCrosshairWidth(page, pointer)).toBe(drawnWidth);
  expectNoErrors(collected);
});

test('the pointer crosshair paints over the pane under the price pane', async ({ page }) => {
  const collected = await openChartWithCrosshair(page);
  await showFrame(
    page,
    OSC_ID,
    frameOf([FAST_PLOT], await barTimes(page), (_plot, bar) => bar),
    'own',
  );
  await expect.poll(async () => paneCount(page)).toBe(TWO_PANES);

  const origin = await chartOrigin(page);
  const pointer = pointerInPane(origin);
  await hoverWithCrosshair(page, pointer);

  // The pane's own canvas carries the same vertical line as the price pane, so it must paint over its series.
  const { paneHeight } = await page.evaluate(() => window.__chartTest!.priceScale());
  const lowerPaneY = origin.y + paneHeight + LOWER_PANE_INSET;
  const drawnWidth = await drawnCrosshairDeviceWidth(page);
  await expect.poll(async () => drawnCrosshairWidth(page, pointer, lowerPaneY)).toBe(drawnWidth);

  // Rows across the horizontal pane edge: the bottom of the price pane, the separator row, the indicator
  // pane's top border and its first rows. The seam fills the two rows no pane canvas paints over.
  const edgeOffsets = [-2, -1, 0, 1, 2, 3];
  for (const offset of edgeOffsets) {
    const edgeY = origin.y + paneHeight + offset;
    await expect.poll(async () => drawnCrosshairWidth(page, pointer, edgeY)).toBe(drawnWidth);
  }

  await page.mouse.move(pointer.x, origin.y - POINTER_ABOVE_HOST);
  await expect.poll(async () => drawnCrosshairWidth(page, pointer, lowerPaneY)).toBe(0);
  await expect.poll(async () => drawnCrosshairWidth(page, pointer, origin.y + paneHeight)).toBe(0);
  expectNoErrors(collected);
});
