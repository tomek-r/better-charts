import { expect, test, type JSHandle, type Page } from '@playwright/test';
import type {
  ChartFootprintClosedEvent,
  ChartFootprintEvent,
  ChartFootprintFormingEvent,
  ChartFootprintRow,
} from '../src/shared/bridge/types';
import { waitTwoAnimationFrames } from './helpers/animationFrames';
import { chooseBarStyle } from './helpers/barStyleMenu';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { chartTab, EURUSD_CHART_ID, openThreeTabs } from './helpers/chartTabsPage';
import { listenerCount, pushEvent, STUB_M5_INTERVAL_MS, STUB_NOW } from './helpers/tauriStub';

/**
 * The volume footprint bar style on a chart behind another tab: the footprints the host publishes while the tab is
 * hidden wait for it, and the tab returns to the series holding the footprints a chart visible throughout would.
 */

/** The symbol and the interval the tab on screen draws, which the footprints of its chart belong to. */
const SYMBOL = 'EURUSD';
const TIMEFRAME = 'M5';
/** The opening time of the newest bar of the stub's M5 window, which the fixture footprints stand on. */
const NEWEST_BAR_OPEN_MS = STUB_NOW - STUB_M5_INTERVAL_MS;
/** The opening time of the bar before it, which the two-bar window holds a footprint for too. */
const OLDER_BAR_OPEN_MS = NEWEST_BAR_OPEN_MS - STUB_M5_INTERVAL_MS;
/** The row width the fixture's host resolved, in the symbol's ticks. */
const TICKS_PER_ROW = 10;
/** The volume both sides of a fixture row trade while the tab shows the chart. */
const SHOWN_VOLUME = 100;
/** The volume both sides of a fixture row trade in the window published while the tab is hidden. */
const HIDDEN_WINDOW_VOLUME = 200;
/** The volume both sides of a fixture row trade in the closed bar published while the tab is hidden. */
const HIDDEN_CLOSED_VOLUME = 300;
/** The volume both sides of the older bar's row trade in the forming read the hidden tab receives. */
const FORMING_OLDER_VOLUME = 400;
/** The volume both sides of the newest bar's row trade in the forming read the hidden tab receives. */
const FORMING_NEWEST_VOLUME = 500;
/** How long the pushed events are given to reach their listeners before the writes are read again. */
const SETTLE_MS = 250;

/** One row of a fixture footprint: the two prices it spans, and the volume both of its sides traded. */
function footprintRow(volume: number): ChartFootprintRow {
  const traded = volume.toFixed(2);
  return {
    row: 0,
    downPrice: '1.0852',
    upPrice: '1.0854',
    buyVolume: traded,
    sellVolume: traded,
    buyTrades: volume,
    sellTrades: volume,
    buyImbalance: false,
    sellImbalance: false,
  };
}

/** One bar's footprint, both sides of its single row trading `volume`, as the host sends it. */
function footprintBar(openMs: number, volume: number): ChartFootprintEvent['bars'][number] {
  const traded = volume.toFixed(2);
  return {
    openMs,
    rows: [footprintRow(volume)],
    buyVolume: traded,
    sellVolume: traded,
    buyTrades: volume,
    sellTrades: volume,
    poc: 0,
    vah: 0,
    val: 0,
    volume: 'real',
  };
}

/** The window the host publishes for the two newest bars of the stub's M5 window, each trading `volume`. */
function windowEvent(volume: number): ChartFootprintEvent {
  return {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    ticksPerRow: TICKS_PER_ROW,
    bars: [footprintBar(OLDER_BAR_OPEN_MS, volume), footprintBar(NEWEST_BAR_OPEN_MS, volume)],
    incompleteBefore: null,
    incomplete: [],
  };
}

/** The closed bar the host publishes right after a draw, whose footprint trades `volume`. */
function closedEvent(volume: number): ChartFootprintClosedEvent {
  const bars = [footprintBar(NEWEST_BAR_OPEN_MS, volume)];
  return { symbol: SYMBOL, timeframe: TIMEFRAME, ticksPerRow: TICKS_PER_ROW, bars };
}

/** The forming footprint the host republishes for the bar opening at `openMs`, trading `volume`. */
function formingEvent(openMs: number, volume: number): ChartFootprintFormingEvent {
  const bar = footprintBar(openMs, volume);
  return { symbol: SYMBOL, timeframe: TIMEFRAME, ticksPerRow: TICKS_PER_ROW, bar };
}

