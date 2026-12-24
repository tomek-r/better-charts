import { expect, test, type Page } from '@playwright/test';
import type { ChartPointerPosition } from '../src/features/chart/engine/legend/pointerPosition';
import type { PointerReadout } from '../src/features/chart/engine/legend/pointerReadoutPrimitive';
import { linkCrosshairs } from '../src/features/open-charts/linkedCrosshairs';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID, TWO_PANE_LAYOUT_ID } from './helpers/chartGridPage';
import { layoutMenu, layoutTrigger, openLayoutMenu, syncSwitch } from './helpers/chartLayoutMenuPage';
import { recordingPointerCharts, type RecordingPointerChart } from './helpers/openChartsWindow';
import { changedPixelPositions } from './helpers/pngPixels';
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import { screenshotClip, type Clip } from './helpers/screenshotClip';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID } from './helpers/tauriStub';

/** The position one chart's own pointer reports to the linked charts. */
const REPORTED_POSITION: ChartPointerPosition = { symbol: 'EURUSD', timeSeconds: 1_700_000_000, price: 1.0852 };

/** The broker's entry for EURUSD, the one symbol both charts of the same-symbol page test show. */
const EURUSD_BROKER_SYMBOL = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');

/** The shares of a pane's width and height a test hovers to land on one of the stub's bars. */
const BAR_HOVER_X_SHARE = 0.7;
const BAR_HOVER_Y_SHARE = 0.4;

/** The pane slice a test screenshots around a synced vertical crosshair line, below the legend. */
const LINE_CLIP_HALF_SPAN = 6;
const LINE_CLIP_LENGTH = 40;
const LINE_CLIP_LEGEND_CLEARANCE = 50;

/** What one chart's test hook reports of its pointer readout and pane size, which the page tests read. */
interface ChartPointerProbe {
  pointerReadout(): PointerReadout | null;
  priceScale(): { readonly axisWidth: number; readonly paneHeight: number };
}

/** One chart's pane as laid out on the page, in page CSS px. */
interface PagePane {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What both charts report of the pointer while it rests on a bar of the first chart. */
interface HoveredReadouts {
  readonly first: PointerReadout;
  /** Null while the Crosshair switch is off. */
  readonly second: PointerReadout | null;
}

/** The recorded chart named `key` among the linked charts. */
function recordedChartNamed(charts: readonly RecordingPointerChart[], key: string): RecordingPointerChart {
  const entry = charts.find(({ chart }) => chart.key === key);
  if (entry === undefined) {
    throw new Error(`The linked charts hold no chart "${key}".`);
  }
  return entry;
}

/** Three linked charts with recording pointers, and the function that unlinks them. */
function linkedPointerCharts() {
  const charts = recordingPointerCharts(['chart-1', 'chart-2', 'chart-3']);
  return { charts, unlink: linkCrosshairs(charts.map(({ chart }) => chart)) };
}

test('a linked chart hands its pointer position to every other chart and not itself', () => {
  const { charts } = linkedPointerCharts();
  const second = recordedChartNamed(charts, 'chart-2');

  second.chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);
  second.chart.workspace.pointerMovedRef.current?.(null);

  expect(recordedChartNamed(charts, 'chart-1').shown).toEqual([REPORTED_POSITION, null]);
  expect(second.shown).toEqual([]);
  expect(recordedChartNamed(charts, 'chart-3').shown).toEqual([REPORTED_POSITION, null]);
});

test('unlinking shows null on every chart and a later report reaches none', () => {
  const { charts, unlink } = linkedPointerCharts();
  recordedChartNamed(charts, 'chart-2').chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);

  unlink();

  for (const { chart } of charts) {
    expect(chart.workspace.pointerMovedRef.current).toBeUndefined();
    chart.workspace.pointerMovedRef.current?.(REPORTED_POSITION);
  }
  expect(recordedChartNamed(charts, 'chart-1').shown).toEqual([REPORTED_POSITION, null]);
  expect(recordedChartNamed(charts, 'chart-2').shown).toEqual([null]);
  expect(recordedChartNamed(charts, 'chart-3').shown).toEqual([REPORTED_POSITION, null]);
});

/** Opens the window on two EURUSD charts: the first M5, the second M15. */
async function openTwoEurusdCharts(page: Page): Promise<void> {
  await gotoWithStub(page, {
    chartGroups: [
      savedGroupOf({
        layoutId: TWO_PANE_LAYOUT_ID,
        charts: [
          { chartId: STUB_CHART_ID, selections: savedSelections('EURUSD', 'M5') },
          { chartId: SECOND_CHART_ID, selections: savedSelections('EURUSD', 'M15') },
        ],
        activeChartId: STUB_CHART_ID,
      }),
    ],
    brokerSymbols: [EURUSD_BROKER_SYMBOL],
  });
}

/** The readout of the chart the window created at `index`, or null while it shows none. */
async function chartReadoutOf(page: Page, index: number): Promise<PointerReadout | null> {
  return page.evaluate((chartIndex) => {
    const probes = (window as unknown as { __chartTests?: ChartPointerProbe[] }).__chartTests ?? [];
    return probes[chartIndex]?.pointerReadout() ?? null;
  }, index);
}

/** The bar times, in UTC seconds, of the chart the window created at `index`. */
async function chartBarTimesOf(page: Page, index: number): Promise<number[]> {
  return page.evaluate((chartIndex) => {
    const probes =
      (window as unknown as { __chartTests?: { data: () => readonly { time: number }[] }[] }).__chartTests ?? [];
    return (probes[chartIndex]?.data() ?? []).map((bar) => bar.time);
  }, index);
}

