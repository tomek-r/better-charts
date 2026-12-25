import { expect, test, type Page } from '@playwright/test';
import {
  expectNoErrors,
  gotoWithStub,
  STUB_CHART_ID,
  storedChartGroups,
  type StubChartGroup,
  type StubInternals,
  type TauriStubOptions,
} from './helpers/tauriStub';

const ACCOUNT_KEY = 'acct-50123456';

/** The most charts one group holds: one per pane of the widest layout. */
const GROUP_CHART_LIMIT = 8;

/** The refusals the chart group commands answer with, as the app's own backend refuses. */
const CHART_NOT_SAVED = 'This chart is no longer saved';
const GROUP_NOT_OPEN = 'This chart group is no longer open';
const GROUP_FULL = 'A chart group cannot hold more charts';

/** Calls one stub command in the page, answering its value or the message it refused with. */
function invokeInPage(page: Page, cmd: string, args: Record<string, unknown> = {}) {
  return page.evaluate(
    async ([name, commandArgs]) => {
      const internals = (window as unknown as StubInternals).__TAURI_INTERNALS__;
      try {
        return { value: await internals.invoke(name, commandArgs), refusal: '' };
      } catch (error) {
        return { value: null, refusal: error instanceof Error ? error.message : String(error) };
      }
    },
    [cmd, args] as [string, Record<string, unknown>],
  );
}

/** The groups `load_chart_groups` answers right now; a refusal fails the spec. */
async function loadedGroups(page: Page): Promise<StubChartGroup[]> {
  const outcome = await invokeInPage(page, 'load_chart_groups');
  expect(outcome.refusal).toBe('');
  return outcome.value as StubChartGroup[];
}

/** Opens the app unconnected, so only the spec's own calls change the saved groups. */
function openUnconnected(page: Page, options: TauriStubOptions = {}) {
  const responses = { get_bridge_status: { state: 'disconnected' }, get_account_snapshot: null };
  return gotoWithStub(page, { ...options, responses });
}

function newChart(chartId: string) {
  return { chartId, templateId: 'default', selections: {} };
}

/** The group of a backend with nothing saved, whose fields a spec overrides. */
const DEFAULT_GROUP: StubChartGroup = {
  groupId: 'stub-group',
  name: null,
  layoutId: 'single',
  layoutSizes: null,
  sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
  activeChartId: STUB_CHART_ID,
  isActive: true,
  charts: [newChart(STUB_CHART_ID)],
};

test('starts from one active group holding the default chart', async ({ page }) => {
  const collected = await openUnconnected(page);
  expect(await loadedGroups(page)).toEqual([DEFAULT_GROUP]);
  expectNoErrors(collected);
});

test('keeps a saved selection and a saved group across a reload', async ({ page }) => {
  await openUnconnected(page);
  const sync = { symbol: true, interval: true, crosshair: true, time: false, dateRange: false };
  const selection = { symbol: 'EURUSD', timeframe: 'M15' };
  await invokeInPage(page, 'save_chart_selection', { chartId: STUB_CHART_ID, accountKey: ACCOUNT_KEY, ...selection });
  await invokeInPage(page, 'save_chart_group', { groupId: 'stub-group', name: 'Majors', sync });
  const savedChart = { ...newChart(STUB_CHART_ID), selections: { [ACCOUNT_KEY]: selection } };
  const saved = { ...DEFAULT_GROUP, name: 'Majors', sync, charts: [savedChart] };
  await page.reload();
  await expect(page.locator('main.dashboard')).toBeVisible();
  expect(await storedChartGroups(page)).toEqual([saved]);
  expect(await loadedGroups(page)).toEqual([saved]);
});

test('seeds the saved groups a spec names and numbers a new chart after them', async ({ page }) => {
  const seeded = { ...DEFAULT_GROUP, charts: [newChart(STUB_CHART_ID), newChart('stub-chart-2')] };
  await openUnconnected(page, { chartGroups: [seeded] });
  expect(await loadedGroups(page)).toEqual([seeded]);
  const created = await invokeInPage(page, 'create_chart', { groupId: 'stub-group' });
  expect(created.value).toEqual(newChart('stub-chart-3'));
});

test('numbers the charts create_chart appends and refuses the ninth', async ({ page }) => {
  await openUnconnected(page);
  const created: unknown[] = [];
  for (let chartNumber = 2; chartNumber <= GROUP_CHART_LIMIT; chartNumber += 1) {
    created.push((await invokeInPage(page, 'create_chart', { groupId: 'stub-group' })).value);
  }
  expect(created).toEqual([
    newChart('stub-chart-2'),
    newChart('stub-chart-3'),
    newChart('stub-chart-4'),
    newChart('stub-chart-5'),
    newChart('stub-chart-6'),
    newChart('stub-chart-7'),
    newChart('stub-chart-8'),
  ]);
  expect((await invokeInPage(page, 'create_chart', { groupId: 'stub-group' })).refusal).toBe(GROUP_FULL);
  expect((await loadedGroups(page))[0].charts).toHaveLength(GROUP_CHART_LIMIT);
});

test('refuses a selection for an unknown chart and an edit of an unknown group', async ({ page }) => {
  await openUnconnected(page);
  const unknownGroup = { groupId: 'stub-group-404' };
  const unknownChart = { chartId: 'stub-chart-404', accountKey: ACCOUNT_KEY, symbol: 'EURUSD', timeframe: 'M5' };
  const renamedGroup = { ...unknownGroup, name: 'Gone' };
  expect((await invokeInPage(page, 'save_chart_selection', unknownChart)).refusal).toBe(CHART_NOT_SAVED);
  expect((await invokeInPage(page, 'save_chart_group', renamedGroup)).refusal).toBe(GROUP_NOT_OPEN);
  expect((await invokeInPage(page, 'create_chart', unknownGroup)).refusal).toBe(GROUP_NOT_OPEN);
});
