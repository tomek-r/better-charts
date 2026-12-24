import { expect, test, type Page } from '@playwright/test';
import {
  expectNoErrors,
  gotoWithStub,
  STUB_CHART_ID,
  storedChartGroups,
  type StubChartGroup,
  type StubInternals,
} from './helpers/tauriStub';

/** The account key the spec scopes its chart selections with. */
const ACCOUNT_KEY = 'acct-50123456';

/** The most charts one group holds: one per pane of the widest layout. */
const GROUP_CHART_LIMIT = 8;

/** The refusals the chart group commands answer with, as the app's own backend refuses. */
const CHART_NOT_SAVED = 'This chart is no longer saved';
const GROUP_NOT_OPEN = 'This chart group is no longer open';
const GROUP_FULL = 'A chart group cannot hold more charts';

/** What one stub command answered: its value, and the message it refused with, empty when it resolved. */
interface CommandOutcome {
  value: unknown;
  refusal: string;
}

/** Calls one stub command in the page, answering its value or the message it refused with. */
async function commandOutcome(page: Page, cmd: string, args: Record<string, unknown> = {}): Promise<CommandOutcome> {
  return page.evaluate(
    async ([command, commandArgs]) => {
      try {
        const value = await (window as unknown as StubInternals).__TAURI_INTERNALS__.invoke(command, commandArgs);
        return { value, refusal: '' };
      } catch (error) {
        return { value: null, refusal: error instanceof Error ? error.message : String(error) };
      }
    },
    [cmd, args] as [string, Record<string, unknown>],
  );
}

/** The message `cmd` refused with in the page; nothing means the command resolved. */
async function refusalOf(page: Page, cmd: string, args: Record<string, unknown>): Promise<string> {
  return (await commandOutcome(page, cmd, args)).refusal;
}

/** The groups `load_chart_groups` answers right now, which a refusal fails the spec on. */
async function loadedGroups(page: Page): Promise<StubChartGroup[]> {
  const outcome = await commandOutcome(page, 'load_chart_groups');
  expect(outcome.refusal).toBe('');
  return outcome.value as StubChartGroup[];
}

/** Opens the app unconnected, so only the spec's own calls change the groups. */
function openUnconnected(
  page: Page,
  options: Parameters<typeof gotoWithStub>[1] = {},
): ReturnType<typeof gotoWithStub> {
  return gotoWithStub(page, {
    ...options,
    responses: { get_bridge_status: { state: 'disconnected' }, get_account_snapshot: null },
  });
}

/** The group of a backend with nothing saved, with the fields a spec changed. */
function stubGroup(overrides: Partial<StubChartGroup> = {}): StubChartGroup {
  return {
    groupId: 'stub-group',
    name: null,
    layoutId: 'single',
    layoutSizes: null,
    sync: { symbol: false, interval: false, crosshair: true, time: false, dateRange: false },
    activeChartId: STUB_CHART_ID,
    isActive: true,
    charts: [{ chartId: STUB_CHART_ID, templateId: 'default', selections: {} }],
    ...overrides,
  };
}

test('starts from one active group holding the default chart', async ({ page }) => {
  const collected = await openUnconnected(page);
  expect(await loadedGroups(page)).toEqual([stubGroup()]);
  expectNoErrors(collected);
});

test('keeps a saved selection and a saved group across a reload', async ({ page }) => {
  await openUnconnected(page);
  const sync = { symbol: true, interval: true, crosshair: true, time: false, dateRange: false };
  await commandOutcome(page, 'save_chart_selection', {
    chartId: STUB_CHART_ID,
    accountKey: ACCOUNT_KEY,
    symbol: 'EURUSD',
    timeframe: 'M15',
  });
  await commandOutcome(page, 'save_chart_group', { groupId: 'stub-group', name: 'Majors', sync });
  const saved = stubGroup({
    name: 'Majors',
    sync,
    charts: [
      {
        chartId: STUB_CHART_ID,
        templateId: 'default',
        selections: { [ACCOUNT_KEY]: { symbol: 'EURUSD', timeframe: 'M15' } },
      },
    ],
  });
  await page.reload();
  await expect(page.locator('main.dashboard')).toBeVisible();
  expect(await storedChartGroups(page)).toEqual([saved]);
  expect(await loadedGroups(page)).toEqual([saved]);
});

test('seeds the saved groups a spec names and numbers a new chart after them', async ({ page }) => {
  const seeded = stubGroup({
    charts: [
      { chartId: STUB_CHART_ID, templateId: 'default', selections: {} },
      { chartId: 'stub-chart-2', templateId: 'default', selections: {} },
    ],
  });
  await openUnconnected(page, { chartGroups: [seeded] });
  expect(await loadedGroups(page)).toEqual([seeded]);
  const created = await commandOutcome(page, 'create_chart', { groupId: 'stub-group' });
  expect(created.value).toEqual({ chartId: 'stub-chart-3', templateId: 'default', selections: {} });
});

test('numbers the charts create_chart appends and refuses the ninth', async ({ page }) => {
  await openUnconnected(page);
  const created: unknown[] = [];
  for (let chartNumber = 2; chartNumber <= GROUP_CHART_LIMIT; chartNumber += 1) {
    created.push((await commandOutcome(page, 'create_chart', { groupId: 'stub-group' })).value);
  }
  expect(created).toEqual([
    { chartId: 'stub-chart-2', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-3', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-4', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-5', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-6', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-7', templateId: 'default', selections: {} },
    { chartId: 'stub-chart-8', templateId: 'default', selections: {} },
  ]);
  expect(await refusalOf(page, 'create_chart', { groupId: 'stub-group' })).toBe(GROUP_FULL);
  const [group] = await loadedGroups(page);
  expect(group.charts).toHaveLength(GROUP_CHART_LIMIT);
});

test('refuses a selection for an unknown chart and an edit of an unknown group', async ({ page }) => {
  await openUnconnected(page);
  const unknownGroup = { groupId: 'stub-group-404' };
  const unknownChart = { chartId: 'stub-chart-404', accountKey: ACCOUNT_KEY, symbol: 'EURUSD', timeframe: 'M5' };
  expect(await refusalOf(page, 'save_chart_selection', unknownChart)).toBe(CHART_NOT_SAVED);
  expect(await refusalOf(page, 'save_chart_group', { ...unknownGroup, name: 'Gone' })).toBe(GROUP_NOT_OPEN);
  expect(await refusalOf(page, 'create_chart', unknownGroup)).toBe(GROUP_NOT_OPEN);
});