/** The whole text of the chart pane the window created at `index`, its legend included. */
async function paneTextOf(page: Page, index: number): Promise<string> {
  return page.locator('.chart-pane').nth(index).innerText();
}

/** The chart host origin and pane size of the chart the window created at `index`. */
async function chartPaneOf(page: Page, index: number): Promise<PagePane> {
  const host = await page.locator('.chart-host').nth(index).boundingBox();
  if (host === null) {
    throw new Error(`Chart ${index + 1} has no host box to measure.`);
  }
  const scale = await page.evaluate((chartIndex) => {
    const probes = (window as unknown as { __chartTests?: ChartPointerProbe[] }).__chartTests ?? [];
    return probes[chartIndex]?.priceScale() ?? { axisWidth: 0, paneHeight: 0 };
  }, index);
  return { left: host.x, top: host.y, width: host.width - scale.axisWidth, height: scale.paneHeight };
}

/** Moves the pointer onto a real bar of the chart the window created at `index`. */
async function hoverBarOf(page: Page, index: number): Promise<void> {
  const pane = await chartPaneOf(page, index);
  await page.mouse.move(pane.left + pane.width * BAR_HOVER_X_SHARE, pane.top + pane.height * BAR_HOVER_Y_SHARE);
}

/** Moves the pointer off the chart grid, over the layout trigger. */
async function leaveChartGrid(page: Page): Promise<void> {
  await layoutTrigger(page).hover();
}

/** The newest of `times` at or before `limit`, or undefined while every time is later. */
function lastBarTimeAtOrBefore(times: readonly number[], limit: number): number | undefined {
  return times.filter((time) => time <= limit).at(-1);
}

/**
 * Opens the two charts with `openCharts`, waits until both have drawn their bars, hovers a bar of the first chart and
 * answers what both charts report then. `beforeHover` runs once both charts are drawn, while the pointer is still off
 * the grid, so a case can read the second chart without a pointer or turn a sync switch off first.
 */
async function hoverFirstChart(
  page: Page,
  openCharts: (page: Page) => Promise<void>,
  beforeHover?: (page: Page) => Promise<void>,
): Promise<HoveredReadouts> {
  await openCharts(page);
  await expectChartsDrawn(page, 2);
  await beforeHover?.(page);
  await hoverBarOf(page, 0);
  await expect.poll(async () => await chartReadoutOf(page, 0)).not.toBeNull();
  const first = await chartReadoutOf(page, 0);
  if (first === null) {
    throw new Error('Expected the first chart to report the pointer.');
  }
  return { first, second: await chartReadoutOf(page, 1) };
}

/** Turns the Crosshair sync switch off through the layout menu, leaving the pointer off the grid. */
async function turnCrosshairSyncOff(page: Page): Promise<void> {
  await openLayoutMenu(page);
  const crosshairSwitch = syncSwitch(page, 'Crosshair');
  await crosshairSwitch.click();
  await expect(crosshairSwitch).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);
}

test('hovering a bar of the first chart shows its time on the second and leaving clears it', async ({ page }) => {
  let restingPaneText = '';
  const { first, second } = await hoverFirstChart(page, openTwoSymbolCharts, async () => {
    restingPaneText = await paneTextOf(page, 1);
  });
  if (first.timeSeconds === null || second === null) {
    throw new Error('Expected both charts to report the pointer time.');
  }
  const expectedTime = lastBarTimeAtOrBefore(await chartBarTimesOf(page, 1), first.timeSeconds);
  expect(second.timeSeconds).toBe(expectedTime);
  expect(second.y).toBeNull();
  expect(second.priceLabel).toBeNull();
  // Without a pointer the second chart's legend names its last bar, so it follows the synced bar while hovering.
  const hoveredPaneText = await paneTextOf(page, 1);
  expect(hoveredPaneText).not.toBe(restingPaneText);

  await leaveChartGrid(page);
  await expect.poll(async () => await chartReadoutOf(page, 1)).toBeNull();
  await expect.poll(async () => await paneTextOf(page, 1)).toBe(restingPaneText);
});

test('with both charts on EURUSD the second chart reports the first chart price', async ({ page }) => {
  const { first, second } = await hoverFirstChart(page, openTwoEurusdCharts);
  if (first.price === null || second === null || second.price === null) {
    throw new Error('Expected both charts to report a price under the pointer.');
  }
  expect(second.price).toBeCloseTo(first.price, 4);
});

test('with the Crosshair switch off the second chart stays without a readout', async ({ page }) => {
  const { second } = await hoverFirstChart(page, openTwoSymbolCharts, turnCrosshairSyncOff);

  expect(second).toBeNull();
});

test('the second chart paints the synced crosshair as one sharp vertical line', async ({ page }) => {
  const { second } = await hoverFirstChart(page, openTwoSymbolCharts);
  if (second === null) {
    throw new Error('Expected the second chart to show the synced crosshair.');
  }
  const pane = await chartPaneOf(page, 1);
  const clip: Clip = {
    x: pane.left + second.x - LINE_CLIP_HALF_SPAN,
    y: pane.top + LINE_CLIP_LEGEND_CLEARANCE,
    width: 2 * LINE_CLIP_HALF_SPAN,
    height: LINE_CLIP_LENGTH,
  };

  await leaveChartGrid(page);
  await expect.poll(async () => await chartReadoutOf(page, 1)).toBeNull();
  const before = await screenshotClip(page, clip);
  await hoverBarOf(page, 0);
  await expect.poll(async () => (await chartReadoutOf(page, 1)) !== null).toBe(true);
  const after = await screenshotClip(page, clip);

  const changed = changedPixelPositions(after, before, 'column');
  const changedColumns = new Set(changed.flatMap((line) => line.map(({ position }) => position)));
  expect(changedColumns.size).toBe(1);
});
