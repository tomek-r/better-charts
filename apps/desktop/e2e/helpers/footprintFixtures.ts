import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import type { FootprintTablePaneState } from '../../src/features/chart/engine/barStyle/volumeFootprint/footprintTablePane';
import type { ChartFootprintEvent, ChartFootprintFormingEvent, ChartFootprintRow } from '../../src/shared/bridge/types';
import { openChartSettingsTab } from './chartSettingsDialog';
import { openChart } from './openChart';
import { chartScopeKey, gotoWithStub, STUB_M5_INTERVAL_MS, STUB_NOW } from './tauriStub';

/**
 * The options a volume footprint bar series starts on: the summary under the columns, the imbalance marks in each
 * side's colour, the point of control in white, the cells of each side graded through their own four shades in two
 * columns, and the value area marked. The engine's appearance starts on them, the series draws from them, and an
 * older saved appearance that holds none of them falls back to them.
 */
export const DEFAULT_FOOTPRINT_SETTINGS = {
  gradient: true,
  display: 'cluster',
  type: 'buySell',
  values: 'volume',
  sellShades: ['#ff99a0', '#f7525f', '#cc2f3c', '#801922'],
  buyShades: ['#5cc4b4', '#089981', '#056656', '#004d40'],
  showValueArea: true,
  stackedImbalance: { visible: false, count: 3 },
  showSummary: true,
  imbalanceHighlight: { visible: true, buyColor: '#089981', sellColor: '#F23645' },
  poc: { visible: true, color: '#ffffff' },
};

/** The summary table an appearance starts on: hidden, listing the six figures its rows show. */
export const DEFAULT_SUMMARY_TABLE_SETTINGS = {
  visible: false,
  rows: ['volume', 'volumeChange', 'buy', 'sell', 'delta', 'deltaShare'],
};

/** The account the stub reports, which the chart settings are keyed by. */
const STUB_ACCOUNT_KEY = '50123456@Broker-Demo';
/** The one EURUSD chart the summary table cases draw. */
const SUMMARY_TABLE_CHART = chartScopeKey(STUB_ACCOUNT_KEY, 'EURUSD');

/** The tick width the fixture host resolves its footprint rows at. */
const TICKS_PER_ROW = 10;
/** The two prices the fixture footprint's one row spans. */
const ROW_DOWN_PRICE = '1.0852';
const ROW_UP_PRICE = '1.0854';
/** The volume one trade of a fixture row carries, so each side's trade count follows its volume. */
const LOTS_PER_TRADE = 10;
/** The opening time of the newest bar of the stub's window. */
const NEWEST_BAR_OPEN_MS = STUB_NOW - STUB_M5_INTERVAL_MS;
/** The opening time of the bar before the newest one. */
const OLDER_BAR_OPEN_MS = NEWEST_BAR_OPEN_MS - STUB_M5_INTERVAL_MS;
/** The volumes the older fixture bar traded: buying 600 and selling 400. */
const OLDER_BUY_VOLUME = 600;
const OLDER_SELL_VOLUME = 400;
/** The volumes the newer fixture bar traded: buying 900 and selling 600, for a volume of 1.5K. */
const NEWEST_BUY_VOLUME = 900;
const NEWEST_SELL_VOLUME = 600;
/** The volumes a forming push trades on the newest bar: buying 1200 and selling 300, for a delta of 900. */
const REFINED_BUY_VOLUME = 1200;
const REFINED_SELL_VOLUME = 300;

/** The texts the newest column shows for the newer fixture bar. */
export const NEWEST_COLUMN_TEXTS = {
  volume: '1.5K',
  volumeChange: '+50.0%',
  buy: '900',
  sell: '600',
  delta: '300',
  deltaShare: '20.0%',
} as const;

/** The newest column's texts after the forming push: the same total, with the buy side 900 ahead. */
export const REFINED_NEWEST_COLUMN_TEXTS = {
  volume: '1.5K',
  volumeChange: '+50.0%',
  buy: '1.2K',
  sell: '300',
  delta: '900',
  deltaShare: '60.0%',
} as const;

