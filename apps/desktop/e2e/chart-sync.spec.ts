import { expect, test, type Page } from '@playwright/test';
import type { ChartGroup, ChartSelection, ChartSync } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { CHART_LAYOUTS } from '../src/features/chart/layout/chartLayouts';
import { createOpenChartActions } from '../src/features/open-charts/openChartActions';
import type { OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields } from '../src/features/open-charts/openChartsStore';
import { layoutLabel } from '../src/features/open-charts/layoutMenu/layoutLabel';
import { chartPicksOf } from '../src/features/open-charts/syncedChartPicks';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID } from './helpers/chartGridPage';
import { layoutOf } from './helpers/chartLayoutFixtures';
import { layoutMenu, openLayoutMenu, syncSwitch } from './helpers/chartLayoutMenuPage';
import {
  createdChartId,
  GROUP_ID,
  minimalChart,
  recordingBackend,
  settleSends,
  testChartSession,
  TWO_PANE_LAYOUT_ID,
} from './helpers/openChartsWindow';
import { answerSymbolSearch, chooseSearchResult, openSymbolSearch } from './helpers/panel';
import { savedGroupOf, savedSelections } from './helpers/savedChartGroups';
import { timeframeButton } from './helpers/startupChart';
import { brokerSymbolFixture, gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

/** The layout the window draws three charts of. */
const THREE_PANE_LAYOUT_ID = 'columns-1-1-1';
/** The account the fixtures' sessions know, and the key their selections are saved under. */
const ACCOUNT = { accountLogin: '1001', brokerServer: 'Broker-Demo' };
const ACCOUNT_KEY = '1001@Broker-Demo';
/** The selections the fixture charts show. */
const EURUSD_M5: ChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };
const GBPUSD_M15: ChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };
const USDJPY_H1: ChartSelection = { symbol: 'USDJPY', timeframe: 'H1' };
/** The selections the two column group's charts show, the fixture most of the specs start from. */
const TWO_COLUMN_SELECTIONS = [EURUSD_M5, GBPUSD_M15];
/** The switches of a group that syncs nothing yet, and the switches the specs turn on. */
const NO_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };
const SYMBOL_SYNC: ChartSync = { ...NO_SYNC, symbol: true };
const SYMBOL_AND_INTERVAL_SYNC: ChartSync = { ...NO_SYNC, symbol: true, interval: true };

/** A group on `layoutId` whose charts show `selections` in order, the first chart active. */
function groupOf(layoutId: string, selections: readonly ChartSelection[], sync: ChartSync): ChartGroup {
  const layout = layoutOf(layoutId);
  return {
    groupId: GROUP_ID,
    name: undefined,
    isActive: true,
    activeChartId: 'chart-1',
    sizes: evenLayoutSizes(layout),
    layout,
    charts: selections.map((selection, index) => ({
      chartId: `chart-${index + 1}`,
      templateId: 'default',
      selections: new Map([[ACCOUNT_KEY, selection]]),
    })),
    sync,
  };
}

/** One pick a recorded chart session was asked for. */
type RecordedPick =
  | { readonly cmd: 'chooseSymbolByName'; readonly symbol: string }
  | { readonly cmd: 'requestInterval'; readonly wire: string };

/** One open chart and the picks its session was asked for, oldest first. */
type RecordedChart = { readonly chart: OpenChart; readonly picks: RecordedPick[] };

/** What a window's backend answers differently from the recorded one. */
type BackendOverrides = Partial<ChartGroupsBackend>;

/** One chart whose session records the picks it is asked for, showing `shown` for the fixture's account. */
function recordedChart(key: string, shown: ChartSelection): RecordedChart {
  const picks: RecordedPick[] = [];
  const session = testChartSession({
    shown,
    account: ACCOUNT,
    actions: {
      chooseSymbolByName: async (symbol: string) => {
        picks.push({ cmd: 'chooseSymbolByName', symbol });
      },
      requestInterval: async (wire: string) => {
        picks.push({ cmd: 'requestInterval', wire });
      },
    },
  });
  return { chart: { ...minimalChart(key), session }, picks };
}

