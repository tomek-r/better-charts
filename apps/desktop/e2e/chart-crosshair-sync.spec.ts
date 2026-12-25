import { expect, test, type Page } from '@playwright/test';
import type { ChartPointerPosition } from '../src/features/chart/engine/legend/pointerPosition';
import type { PointerReadout } from '../src/features/chart/engine/legend/pointerReadoutPrimitive';
import { linkCrosshairs } from '../src/features/open-charts/linkedCrosshairs';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID, TWO_PANE_LAYOUT_ID } from './helpers/chartGridPage';
import { layoutTrigger } from './helpers/chartLayoutMenuPage';
import { chartBarTimesOf, chartPaneOf, setSyncSwitch, type ChartPointerProbe } from './helpers/chartSyncPage';
import { recordingPointerCharts } from './helpers/openChartsWindow';
import { changedPixelPositions } from './helpers/pngPixels';
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import { screenshotClip, type Clip } from './helpers/screenshotClip';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID } from './helpers/tauriStub';

const REPORTED_POSITION: ChartPointerPosition = { symbol: 'EURUSD', timeSeconds: 1_700_000_000, price: 1.0852 };

/** Shares of a pane's width and height that land the pointer on one of the stub's bars. */
const BAR_HOVER = { x: 0.7, y: 0.4 };

/** The slice of a pane, below its legend, that a test screenshots around a synced crosshair line. */
const LINE_CLIP = { halfSpan: 6, length: 40, legendClearance: 50 };

/** Three linked charts recording the synced positions their pointers are told, and the function that unlinks them. */
function linkedPointerCharts() {
  const [first, second, third] = recordingPointerCharts(['chart-1', 'chart-2', 'chart-3']);
  return { first, second, third, unlink: linkCrosshairs([first.chart, second.chart, third.chart]) };
}

test('a linked chart hands its pointer position to every other chart and not itself', () => {
  const { first, second, third } = linkedPointerCharts();
  second.chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);
  second.chart.workspace.pointerMovedRef.current?.(null);
  expect(first.shown).toEqual([REPORTED_POSITION, null]);
  expect(second.shown).toEqual([]);
  expect(third.shown).toEqual([REPORTED_POSITION, null]);
});

test('unlinking shows null on every chart and a later report reaches none', () => {
  const { first, second, third, unlink } = linkedPointerCharts();
  second.chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);
  unlink();
  for (const { chart } of [first, second, third]) {
    expect(chart.workspace.pointerMovedRef.current).toBeUndefined();
    chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);
  }
  expect(first.shown).toEqual([REPORTED_POSITION, null]);
  expect(second.shown).toEqual([null]);
  expect(third.shown).toEqual([REPORTED_POSITION, null]);
});

/** Opens the window on two charts of one symbol, EURUSD, so the second can price the first chart's pointer. */
async function openTwoEurusdCharts(page: Page): Promise<void> {
  const charts = [
    { chartId: STUB_CHART_ID, selections: savedSelections('EURUSD', 'M5') },
    { chartId: SECOND_CHART_ID, selections: savedSelections('EURUSD', 'M15') },
  ];
  const group = savedGroupOf({ layoutId: TWO_PANE_LAYOUT_ID, charts, activeChartId: STUB_CHART_ID });
  const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');
  await gotoWithStub(page, { chartGroups: [group], brokerSymbols: [eurusd] });
}

/** The pointer readout of the chart the window created at `index`, or null while it shows none. */
async function chartReadoutOf(page: Page, index: number): Promise<PointerReadout | null> {
  return page.evaluate((chartIndex) => {
    const probes = (window as unknown as { __chartTests?: ChartPointerProbe[] }).__chartTests ?? [];
    return probes[chartIndex]?.pointerReadout() ?? null;
  }, index);
}

async function hoverFirstBar(page: Page): Promise<void> {
  const pane = await chartPaneOf(page, 0);
  await page.mouse.move(pane.left + pane.width * BAR_HOVER.x, pane.top + pane.height * BAR_HOVER.y);
}

