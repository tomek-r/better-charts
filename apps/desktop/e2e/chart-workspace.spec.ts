import { expect, test, type Page } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';
import type { E2EHarnessMap } from './harnessEntry';
import { DEFAULT_TIMEFRAME } from '../src/shared/bridge/timeframes';

const UNKNOWN_CHART_KEY = 'open-chart-missing';

type ChartWorkspace = Awaited<ReturnType<E2EHarnessMap['chartWorkspace']>>;

// Only the reports read through the dynamic lookup below belong here, so every read stays typed.
type ChartWorkspaceReportName = Extract<
  keyof ChartWorkspace,
  | 'readActiveChartSelection'
  | 'readBridgeSessionIntervalPick'
  | 'readBridgeSessionIsolation'
  | 'readChartHistoryRecordIsolation'
  | 'readChartSettingsRecordChartId'
  | 'readChartSettingsRecordIsolation'
  | 'readLevelDragDispatch'
  | 'readLevelDragRecord'
  | 'readOpenChartIsolation'
  | 'readOpenChartsStartup'
  | 'readUnconnectedBridgeSessionPick'
  | 'readWorkspaceIsolation'
>;
type ChartWorkspaceReport<Name extends ChartWorkspaceReportName> = Awaited<ReturnType<ChartWorkspace[Name]>>;

// The harness entry calls `@tauri-apps/api`, so the tauri stub is installed with its default options.
async function readChartWorkspaceReport<Name extends ChartWorkspaceReportName>(
  page: Page,
  reportName: Name,
): Promise<ChartWorkspaceReport<Name>> {
  await gotoHarness(page, {});
  // The report name crosses the page boundary as a plain string, so the declared report type is restored here.
  const report = await page.evaluate(async (name: string) => {
    const workspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    const reads = workspace as unknown as Record<string, () => Promise<unknown>>;
    return await reads[name].call(workspace);
  }, reportName);
  return report as ChartWorkspaceReport<Name>;
}

test('two workspaces keep their own active tool and pending modification', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readWorkspaceIsolation')).toEqual({
    firstTookItsTool: true,
    secondKeptDefaultTool: true,
    firstHoldsNoDraft: true,
    secondDraftSummary: 'position 1001 SL → 1.0800',
  });
});

test('a level drag records the draft and raises the trading sync tick by one', async ({ page }) => {
  const drag = await readChartWorkspaceReport(page, 'readLevelDragRecord');
  expect(drag.tradingSyncTick).toBe(1);
  expect(drag.draftKind).toBe('positionModify');
  expect(drag.draftTargetId).toBe('1001');
  expect(drag.draftHasStopLoss).toBe(true);
  expect(drag.draftSummary.startsWith('position 1001 SL → ')).toBe(true);
});

test('a level drag dispatches only while the execution gate is open', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readLevelDragDispatch')).toEqual({
    dispatchedCount: 1,
    dispatchedKinds: ['positionModify'],
    tradingSyncTick: 3,
  });
});

test('two bridge sessions on one shared part keep their own symbol, generation and market store', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readBridgeSessionIsolation')).toEqual({
    firstCurrentSymbol: 'EURUSD',
    secondCurrentSymbol: 'none',
    firstRequestGeneration: 3,
    secondRequestGeneration: 0,
    firstChartError: 'history unavailable',
    secondChartError: 'none',
    sharesConnectionStore: true,
    sharesMarketStore: false,
  });
});

test('an interval pick asks only its own session adapter and leaves the other loading timeframe', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readBridgeSessionIntervalPick')).toEqual({
    firstRequestCount: 1,
    secondRequestCount: 0,
    firstRequestSymbol: 'EURUSD',
    firstRequestTimeframe: DEFAULT_TIMEFRAME,
    firstRequestBarsFinite: true,
    firstLoadingTimeframe: DEFAULT_TIMEFRAME,
    secondLoadingTimeframe: 'none',
    secondMarketLoadingTimeframe: 'none',
  });
});

test('a pick while the bridge is not connected asks nothing', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readUnconnectedBridgeSessionPick')).toEqual({
    requestCount: 0,
    loadingTimeframe: 'none',
    marketLoadingTimeframe: 'none',
  });
});

test('two settings records keep their own chart id and loaded state', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readChartSettingsRecordIsolation')).toEqual({
    firstChartId: 'chart-one',
    secondChartId: 'none',
    firstScopeKey: 'chart-one\naccount-one\nEURUSD',
    secondHoldsNoState: true,
  });
});

test('a settings record starts on the chart id it was built for', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readChartSettingsRecordChartId')).toEqual({
    namedChartId: 'chart-one',
    unnamedChartId: 'none',
  });
});

test('two history records keep their own steps', async ({ page }) => {
  const isolation = await readChartWorkspaceReport(page, 'readChartHistoryRecordIsolation');
  expect(isolation.secondSteps).toEqual(isolation.freshSteps);
  expect(isolation.firstSteps).not.toEqual(isolation.freshSteps);
});

test('the open charts start on one chart, which is the active one', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readOpenChartsStartup')).toEqual({
    chartCount: 1,
    activeKeyNamesItsChart: true,
    activeChartIsTheOnlyChart: true,
  });
});

test('two open charts on one shared part share only its connection store', async ({ page }) => {
  expect(await readChartWorkspaceReport(page, 'readOpenChartIsolation')).toEqual({
    distinctWorkspaces: true,
    distinctSessions: true,
    distinctSettings: true,
    distinctHistories: true,
    distinctMarketStores: true,
    sharedConnectionStore: true,
  });
});

test('the active chart follows the active key and an unknown key is refused by name', async ({ page }) => {
  const selection = await readChartWorkspaceReport(page, 'readActiveChartSelection');
  expect(selection.followedSecondChart).toBe(true);
  expect(selection.unknownKeyError).toContain(UNKNOWN_CHART_KEY);
});