/** A window of `charts` over `group`, recording its sends, its saved switches, its failures and the picks. */
function openRecordedWindow(charts: readonly RecordedChart[], group: ChartGroup, overrides: BackendOverrides = {}) {
  const probe = recordingBackend({ loadGroups: async () => [group], ...overrides });
  const saved: ChartSync[] = [];
  const recordSave = async (savedGroup: ChartGroup): Promise<void> => {
    saved.push(savedGroup.sync);
    await probe.backend.saveGroup(savedGroup);
  };
  const backend: ChartGroupsBackend = { ...probe.backend, saveGroup: recordSave };
  const store = createFieldStore<OpenChartsFields>({
    charts: charts.map((entry) => entry.chart),
    activeKey: group.activeChartId,
    group,
    groups: [group],
  });
  const failures: unknown[] = [];
  const actions = createOpenChartActions({
    store,
    backend,
    openChart: (_groups, chart) => recordedChart(chart.chartId, EURUSD_M5).chart,
    onFailed: (error: unknown) => {
      failures.push(error);
    },
  });
  const picksOf = (key: string): readonly RecordedPick[] => {
    const entry = charts.find((candidate) => candidate.chart.key === key);
    if (entry === undefined) {
      throw new Error(`The recorded window holds no chart "${key}".`);
    }
    return entry.picks;
  };
  const openKeys = (): readonly string[] => store.getState().charts.map((chart) => chart.key);
  return { store, sends: probe.sends, saved, failures, actions, picksOf, openKeys };
}

/** A window whose group on `layoutId` shows `selections` in its charts, which show the same selections. */
function openGroupWindow(
  layoutId: string,
  selections: readonly ChartSelection[],
  sync: ChartSync,
  overrides: BackendOverrides = {},
) {
  const charts = selections.map((selection, index) => recordedChart(`chart-${index + 1}`, selection));
  return openRecordedWindow(charts, groupOf(layoutId, selections, sync), overrides);
}

test('setSync puts the switches on the group at once and saves it once on the next turn', async () => {
  const recordedWindow = openGroupWindow(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SELECTIONS, NO_SYNC);
  const before = recordedWindow.store.getState().group;

  recordedWindow.actions.setSync(SYMBOL_AND_INTERVAL_SYNC);

  expect(recordedWindow.store.getState().group?.sync).toEqual(SYMBOL_AND_INTERVAL_SYNC);
  expect(recordedWindow.store.getState().group).not.toBe(before);
  expect(recordedWindow.saved).toEqual([]);

  await settleSends();

  expect(recordedWindow.saved).toEqual([SYMBOL_AND_INTERVAL_SYNC]);
  expect(recordedWindow.failures).toEqual([]);
});

test('turning the symbol and interval switches on hands them to every other open chart', async () => {
  const recordedWindow = openGroupWindow(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SELECTIONS, NO_SYNC);

  recordedWindow.actions.setSync(SYMBOL_AND_INTERVAL_SYNC);
  await settleSends();

  expect(recordedWindow.picksOf('chart-1')).toEqual([]);
  expect(recordedWindow.picksOf('chart-2')).toEqual([
    { cmd: 'chooseSymbolByName', symbol: 'EURUSD' },
    { cmd: 'requestInterval', wire: 'M5' },
  ]);
});

test('turning the symbol and interval switches off changes no chart', async () => {
  const recordedWindow = openGroupWindow(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SELECTIONS, SYMBOL_AND_INTERVAL_SYNC);

  recordedWindow.actions.setSync(NO_SYNC);
  await settleSends();

  expect(recordedWindow.picksOf('chart-1')).toEqual([]);
  expect(recordedWindow.picksOf('chart-2')).toEqual([]);
  expect(recordedWindow.store.getState().group?.sync).toEqual(NO_SYNC);
  expect(recordedWindow.saved).toEqual([NO_SYNC]);
});

