import { expect, test } from '@playwright/test';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { ChartSelection, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { createSavedChartSelections } from '../src/features/chart-groups/savedChartSelections';
import { STUB_ACCOUNT_KEY } from './helpers/savedSelection';
import { expectNas100On15mShown, heading, NAS100_ON_15M, seedSavedWindow } from './helpers/startupChart';
import {
  brokerSymbolFixture,
  gotoWithStub,
  STUB_CHART_ID,
  storedChartGroups,
  stubInvocations,
} from './helpers/tauriStub';

const CHART_ID = 'chart-1';
const OTHER_ACCOUNT_KEY = 'other@Broker-Demo';
const SAVED_GROUPS_FAILURE = 'The saved chart groups could not be read';
const eurusd = brokerSymbolFixture('EURUSD', 'Euro vs US Dollar');
const nas100 = brokerSymbolFixture('NAS100', 'US Tech 100');

function selectionOf(symbol: string, timeframe: string): LastChartSelection {
  return { symbol, timeframe };
}

function savedChart(selections: ReadonlyMap<string, ChartSelection>): SavedChart {
  return { chartId: CHART_ID, templateId: 'default', selections };
}

function backendWithSave(saveSelection: ChartGroupsBackend['saveSelection']): ChartGroupsBackend {
  return {
    loadGroups: async () => [],
    showCharts: async () => undefined,
    saveGroup: async () => undefined,
    createChart: async () => {
      throw new Error('createChart is not part of these tests');
    },
    saveSelection,
  };
}

function importedStorage(selections: Record<string, LastChartSelection>, loads: string[]): SelectionStorage {
  return {
    load: (accountKey) => {
      if (accountKey === undefined) {
        return undefined;
      }
      loads.push(accountKey);
      return selections[accountKey];
    },
    save: () => undefined,
  };
}

async function settleSends(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('the chart’s own selection beats the import, which answers only accounts it holds none for', () => {
  const own = selectionOf('NAS100', 'M15');
  const importedWindow = selectionOf('EURUSD', 'M5');
  const otherWindow = selectionOf('GBPUSD', 'H1');
  const importedLoads: string[] = [];
  const storage = createSavedChartSelections({
    backend: backendWithSave(async () => undefined),
    chart: savedChart(new Map<string, ChartSelection>([[STUB_ACCOUNT_KEY, own]])),
    imported: importedStorage({ [STUB_ACCOUNT_KEY]: importedWindow, [OTHER_ACCOUNT_KEY]: otherWindow }, importedLoads),
    onSaveFailed: () => undefined,
  });

  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(own);
  expect(importedLoads).toEqual([]);
  expect(storage.load(OTHER_ACCOUNT_KEY)).toEqual(otherWindow);
  expect(importedLoads).toEqual([OTHER_ACCOUNT_KEY]);
});

test('saving the window the chart already holds sends nothing', async () => {
  const own = selectionOf('NAS100', 'M15');
  const saves: Array<{ chartId: string; accountKey: string; selection: LastChartSelection }> = [];
  const storage = createSavedChartSelections({
    backend: backendWithSave(async (scope, selection) => {
      saves.push({ chartId: scope.chartId, accountKey: scope.accountKey, selection });
    }),
    chart: savedChart(new Map<string, ChartSelection>([[STUB_ACCOUNT_KEY, own]])),
    onSaveFailed: () => undefined,
  });

  storage.save(STUB_ACCOUNT_KEY, own);
  await settleSends();

  expect(saves).toEqual([]);
});

test('two saves of one chart arrive in order although the first answers late', async () => {
  const first = selectionOf('NAS100', 'M15');
  const second = selectionOf('GBPUSD', 'H1');
  const firstAnswer = deferred();
  const saves: Array<{ chartId: string; accountKey: string; selection: LastChartSelection }> = [];
  const storage = createSavedChartSelections({
    backend: backendWithSave(async (scope, selection) => {
      saves.push({ chartId: scope.chartId, accountKey: scope.accountKey, selection });
      if (saves.length === 1) {
        await firstAnswer.promise;
      }
    }),
    chart: savedChart(new Map<string, ChartSelection>()),
    onSaveFailed: () => undefined,
  });

  storage.save(STUB_ACCOUNT_KEY, first);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(first);
  await settleSends();
  expect(saves).toEqual([{ chartId: CHART_ID, accountKey: STUB_ACCOUNT_KEY, selection: first }]);

  storage.save(STUB_ACCOUNT_KEY, second);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(second);
  await settleSends();
  expect(saves).toHaveLength(1);

  firstAnswer.resolve();
  await settleSends();
  expect(saves).toEqual([
    { chartId: CHART_ID, accountKey: STUB_ACCOUNT_KEY, selection: first },
    { chartId: CHART_ID, accountKey: STUB_ACCOUNT_KEY, selection: second },
  ]);
});

test('a refused save is reported and the same window is sent again when saved next', async () => {
  const windowSelection = selectionOf('NAS100', 'M15');
  const refusal = new Error('the saved selections could not be written');
  const reported: unknown[] = [];
  let calls = 0;
  const storage = createSavedChartSelections({
    backend: backendWithSave(async () => {
      calls += 1;
      if (calls === 1) {
        throw refusal;
      }
    }),
    chart: savedChart(new Map<string, ChartSelection>()),
    onSaveFailed: (error) => {
      reported.push(error);
    },
  });

  storage.save(STUB_ACCOUNT_KEY, windowSelection);
  await settleSends();
  expect(reported).toEqual([refusal]);
  expect(calls).toBe(1);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(windowSelection);

  storage.save(STUB_ACCOUNT_KEY, windowSelection);
  await settleSends();
  expect(calls).toBe(2);
  expect(reported).toEqual([refusal]);
});

test('a selection older versions stored in localStorage opens on the chart and is saved to it', async ({ page }) => {
  await seedSavedWindow(page, STUB_ACCOUNT_KEY, NAS100_ON_15M);
  await gotoWithStub(page, { brokerSymbols: [eurusd, nas100] });

  await expectNas100On15mShown(page);
  await expect
    .poll(async () => {
      const charts = (await storedChartGroups(page)).flatMap((group) => group.charts);
      return charts.find((chart) => chart.chartId === STUB_CHART_ID)?.selections[STUB_ACCOUNT_KEY];
    })
    .toEqual(NAS100_ON_15M);
  const saves = (await stubInvocations(page)).filter((entry) => entry.cmd === 'save_chart_selection');
  expect(saves.some((entry) => entry.args.chartId === STUB_CHART_ID)).toBe(true);
});

test('a saved chart groups load failure is reported and still opens a chart', async ({ page }) => {
  await gotoWithStub(page, { failures: { load_chart_groups: SAVED_GROUPS_FAILURE } });

  await expect(page.getByText(SAVED_GROUPS_FAILURE)).toBeVisible();
  await expect(heading(page)).toBeVisible();
});

test('startup never asks the backend for the old chart layout', async ({ page }) => {
  await gotoWithStub(page);

  await expect
    .poll(async () => (await stubInvocations(page)).some((entry) => entry.cmd === 'load_chart_groups'))
    .toBe(true);
  await expect(heading(page)).toBeVisible();
  expect((await stubInvocations(page)).map((entry) => entry.cmd)).not.toContain('load_chart_layout');
});
