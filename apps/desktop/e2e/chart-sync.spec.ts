import { expect, test, type Page } from '@playwright/test';
import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { CHART_LAYOUTS, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { createOpenChartActions } from '../src/features/open-charts/openChartActions';
import type { OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields, OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { layoutLabel } from '../src/features/open-charts/layoutMenu/layoutLabel';
import { chartPicksOf } from '../src/features/open-charts/syncedChartPicks';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { expectChartsDrawn, openTwoSymbolCharts, SECOND_CHART_ID } from './helpers/chartGridPage';
import { layoutOf } from './helpers/chartLayoutFixtures';
import { layoutMenu, layoutTrigger } from './helpers/chartLayoutMenuPage';
import {
  createdChartId,
  GROUP_ID,
  minimalChart,
  recordingBackend,
  settleSends,
  testChartSession,
  TWO_PANE_LAYOUT_ID,
  type Sent,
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
/** The switches of a group that syncs nothing yet, and the switches the specs turn on. */
const NO_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };
const SYMBOL_SYNC: ChartSync = { ...NO_SYNC, symbol: true };
const SYMBOL_AND_INTERVAL_SYNC: ChartSync = { ...NO_SYNC, symbol: true, interval: true };

/** One saved chart of a fixture group, holding `selections` per account key. */
function savedChart(chartId: string, selections: Record<string, ChartSelection>): SavedChart {
  return { chartId, templateId: 'default', selections: new Map(Object.entries(selections)) };
}

/** The group the window opens over: `charts` in `layout`, showing `activeChartId`, its switches as given. */
function layoutGroup(
  layout: ChartLayout,
  activeChartId: string,
  charts: readonly SavedChart[],
  sync: ChartSync,
): ChartGroup {
  return {
    groupId: GROUP_ID,
    name: undefined,
    isActive: true,
    activeChartId,
    sizes: evenLayoutSizes(layout),
    layout,
    charts,
    sync,
  };
}

/** One pick a recorded chart session was asked for. */
type RecordedPick =
  | { readonly cmd: 'chooseSymbolByName'; readonly symbol: string }
  | { readonly cmd: 'requestInterval'; readonly wire: string };

interface RecordedChart {
  readonly chart: OpenChart;
  readonly picks: RecordedPick[];
}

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

interface RecordedWindowOptions {
  readonly charts: readonly RecordedChart[];
  readonly active: string;
  readonly group: ChartGroup;
  readonly overrides?: Partial<ChartGroupsBackend>;
}

interface RecordedWindow {
  readonly store: OpenChartsStore;
  readonly sends: readonly Sent[];
  /** The switches of every group the window saved, in the order they were saved. */
  readonly saved: readonly ChartSync[];
  readonly failures: readonly unknown[];
  readonly actions: ReturnType<typeof createOpenChartActions>;
  /** The picks the recorded session of the chart `key` was asked for, in the order it was asked. */
  readonly picksOf: (key: string) => readonly RecordedPick[];
  /** The keys of the charts the window has open now. */
  readonly openKeys: () => readonly string[];
}

/** A window over `group`, recording the sends, the saved switches, the failures and the charts' picks. */
function openRecordedWindow({ charts, active, group, overrides = {} }: RecordedWindowOptions): RecordedWindow {
  const probe = recordingBackend({ loadGroups: async () => [group], ...overrides });
  const saved: ChartSync[] = [];
  const saveGroup = overrides.saveGroup ?? probe.backend.saveGroup;
  const backend: ChartGroupsBackend = {
    ...probe.backend,
    saveGroup: async (savedGroup) => {
      saved.push(savedGroup.sync);
      await saveGroup(savedGroup);
    },
  };
  const store = createFieldStore<OpenChartsFields>({
    charts: charts.map((entry) => entry.chart),
    activeKey: active,
    group,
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
  return {
    store,
    sends: probe.sends,
    saved,
    failures,
    actions,
    picksOf,
    openKeys: () => store.getState().charts.map((chart) => chart.key),
  };
}

/** The group of the two column layout: chart-1 showing EURUSD M5, chart-2 showing GBPUSD M15. */
function twoColumnGroup(sync: ChartSync): ChartGroup {
  return layoutGroup(
    layoutOf(TWO_PANE_LAYOUT_ID),
    'chart-1',
    [savedChart('chart-1', { [ACCOUNT_KEY]: EURUSD_M5 }), savedChart('chart-2', { [ACCOUNT_KEY]: GBPUSD_M15 })],
    sync,
  );
}

/** The two charts of the two column group, each recording the picks it is asked for. */
function twoColumnCharts(): RecordedChart[] {
  return [recordedChart('chart-1', EURUSD_M5), recordedChart('chart-2', GBPUSD_M15)];
}

/** The group of the three column layout, every chart holding a selection for the fixture's account. */
function threeColumnGroup(sync: ChartSync): ChartGroup {
  return layoutGroup(
    layoutOf(THREE_PANE_LAYOUT_ID),
    'chart-1',
    [
      savedChart('chart-1', { [ACCOUNT_KEY]: EURUSD_M5 }),
      savedChart('chart-2', { [ACCOUNT_KEY]: GBPUSD_M15 }),
      savedChart('chart-3', { [ACCOUNT_KEY]: GBPUSD_M15 }),
    ],
    sync,
  );
}

/** The group of the single chart layout: one chart, EURUSD M5, showing alone. */
function singleChartGroup(): ChartGroup {
  return layoutGroup(layoutOf('single'), 'chart-1', [savedChart('chart-1', { [ACCOUNT_KEY]: EURUSD_M5 })], NO_SYNC);
}

test('setSync puts the switches on the group at once and saves it once on the next turn', async () => {
  const window = openRecordedWindow({ charts: twoColumnCharts(), active: 'chart-1', group: twoColumnGroup(NO_SYNC) });
  const before = window.store.getState().group;

  window.actions.setSync(SYMBOL_AND_INTERVAL_SYNC);

  expect(window.store.getState().group?.sync).toEqual(SYMBOL_AND_INTERVAL_SYNC);
  expect(window.store.getState().group).not.toBe(before);
  expect(window.saved).toEqual([]);

  await settleSends();

  expect(window.saved).toEqual([SYMBOL_AND_INTERVAL_SYNC]);
  expect(window.failures).toEqual([]);
});

test('turning the symbol and interval switches on hands them to every other open chart', async () => {
  const window = openRecordedWindow({ charts: twoColumnCharts(), active: 'chart-1', group: twoColumnGroup(NO_SYNC) });

  window.actions.setSync(SYMBOL_AND_INTERVAL_SYNC);
  await settleSends();

  expect(window.picksOf('chart-1')).toEqual([]);
  expect(window.picksOf('chart-2')).toEqual([
    { cmd: 'chooseSymbolByName', symbol: 'EURUSD' },
    { cmd: 'requestInterval', wire: 'M5' },
  ]);
});

test('turning the symbol and interval switches off changes no chart', async () => {
  const window = openRecordedWindow({
    charts: twoColumnCharts(),
    active: 'chart-1',
    group: twoColumnGroup(SYMBOL_AND_INTERVAL_SYNC),
  });

  window.actions.setSync(NO_SYNC);
  await settleSends();

  expect(window.picksOf('chart-1')).toEqual([]);
  expect(window.picksOf('chart-2')).toEqual([]);
  expect(window.store.getState().group?.sync).toEqual(NO_SYNC);
  expect(window.saved).toEqual([NO_SYNC]);
});

test('a refused save of the switches is reported and leaves them on the group', async () => {
  const refusal = new Error('the window could not save its group');
  const window = openRecordedWindow({
    charts: twoColumnCharts(),
    active: 'chart-1',
    group: twoColumnGroup(NO_SYNC),
    overrides: {
      saveGroup: async () => {
        throw refusal;
      },
    },
  });

  window.actions.setSync(SYMBOL_SYNC);
  await settleSends();

  expect(window.failures).toEqual([refusal]);
  expect(window.store.getState().group?.sync).toEqual(SYMBOL_SYNC);
});

test('a layout change keeps the switches the window took and saves them with its group', async () => {
  const window = openRecordedWindow({
    charts: [recordedChart('chart-1', EURUSD_M5)],
    active: 'chart-1',
    group: singleChartGroup(),
  });

  window.actions.setSync(SYMBOL_SYNC);
  await settleSends();
  window.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();

  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.sync).toEqual(SYMBOL_SYNC);
  expect(window.saved.at(-1)).toEqual(SYMBOL_SYNC);
  expect(window.openKeys()).toEqual(['chart-1', createdChartId(1)]);
});

test('a chart the layout hid takes the active chart symbol when it comes back while symbol sync is on', async () => {
  const window = openRecordedWindow({
    charts: [
      recordedChart('chart-1', EURUSD_M5),
      recordedChart('chart-2', GBPUSD_M15),
      recordedChart('chart-3', GBPUSD_M15),
    ],
    active: 'chart-1',
    group: threeColumnGroup(SYMBOL_SYNC),
  });

  window.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();
  expect(window.openKeys()).toEqual(['chart-1', 'chart-2']);

  const before = window.sends.length;
  window.actions.changeLayout(layoutOf(THREE_PANE_LAYOUT_ID));
  await settleSends();

  expect(window.failures).toEqual([]);
  expect(window.openKeys()).toEqual(['chart-1', 'chart-2', 'chart-3']);
  expect(window.sends.slice(before).filter((send) => send.cmd === 'saveSelection')).toEqual([
    { cmd: 'saveSelection', chartId: 'chart-3', accountKey: ACCOUNT_KEY, symbol: 'EURUSD', timeframe: 'M15' },
  ]);
});

test('a chart the layout creates is seeded with the symbol its active chart shows now', async () => {
  const window = openRecordedWindow({
    charts: [recordedChart('chart-1', USDJPY_H1)],
    active: 'chart-1',
    group: singleChartGroup(),
  });

  window.actions.changeLayout(layoutOf(TWO_PANE_LAYOUT_ID));
  await settleSends();

  expect(window.failures).toEqual([]);
  expect(window.sends.filter((send) => send.cmd === 'saveSelection')).toEqual([
    { cmd: 'saveSelection', chartId: createdChartId(1), accountKey: ACCOUNT_KEY, symbol: 'USDJPY', timeframe: 'H1' },
  ]);
});

/** One chart whose symbol picks record at once and never answer, as a pick still on its way to the bridge. */
function neverSettlingChart(key: string, shown: ChartSelection): RecordedChart {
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

/** Three charts that record symbol picks without ever answering, so a second pick can start before the first. */
function slowSymbolCharts(): RecordedChart[] {
  return [
    neverSettlingChart('chart-1', EURUSD_M5),
    neverSettlingChart('chart-2', GBPUSD_M15),
    neverSettlingChart('chart-3', USDJPY_H1),
  ];
}

/** The picks a window of `recorded` charts offers, with `active` active and `sync` as its switches. */
function recordedChartPicks(
  recorded: readonly RecordedChart[],
  active: string,
  sync: ChartSync,
): ReturnType<typeof chartPicksOf> {
  const activeChart = recorded.find((entry) => entry.chart.key === active)?.chart;
  if (activeChart === undefined) {
    throw new Error(`The recorded charts hold no chart "${active}".`);
  }
  return chartPicksOf({ activeChart, charts: recorded.map((entry) => entry.chart), sync });
}

/** The symbols each recorded chart was asked to pick, in the order it was asked. */
function pickedSymbolsOf(recorded: readonly RecordedChart[]): string[][] {
  return recorded.map((entry) =>
    entry.picks.flatMap((pick) => (pick.cmd === 'chooseSymbolByName' ? [pick.symbol] : [])),
  );
}

/** Starts the USDJPY pick and then the GBPUSD pick on `picks`, awaiting neither, as a quick second pick. */
function pickTwoSymbols(picks: ReturnType<typeof chartPicksOf>): void {
  void picks.chooseSymbolByName('USDJPY');
  void picks.chooseSymbolByName('GBPUSD');
}

test('a symbol pick reaches every synced chart in the same turn, so a later pick never overtakes an earlier', () => {
  const recorded = slowSymbolCharts();

  pickTwoSymbols(recordedChartPicks(recorded, 'chart-1', SYMBOL_SYNC));

  expect(pickedSymbolsOf(recorded)).toEqual([
    ['USDJPY', 'GBPUSD'],
    ['USDJPY', 'GBPUSD'],
    ['USDJPY', 'GBPUSD'],
  ]);
});

test('with both switches off a symbol pick reaches only the active chart', () => {
  const recorded = slowSymbolCharts();

  pickTwoSymbols(recordedChartPicks(recorded, 'chart-1', NO_SYNC));

  expect(pickedSymbolsOf(recorded)).toEqual([['USDJPY', 'GBPUSD'], [], []]);
});

/** The symbol the page fixture's broker lists besides the two charts' own. */
const THIRD_SYMBOL_NAME = 'USDJPY';
/** The broker's entry for the third symbol, as its search answers it. */
const THIRD_SYMBOL = brokerSymbolFixture(THIRD_SYMBOL_NAME, 'US Dollar vs Japanese Yen');
/** The symbols the stub broker lists, so both charts reopen saved and a pick can reach a third symbol. */
const STUB_SYMBOLS = [
  brokerSymbolFixture('EURUSD', 'Euro vs US Dollar'),
  brokerSymbolFixture('GBPUSD', 'Great British Pound vs US Dollar'),
  THIRD_SYMBOL,
];
/** The two charts of the page fixture: EURUSD M5 beside GBPUSD M15. */
const PAGE_CHARTS = [
  { chartId: STUB_CHART_ID, selections: savedSelections('EURUSD', 'M5') },
  { chartId: SECOND_CHART_ID, selections: savedSelections('GBPUSD', 'M15') },
];
/** The header interval button the page picks, and the wire the charts ask it under. */
const PICKED_INTERVAL_LABEL = '1H';
const PICKED_INTERVAL_WIRE = 'H1';

/** Opens the window on the EURUSD and GBPUSD charts with the broker also listing USDJPY. */
async function openChartsWithThirdSymbol(page: Page): Promise<void> {
  await gotoWithStub(page, {
    chartGroups: [savedGroupOf({ layoutId: TWO_PANE_LAYOUT_ID, charts: PAGE_CHARTS, activeChartId: STUB_CHART_ID })],
    brokerSymbols: STUB_SYMBOLS,
  });
}

function syncSwitch(page: Page, label: string) {
  return page.getByRole('menuitemcheckbox', { name: label, exact: true });
}

async function openLayoutMenu(page: Page): Promise<void> {
  await layoutTrigger(page).click();
  await expect(layoutMenu(page)).toBeVisible();
}

/** The stub invocations of one command, oldest first. */
async function invocationsOf(page: Page, command: string) {
  return (await stubInvocations(page)).filter((entry) => entry.cmd === command);
}

/** The symbols the window asked history for on `chartId`, in the order it asked. */
async function historySymbolsOf(page: Page, chartId: string): Promise<string[]> {
  const requests = await invocationsOf(page, 'request_history');
  return requests.filter((entry) => String(entry.args.chartId) === chartId).map((entry) => String(entry.args.symbol));
}

/** The timeframes the window asked history for on `chartId`, in the order it asked. */
async function historyTimeframesOf(page: Page, chartId: string): Promise<string[]> {
  const requests = await invocationsOf(page, 'request_history');
  return requests
    .filter((entry) => String(entry.args.chartId) === chartId)
    .map((entry) => String(entry.args.timeframe));
}

/** How many history requests each chart of the window made since the invocation index `startIndex`. */
async function historyCountsAfter(page: Page, startIndex: number): Promise<Record<string, number>> {
  const counts: Record<string, number> = { [STUB_CHART_ID]: 0, [SECOND_CHART_ID]: 0 };
  for (const entry of (await stubInvocations(page)).slice(startIndex)) {
    const chartId = String(entry.args.chartId);
    if (entry.cmd !== 'request_history' || !(chartId in counts)) {
      continue;
    }
    counts[chartId] = (counts[chartId] ?? 0) + 1;
  }
  return counts;
}

/** The value of switch `name` in one `save_chart_group` invocation, read however its args nest the group. */
function savedSwitchOf(args: Record<string, unknown>, name: keyof ChartSync): boolean | undefined {
  const nested = args.group;
  const sync = typeof nested === 'object' && nested !== null ? (nested as Record<string, unknown>).sync : args.sync;
  if (typeof sync !== 'object' || sync === null) {
    return undefined;
  }
  const value = (sync as Record<string, unknown>)[name];
  return typeof value === 'boolean' ? value : undefined;
}

/** The values of switch `name` every `save_chart_group` the stub answered carried, oldest first. */
async function savedSwitches(page: Page, name: keyof ChartSync): Promise<boolean[]> {
  const saved = await invocationsOf(page, 'save_chart_group');
  return saved.flatMap((entry) => {
    const value = savedSwitchOf(entry.args, name);
    return value === undefined ? [] : [value];
  });
}

/** Picks the header interval 1H, which neither page chart shows yet. */
async function pickNewInterval(page: Page): Promise<void> {
  await timeframeButton(page, PICKED_INTERVAL_LABEL).click();
}

/** Opens the active chart's symbol search and picks the third symbol from the broker's answer. */
async function pickSymbolInSearch(page: Page): Promise<void> {
  const { dialog, input } = await openSymbolSearch(page);
  await answerSymbolSearch(page, input, THIRD_SYMBOL_NAME, [THIRD_SYMBOL]);
  await chooseSearchResult(dialog, THIRD_SYMBOL_NAME);
}

test('switching Symbol on asks EURUSD history for the second chart and saves the switch', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await openLayoutMenu(page);

  await syncSwitch(page, 'Symbol').click();

  await expect(syncSwitch(page, 'Symbol')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await historySymbolsOf(page, SECOND_CHART_ID)).at(-1)).toBe('EURUSD');
  await expect.poll(async () => (await savedSwitches(page, 'symbol')).at(-1)).toBe(true);
});

test('with Interval on a new interval pick asks both open charts for it', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  await openLayoutMenu(page);
  await syncSwitch(page, 'Interval').click();
  await expect(syncSwitch(page, 'Interval')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);

  await pickNewInterval(page);

  await expect.poll(async () => historyTimeframesOf(page, STUB_CHART_ID)).toContain(PICKED_INTERVAL_WIRE);
  await expect.poll(async () => historyTimeframesOf(page, SECOND_CHART_ID)).toContain(PICKED_INTERVAL_WIRE);
});

test('with Interval off a new interval pick asks the active chart alone', async ({ page }) => {
  await openTwoSymbolCharts(page);
  await expectChartsDrawn(page, 2);
  const before = (await historyTimeframesOf(page, SECOND_CHART_ID)).length;

  await pickNewInterval(page);

  await expect.poll(async () => historyTimeframesOf(page, STUB_CHART_ID)).toContain(PICKED_INTERVAL_WIRE);
  expect((await historyTimeframesOf(page, SECOND_CHART_ID)).length).toBe(before);
});

test('with Symbol on a symbol pick on the active chart asks both charts once each', async ({ page }) => {
  await openChartsWithThirdSymbol(page);
  await expectChartsDrawn(page, 2);
  await openLayoutMenu(page);
  await syncSwitch(page, 'Symbol').click();
  await expect.poll(async () => (await historySymbolsOf(page, SECOND_CHART_ID)).at(-1)).toBe('EURUSD');
  await page.keyboard.press('Escape');
  await expect(layoutMenu(page)).toHaveCount(0);

  const beforePick = (await stubInvocations(page)).length;
  await pickSymbolInSearch(page);

  await expect
    .poll(() => historyCountsAfter(page, beforePick))
    .toEqual({
      [STUB_CHART_ID]: 1,
      [SECOND_CHART_ID]: 1,
    });
});

/** The chart counts the layout rows draw, in the order the menu lists them. */
const LAYOUT_ROW_COUNTS = [...new Set(CHART_LAYOUTS.map((layout) => layout.paneCount))];

/** How many ArrowDown presses walk from the layout the window draws to the Interval switch. */
function pressesToIntervalSwitch(): number {
  const row = LAYOUT_ROW_COUNTS.indexOf(layoutOf(TWO_PANE_LAYOUT_ID).paneCount);
  return LAYOUT_ROW_COUNTS.length - row + 1;
}

/** The first layout choice of the last row of layouts. */
function lastLayoutRowChoice(page: Page) {
  const rowCount = LAYOUT_ROW_COUNTS.at(-1);
  const layout = CHART_LAYOUTS.find((candidate) => candidate.paneCount === rowCount);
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

  for (let press = 0; press < pressesToIntervalSwitch(); press += 1) {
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