test('a refused save of the switches is reported and leaves them on the group', async () => {
  const refusal = new Error('the window could not save its group');
  const recordedWindow = openGroupWindow(TWO_PANE_LAYOUT_ID, TWO_COLUMN_SELECTIONS, NO_SYNC, {
    saveGroup: async () => {
      throw refusal;
    },
  });

  recordedWindow.actions.setSync(SYMBOL_SYNC);
  await settleSends();

  expect(recordedWindow.failures).toEqual([refusal]);
  expect(recordedWindow.store.getState().group?.sync).toEqual(SYMBOL_SYNC);
});

test('a layout change keeps the switches the window took and saves them with its group', async () => {
  const recordedWindow = openGroupWindow('single', [EURUSD_M5], NO_SYNC);

  recordedWindow.actions.setSync(SYMBOL_SYNC);
  await settleSends();
  recordedWindow.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();

  expect(recordedWindow.failures).toEqual([]);
  expect(recordedWindow.store.getState().group?.sync).toEqual(SYMBOL_SYNC);
  expect(recordedWindow.saved.at(-1)).toEqual(SYMBOL_SYNC);
  expect(recordedWindow.openKeys()).toEqual(['chart-1', createdChartId(1)]);
});

test('a chart the layout hid takes the active chart symbol when it comes back while symbol sync is on', async () => {
  const recordedWindow = openGroupWindow(THREE_PANE_LAYOUT_ID, [EURUSD_M5, GBPUSD_M15, GBPUSD_M15], SYMBOL_SYNC);

  recordedWindow.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(recordedWindow.openKeys()).toEqual(['chart-1', 'chart-2']);

  const before = recordedWindow.sends.length;
  recordedWindow.actions.changeLayout(layoutOf(THREE_PANE_LAYOUT_ID));
  await settleSends();

  expect(recordedWindow.failures).toEqual([]);
  expect(recordedWindow.openKeys()).toEqual(['chart-1', 'chart-2', 'chart-3']);
  expect(recordedWindow.sends.slice(before).filter((send) => send.cmd === 'saveSelection')).toEqual([
    { cmd: 'saveSelection', chartId: 'chart-3', accountKey: ACCOUNT_KEY, symbol: 'EURUSD', timeframe: 'M15' },
  ]);
});

test('a chart the layout creates is seeded with the symbol its active chart shows now', async () => {
  const recordedWindow = openRecordedWindow(
    [recordedChart('chart-1', USDJPY_H1)],
    groupOf('single', [EURUSD_M5], NO_SYNC),
  );

  recordedWindow.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();

  expect(recordedWindow.failures).toEqual([]);
  expect(recordedWindow.sends.filter((send) => send.cmd === 'saveSelection')).toEqual([
    { cmd: 'saveSelection', chartId: createdChartId(1), accountKey: ACCOUNT_KEY, symbol: 'USDJPY', timeframe: 'H1' },
  ]);
});

/** One chart whose symbol picks record at once and never answer, as a pick still on its way to the bridge. */
function pendingSymbolChart(key: string, shown: ChartSelection): RecordedChart {
  const picks: RecordedPick[] = [];
  const session = testChartSession({
    shown,
    account: ACCOUNT,
    actions: {
      chooseSymbolByName: (symbol: string) => {
        picks.push({ cmd: 'chooseSymbolByName', symbol });
        return new Promise<void>(() => undefined);
      },
    },
  });
  return { chart: { ...minimalChart(key), session }, picks };
}

/** The symbols each of three pending charts was asked to pick after two quick picks, under `sync`. */
function symbolsPickedAfterTwoPicks(sync: ChartSync): string[][] {
  const active = pendingSymbolChart('chart-1', EURUSD_M5);
  const recorded = [active, pendingSymbolChart('chart-2', GBPUSD_M15), pendingSymbolChart('chart-3', USDJPY_H1)];
  const picks = chartPicksOf({ activeChart: active.chart, charts: recorded.map((entry) => entry.chart), sync });
  void picks.chooseSymbolByName('USDJPY');
  void picks.chooseSymbolByName('GBPUSD');
  return recorded.map((entry) =>
    entry.picks.flatMap((pick) => (pick.cmd === 'chooseSymbolByName' ? [pick.symbol] : [])),
  );
}

