import { expect, test, type Page } from '@playwright/test';

import { accountIdentityKey } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import {
  expectNoErrors,
  gotoWithStub,
  storedChartGroups,
  stubInvocations,
  waitForBridgeListeners,
  wasInvoked,
  type RecordedInvoke,
  type StubChartGroup,
  type StubChartGroupChart,
  type StubChartSelection,
} from './helpers/tauriStub';

const ACCOUNT_LOGIN = '50123456';
const BROKER_SERVER = 'Broker-Demo';
const TAB_ONE_NAME = 'Scalp';
const TAB_TWO_NAME = 'Swings';
const FOUR_PANE_LAYOUT_ID = 'rows-2-2';
const RAPID_SWITCHES = 6;

/** What the bridge answers a chart whose symbol and timeframe have not resolved yet. */
const NULL_SNAPSHOT = { symbol: null, timeframe: null, complete: false, candles: [] };

const CROSSHAIR_SYNC = { symbol: false, interval: false, crosshair: true, time: false, dateRange: false };

function accountKey(): string {
  const key = accountIdentityKey(ACCOUNT_LOGIN, BROKER_SERVER);
  if (key === undefined) {
    throw new Error('The stub account has no identity key.');
  }
  return key;
}

const ACCOUNT_KEY = accountKey();

function stubChart(chartId: string, symbol: string, timeframe: string): StubChartGroupChart {
  const selection: StubChartSelection = { symbol, timeframe };
  return { chartId, templateId: 'default', selections: { [ACCOUNT_KEY]: selection } };
}

function stubGroup(
  groupId: string,
  name: string,
  activeChartId: string,
  isActive: boolean,
  charts: readonly StubChartGroupChart[],
): StubChartGroup {
  return {
    groupId,
    name,
    layoutId: FOUR_PANE_LAYOUT_ID,
    layoutSizes: null,
    sync: CROSSHAIR_SYNC,
    activeChartId,
    isActive,
    charts: [...charts],
  };
}

function seededGroups(): StubChartGroup[] {
  return [
    stubGroup('tab-1', TAB_ONE_NAME, 't1-c1', true, [
      stubChart('t1-c1', 'EURUSD', 'M5'),
      stubChart('t1-c2', 'GBPUSD', 'M15'),
      stubChart('t1-c3', 'USDJPY', 'H1'),
      stubChart('t1-c4', 'AUDUSD', 'H4'),
    ]),
    stubGroup('tab-2', TAB_TWO_NAME, 't2-c1', false, [
      stubChart('t2-c1', 'US100.pro', 'T1000'),
      stubChart('t2-c2', 'GOLD.pro', 'R400'),
      stubChart('t2-c3', 'DE30.pro', 'R400'),
      stubChart('t2-c4', 'BTCUSD', 'H4'),
    ]),
  ];
}

function validText(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function invocationsOf(invocations: readonly RecordedInvoke[], cmd: string): number {
  return invocations.filter((entry) => entry.cmd === cmd).length;
}

/** Every saved selection the stub's backend holds that is missing a symbol or a timeframe. */
async function invalidStoredSelections(page: Page): Promise<string[]> {
  const groups = await storedChartGroups(page);
  return groups.flatMap((group) =>
    group.charts.flatMap((chart) =>
      Object.values(chart.selections)
        .filter((selection) => !validText(selection.symbol) || !validText(selection.timeframe))
        .map((selection) => `${group.groupId}/${chart.chartId}: ${String(selection.symbol)} ${selection.timeframe}`),
    ),
  );
}

/**
 * A poisoned selection shown as `"null null"`, or a chart refusing to open, must never
 * appear. A `"Waiting for symbol"` notice may show while the chart waits for its bars, so
 * the auto-retrying `toHaveCount(0)` asserts it does not stay stuck once they arrive.
 */
async function expectNoNullNotices(page: Page): Promise<void> {
  await expect(page.getByText(/null null/)).toHaveCount(0);
  await expect(page.getByText(/cannot be opened/i)).toHaveCount(0);
}

test('a null snapshot leaves no "null null" notice and rapid tab switches keep valid symbols', async ({ page }) => {
  const collected = await gotoWithStub(page, {
    chartGroups: seededGroups(),
    responses: { get_market_snapshot: NULL_SNAPSHOT },
  });
  await waitForBridgeListeners(page);

  await expect.poll(async () => (await wasInvoked(page, 'get_market_snapshot')) !== undefined).toBe(true);
  await expect.poll(async () => (await wasInvoked(page, 'get_market_snapshot')) !== undefined).toBe(true);
  await expectNoNullNotices(page);

  const showsBefore = invocationsOf(await stubInvocations(page), 'show_charts');
  for (let turn = 0; turn < RAPID_SWITCHES; turn += 1) {
    await page.getByText(TAB_TWO_NAME).first().click();
    await page.getByText(TAB_ONE_NAME).first().click();
  }
  await expect.poll(async () => invocationsOf(await stubInvocations(page), 'show_charts')).toBeGreaterThan(showsBefore);

  await expectNoNullNotices(page);
  await expect(page.locator('main.dashboard')).toBeVisible();
  expect(await wasInvoked(page, 'show_charts')).toBeDefined();
  expect(await invalidStoredSelections(page)).toEqual([]);
  expectNoErrors(collected);
});