/** Pushes one footprint event of the EURUSD chart's own, which no other chart hears. */
function pushFootprintEvent(page: Page, event: string, payload: object): Promise<void> {
  return pushEvent(page, event, { chartId: EURUSD_CHART_ID, ...payload });
}

/** The writes the bar style series made, which a footprint that never reached it leaves as they were. */
interface BarStyleWrites {
  readonly data: number;
  readonly update: number;
}

/** The EURUSD chart's bar style series as its dev hook shows it: the points it holds and the writes they cost. */
interface BarStyleState {
  readonly points: readonly Record<string, unknown>[];
  readonly writes: BarStyleWrites;
}

/** The dev hook one chart exposes to the tests, which keeps answering while that chart's tab is hidden. */
interface ChartHook {
  barStyle(): BarStyleState;
}

/**
 * The EURUSD chart's own hook, taken while its tab is on screen: `window.__chartTests` lists only the charts on
 * screen, so its index 0 belongs to another chart as soon as the EURUSD tab is left.
 */
function eurusdChartHook(page: Page): Promise<JSHandle<ChartHook>> {
  return page.evaluateHandle(() => {
    const charts = (window as unknown as { __chartTests: readonly ChartHook[] }).__chartTests;
    return charts[0];
  });
}

/** The bar style series of the chart whose hook the test holds, as that hook shows it. */
function barStyleState(chart: JSHandle<ChartHook>): Promise<BarStyleState> {
  return chart.evaluate((hook) => hook.barStyle());
}

/** The bar style series' write counts. */
async function barStyleWrites(chart: JSHandle<ChartHook>): Promise<BarStyleWrites> {
  return (await barStyleState(chart)).writes;
}

/** The volume the buy side of a point's lowest footprint row traded, or NaN while the point holds no footprint. */
function rowVolumeOf(point: Record<string, unknown>): number {
  const footprint = point.footprint as { readonly rows: readonly { readonly buyVolume: number }[] } | undefined;
  return footprint?.rows[0]?.buyVolume ?? Number.NaN;
}

/** The volumes the footprints of the newest two bars trade, the older bar's first. */
async function newestRowVolumes(chart: JSHandle<ChartHook>): Promise<number[]> {
  const { points } = await barStyleState(chart);
  return points.slice(-2).map(rowVolumeOf);
}

test('a chart on a hidden tab holds the footprints it is published until its tab returns', async ({ page }) => {
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);
  await chooseBarStyle(page, 'Volume footprint');
  // Taken while the EURUSD tab is on screen, so the handle keeps that chart and not the one of a tab shown later.
  const chart = await eurusdChartHook(page);
  // A footprint event reaches no chart that has not subscribed yet, and the subscription lands after the click.
  await expect.poll(() => listenerCount(page, 'chart-footprint')).toBeGreaterThan(0);
  await pushFootprintEvent(page, 'chart-footprint', windowEvent(SHOWN_VOLUME));
  await expect.poll(() => newestRowVolumes(chart)).toEqual([SHOWN_VOLUME, SHOWN_VOLUME]);

  await chartTab(page, 'GBPUSD').click();
  await expectChartsDrawn(page, 1);
  await waitTwoAnimationFrames(page);
  const shownWrites = await barStyleWrites(chart);

  await pushFootprintEvent(page, 'chart-footprint', windowEvent(HIDDEN_WINDOW_VOLUME));
  await pushFootprintEvent(page, 'chart-footprint-closed', closedEvent(HIDDEN_CLOSED_VOLUME));
  await pushFootprintEvent(page, 'chart-footprint-forming', formingEvent(OLDER_BAR_OPEN_MS, FORMING_OLDER_VOLUME));
  await pushFootprintEvent(page, 'chart-footprint-forming', formingEvent(NEWEST_BAR_OPEN_MS, FORMING_NEWEST_VOLUME));
  await page.waitForTimeout(SETTLE_MS);

  expect(await barStyleWrites(chart)).toEqual(shownWrites);
  expect(await newestRowVolumes(chart)).toEqual([SHOWN_VOLUME, SHOWN_VOLUME]);

  await chartTab(page, 'EURUSD').click();
  await expect.poll(() => newestRowVolumes(chart)).toEqual([FORMING_OLDER_VOLUME, FORMING_NEWEST_VOLUME]);

  expect(await barStyleWrites(chart)).toEqual({ data: shownWrites.data + 1, update: shownWrites.update });
});