test('a symbol pick reaches every synced chart in the same turn, so a later pick never overtakes an earlier', () => {
  expect(symbolsPickedAfterTwoPicks(SYMBOL_SYNC)).toEqual([
    ['USDJPY', 'GBPUSD'],
    ['USDJPY', 'GBPUSD'],
    ['USDJPY', 'GBPUSD'],
  ]);
});

test('with both switches off a symbol pick reaches only the active chart', () => {
  expect(symbolsPickedAfterTwoPicks(NO_SYNC)).toEqual([['USDJPY', 'GBPUSD'], [], []]);
});

/** The symbol the page fixture's broker lists besides the two charts' own. */
const THIRD_SYMBOL_NAME = 'USDJPY';
/** The broker's entry for the third symbol, as its search answers it. */
const THIRD_SYMBOL = brokerSymbolFixture(THIRD_SYMBOL_NAME, 'US Dollar vs Japanese Yen');
/** The header interval the page picks, which neither chart shows yet. */
const PICKED_INTERVAL_LABEL = '1H';
const PICKED_INTERVAL_WIRE = 'H1';

/** Opens the window on the EURUSD and GBPUSD charts with the broker also listing USDJPY. */
async function openChartsWithThirdSymbol(page: Page): Promise<void> {
  const charts = [
    { chartId: STUB_CHART_ID, selections: savedSelections('EURUSD', 'M5') },
    { chartId: SECOND_CHART_ID, selections: savedSelections('GBPUSD', 'M15') },
  ];
  await gotoWithStub(page, {
    chartGroups: [savedGroupOf({ layoutId: TWO_PANE_LAYOUT_ID, charts, activeChartId: STUB_CHART_ID })],
    brokerSymbols: [
      brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'),
      brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar'),
      THIRD_SYMBOL,
    ],
  });
}

/** Opens the chart layout menu and turns the sync switch `label` on. */
async function turnSyncOn(page: Page, label: string): Promise<void> {
  await openLayoutMenu(page);
  await syncSwitch(page, label).click();
  await expect(syncSwitch(page, label)).toHaveAttribute('aria-checked', 'true');
}

/** The values of `column` in the history requests the window made for `chartId`, oldest first. */
async function historyArgsOf(page: Page, chartId: string, column: 'symbol' | 'timeframe'): Promise<string[]> {
  const history = (await stubInvocations(page)).filter((entry) => entry.cmd === 'request_history');
  const ofChart = history.filter((entry) => String(entry.args.chartId) === chartId);
  return ofChart.map((entry) => String(entry.args[column]));
}

/** How many history requests each chart of the window made since the invocation index `startIndex`. */
async function historyCountsAfter(page: Page, startIndex: number): Promise<Record<string, number>> {
  const requests = (await stubInvocations(page)).slice(startIndex).filter((entry) => entry.cmd === 'request_history');
  const countOf = (chartId: string): number =>
    requests.filter((entry) => String(entry.args.chartId) === chartId).length;
  return { [STUB_CHART_ID]: countOf(STUB_CHART_ID), [SECOND_CHART_ID]: countOf(SECOND_CHART_ID) };
}

/** Whether the newest `save_chart_group` the stub answered turned the sync switch `name` on. */
async function lastSavedSwitch(page: Page, name: keyof ChartSync): Promise<unknown> {
  const saved = (await stubInvocations(page)).filter((entry) => entry.cmd === 'save_chart_group');
  const sync = saved.at(-1)?.args.sync;
  return typeof sync === 'object' && sync !== null ? (sync as Record<string, unknown>)[name] : undefined;
}