/** One fixture row trading the given volumes on both sides. */
function fixtureRow(buyVolume: number, sellVolume: number): ChartFootprintRow {
  return {
    row: 0,
    downPrice: ROW_DOWN_PRICE,
    upPrice: ROW_UP_PRICE,
    buyVolume: buyVolume.toFixed(2),
    sellVolume: sellVolume.toFixed(2),
    buyTrades: buyVolume / LOTS_PER_TRADE,
    sellTrades: sellVolume / LOTS_PER_TRADE,
    buyImbalance: false,
    sellImbalance: false,
  };
}

/** One footprint bar with one row trading the given volumes. */
function footprintBar(openMs: number, buyVolume: number, sellVolume: number): ChartFootprintEvent['bars'][number] {
  return {
    openMs,
    rows: [fixtureRow(buyVolume, sellVolume)],
    buyVolume: buyVolume.toFixed(2),
    sellVolume: sellVolume.toFixed(2),
    buyTrades: buyVolume / LOTS_PER_TRADE,
    sellTrades: sellVolume / LOTS_PER_TRADE,
    poc: 0,
    vah: 0,
    val: 0,
    volume: 'real',
  };
}

/** The window the summary table cases read: the newest two bars of the stub's window, one footprint row each. */
function summaryTableFootprintEvent(): ChartFootprintEvent {
  return {
    symbol: 'EURUSD',
    timeframe: 'M5',
    ticksPerRow: TICKS_PER_ROW,
    bars: [
      footprintBar(OLDER_BAR_OPEN_MS, OLDER_BUY_VOLUME, OLDER_SELL_VOLUME),
      footprintBar(NEWEST_BAR_OPEN_MS, NEWEST_BUY_VOLUME, NEWEST_SELL_VOLUME),
    ],
    incompleteBefore: null,
    incomplete: [],
  };
}

/** The forming push that re-reads the newest bar at the refined volumes. */
export function refinedNewestBarEvent(): ChartFootprintFormingEvent {
  return {
    symbol: 'EURUSD',
    timeframe: 'M5',
    ticksPerRow: TICKS_PER_ROW,
    bar: footprintBar(NEWEST_BAR_OPEN_MS, REFINED_BUY_VOLUME, REFINED_SELL_VOLUME),
  };
}

/** The footprint summary table as the test hook shows it; null while the table is hidden. */
export function footprintSummaryTable(page: Page): Promise<FootprintTablePaneState | null> {
  return page.evaluate(() => window.__chartTest!.summaryTable());
}

/** The shown table's pane height in css px, or NaN while the table is hidden. */
export async function summaryTableHeight(page: Page): Promise<number> {
  return (await footprintSummaryTable(page))?.height ?? Number.NaN;
}

/** The texts of the table's newest column, or null while that bar has no footprint. */
export async function newestColumnTexts(page: Page): Promise<Record<string, string> | null> {
  const table = await footprintSummaryTable(page);
  return table?.columns.at(-1)?.texts ?? null;
}

/** How far the table's fitted height may round away from the rows it shows, in css px. */
const TABLE_HEIGHT_SLACK_PX = 1;

/** Waits until the summary table is hidden. */
export async function expectSummaryTableHidden(page: Page): Promise<void> {
  await expect.poll(() => footprintSummaryTable(page)).toBeNull();
}

/** Waits until the table's newest column writes `expected`. */
export async function expectNewestColumnTexts(page: Page, expected: Readonly<Record<string, string>>): Promise<void> {
  await expect.poll(() => newestColumnTexts(page)).toEqual(expected);
}

/** Waits until the shown table's pane height is within rounding of `expectedHeight` css px. */
export async function expectTableHeight(page: Page, expectedHeight: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await summaryTableHeight(page)) - expectedHeight))
    .toBeLessThanOrEqual(TABLE_HEIGHT_SLACK_PX);
}

/** Opens the chart with the footprint style saved on and the two-bar fixture window. */
export async function openSummaryTableChart(page: Page) {
  const collected = await gotoWithStub(page, {
    chartFootprintEvent: summaryTableFootprintEvent(),
    chartSettingOverrides: { [SUMMARY_TABLE_CHART]: { barStyle: 'volumeFootprint' } },
  });
  await openChart(page);
  return collected;
}

/** Opens the Symbol tab, ticks the summary table on and keeps that setting with OK. */
export async function saveSummaryTableOn(page: Page): Promise<void> {
  const dialog = await openChartSettingsTab(page, 'Symbol');
  await dialog.getByRole('checkbox', { name: 'Summary table', exact: true }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
}
