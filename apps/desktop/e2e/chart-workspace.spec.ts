import { expect, test } from '@playwright/test';
import { gotoHarness, type HarnessWindow } from './helpers/harnessPage';
import { DEFAULT_TIMEFRAME } from '../src/shared/bridge/timeframes';

/**
 * One chart's workspace, created outside React: two workspaces share nothing, a level drag records its draft
 * and raises the trading sync tick by one, and the drag dispatches only through an open execution gate. Bridge
 * sessions on one shared part keep their own refs, stores and history requests. Settings and history records
 * keep their own chart id, loaded state and steps, and start on the chart id their caller names.
 */

test('two workspaces keep their own active tool and pending modification', async ({ page }) => {
  await gotoHarness(page, {});
  const isolation = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readWorkspaceIsolation();
  });
  expect(isolation).toEqual({
    firstTookItsTool: true,
    secondKeptDefaultTool: true,
    firstHoldsNoDraft: true,
    secondDraftSummary: 'position 1001 SL → 1.0800',
  });
});

test('a level drag records the draft and raises the trading sync tick by one', async ({ page }) => {
  await gotoHarness(page, {});
  const drag = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readLevelDragRecord();
  });
  expect(drag.tradingSyncTick).toBe(1);
  expect(drag.draftKind).toBe('positionModify');
  expect(drag.draftTargetId).toBe('1001');
  expect(drag.draftHasStopLoss).toBe(true);
  expect(drag.draftSummary.startsWith('position 1001 SL → ')).toBe(true);
});

test('a level drag dispatches only while the execution gate is open', async ({ page }) => {
  await gotoHarness(page, {});
  const dispatch = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readLevelDragDispatch();
  });
  expect(dispatch).toEqual({ dispatchedCount: 1, dispatchedKinds: ['positionModify'], tradingSyncTick: 3 });
});

test('two bridge sessions on one shared part keep their own symbol, generation and market store', async ({ page }) => {
  await gotoHarness(page, {});
  const sessions = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readBridgeSessionIsolation();
  });
  expect(sessions).toEqual({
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
  await gotoHarness(page, {});
  const pick = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readBridgeSessionIntervalPick();
  });
  expect(pick).toEqual({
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
  await gotoHarness(page, {});
  const pick = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readUnconnectedBridgeSessionPick();
  });
  expect(pick).toEqual({ requestCount: 0, loadingTimeframe: 'none', marketLoadingTimeframe: 'none' });
});

test('two settings records keep their own chart id and loaded state', async ({ page }) => {
  await gotoHarness(page, {});
  const isolation = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readChartSettingsRecordIsolation();
  });
  expect(isolation).toEqual({
    firstChartId: 'chart-one',
    secondChartId: 'none',
    firstScopeKey: 'chart-one\naccount-one\nEURUSD',
    secondHoldsNoState: true,
  });
});

test('a settings record starts on the chart id it was built for', async ({ page }) => {
  await gotoHarness(page, {});
  const record = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readChartSettingsRecordChartId();
  });
  expect(record).toEqual({ namedChartId: 'chart-one', unnamedChartId: 'none' });
});

test('two history records keep their own steps', async ({ page }) => {
  await gotoHarness(page, {});
  const isolation = await page.evaluate(async () => {
    const chartWorkspace = await (window as unknown as HarnessWindow).__E2E_HARNESS__.chartWorkspace();
    return chartWorkspace.readChartHistoryRecordIsolation();
  });
  expect(isolation.secondSteps).toEqual(isolation.freshSteps);
  expect(isolation.firstSteps).not.toEqual(isolation.freshSteps);
});