test('switching Symbol on asks EURUSD history for the second chart and saves the switch', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await turnSyncOn(page, 'Symbol');

  await expect.poll(async () => (await historyArgsOf(page, SECOND_CHART_ID, 'symbol')).at(-1)).toBe('EURUSD');
  await expect.poll(() => lastSavedSwitch(page, 'symbol')).toBe(true);
});

test('with Interval on a new interval pick asks both open charts for it', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await turnSyncOn(page, 'Interval');
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);

  await timeframeButton(page, PICKED_INTERVAL_LABEL).click();

  await expect.poll(async () => historyArgsOf(page, STUB_CHART_ID, 'timeframe')).toContain(PICKED_INTERVAL_WIRE);
  await expect.poll(async () => historyArgsOf(page, SECOND_CHART_ID, 'timeframe')).toContain(PICKED_INTERVAL_WIRE);
});

test('with Interval off a new interval pick asks the active chart alone', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  const before = (await historyArgsOf(page, SECOND_CHART_ID, 'timeframe')).length;

  await timeframeButton(page, PICKED_INTERVAL_LABEL).click();

  await expect.poll(async () => historyArgsOf(page, STUB_CHART_ID, 'timeframe')).toContain(PICKED_INTERVAL_WIRE);
  expect((await historyArgsOf(page, SECOND_CHART_ID, 'timeframe')).length).toBe(before);
});

test('with Symbol on a symbol pick on the active chart asks both charts once each', async ({ page }) => {
  await openChartsWithThirdSymbol(page);
  await expectChartsDrawn(page, 2);
  await openLayoutMenu(page);
  await syncSwitch(page, 'Symbol').click();
  await expect.poll(async () => (await historyArgsOf(page, SECOND_CHART_ID, 'symbol')).at(-1)).toBe('EURUSD');
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);

  const beforePick = (await stubInvocations(page)).length;
  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, THIRD_SYMBOL_NAME, [THIRD_SYMBOL]);
  await chooseSearchResult(dialog, THIRD_SYMBOL_NAME);

  await expect
    .poll(() => historyCountsAfter(page, beforePick))
    .toEqual({
      [STUB_CHART_ID]: 1,
      [SECOND_CHART_ID]: 1,
    });
});

/** The chart counts the layout rows draw, in the order the menu lists them. */
const LAYOUT_ROW_COUNTS = [...new Set(CHART_LAYOUTS.map((layout) => layout.paneCount))];

/** How many ArrowDown presses walk from the two column layout the window draws to the Interval switch. */
const PRESSES_TO_INTERVAL_SWITCH =
  LAYOUT_ROW_COUNTS.length - LAYOUT_ROW_COUNTS.indexOf(layoutOf(TWO_PANE_LAYOUT_ID).paneCount) + 1;

/** The first layout choice of the last row of layouts. */
function lastLayoutRowChoice(page: Page) {
  const layout = CHART_LAYOUTS.find((candidate) => candidate.paneCount === LAYOUT_ROW_COUNTS.at(-1));
  if (layout === undefined) {
    throw new Error('The layouts draw no last chart count.');
  }
  return page.getByRole('menuitemradio', { name: layoutLabel(layout), exact: true });
}

test('the keyboard walks from the layouts to a switch, Space toggles it and the menu stays open', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await openLayoutMenu(page);
  await expect(
    page.getByRole('menuitemradio', { name: layoutLabel(layoutOf(TWO_PANE_LAYOUT_ID)), exact: true }),
  ).toBeFocused();

  for (let press = 0; press < PRESSES_TO_INTERVAL_SWITCH; press += 1) {
    await page.keyboard.press('ArrowDown');
  }
  const intervalSwitch = syncSwitch(page, 'Interval');
  await expect(intervalSwitch).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(intervalSwitch).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(intervalSwitch).toBeFocused();

  await page.keyboard.press('Space');
  await expect(intervalSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(layoutMenu(page)).toBeVisible();

  await page.keyboard.press('ArrowUp');
  await expect(syncSwitch(page, 'Symbol')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(lastLayoutRowChoice(page)).toBeFocused();
});