/**
 * Waits for the two charts `openCharts` opens to draw, hovers a bar of the first chart and answers both charts'
 * readouts; the second stays null while the Crosshair switch is off. `beforeHover` runs before the hover.
 */
async function hoverFirstChart(
  page: Page,
  openCharts: (page: Page) => Promise<void>,
  beforeHover?: (page: Page) => Promise<void>,
): Promise<{ first: PointerReadout; second: PointerReadout | null }> {
  await openCharts(page);
  await expectChartsDrawn(page, 2);
  await beforeHover?.(page);
  await hoverFirstBar(page);
  await expect.poll(async () => await chartReadoutOf(page, 0)).not.toBeNull();
  const first = await chartReadoutOf(page, 0);
  if (first === null) {
    throw new Error('Expected the first chart to report the pointer.');
  }
  return { first, second: await chartReadoutOf(page, 1) };
}

test('hovering a bar of the first chart shows its time on the second and leaving clears it', async ({ page }) => {
  const secondPane = page.locator('.chart-pane').nth(1);
  let restingText = '';
  const { first, second } = await hoverFirstChart(page, openTwoSymbolCharts, async () => {
    restingText = await secondPane.innerText();
  });
  if (first.timeSeconds === null || second === null) {
    throw new Error('Expected both charts to report the pointer time.');
  }
  const firstTime = first.timeSeconds;
  const barTimes = await chartBarTimesOf(page, 1);
  expect(second.timeSeconds).toBe(barTimes.filter((time) => time <= firstTime).at(-1));
  expect(second.y).toBeNull();
  expect(second.priceLabel).toBeNull();
  // Without a pointer the second chart's legend names its last bar, so it follows the synced bar while hovering.
  expect(await secondPane.innerText()).not.toBe(restingText);

  await layoutTrigger(page).hover();
  await expect.poll(async () => await chartReadoutOf(page, 1)).toBeNull();
  await expect.poll(async () => await secondPane.innerText()).toBe(restingText);
});

test('with both charts on EURUSD the second chart reports the first chart price', async ({ page }) => {
  const { first, second } = await hoverFirstChart(page, openTwoEurusdCharts);
  if (first.price === null || second === null || second.price === null) {
    throw new Error('Expected both charts to report a price under the pointer.');
  }
  expect(second.price).toBeCloseTo(first.price, 4);
});

test('with the Crosshair switch off the second chart stays without a readout', async ({ page }) => {
  const { second } = await hoverFirstChart(page, openTwoSymbolCharts, (opened) =>
    setSyncSwitch(opened, 'Crosshair', 'off'),
  );
  expect(second).toBeNull();
});

test('the second chart paints the synced crosshair as one sharp vertical line', async ({ page }) => {
  const { second } = await hoverFirstChart(page, openTwoSymbolCharts);
  if (second === null) {
    throw new Error('Expected the second chart to show the synced crosshair.');
  }
  const pane = await chartPaneOf(page, 1);
  const clip: Clip = {
    x: pane.left + second.x - LINE_CLIP.halfSpan,
    y: pane.top + LINE_CLIP.legendClearance,
    width: 2 * LINE_CLIP.halfSpan,
    height: LINE_CLIP.length,
  };

  await layoutTrigger(page).hover();
  await expect.poll(async () => await chartReadoutOf(page, 1)).toBeNull();
  const withoutCrosshair = await screenshotClip(page, clip);
  await hoverFirstBar(page);
  await expect.poll(async () => await chartReadoutOf(page, 1)).not.toBeNull();
  const withCrosshair = await screenshotClip(page, clip);

  const changed = changedPixelPositions(withCrosshair, withoutCrosshair, 'column');
  const changedColumns = new Set(changed.flatMap((line) => line.map(({ position }) => position)));
  expect(changedColumns.size).toBe(1);
});
