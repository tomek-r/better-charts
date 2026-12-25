import { expect, test } from '@playwright/test';
import type { SelectionStorage } from '../src/features/bridge/lastChartSelection/chartSelectionRecord';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { ChartSelection } from '../src/features/chart-groups/chartGroups';
import { createSavedChartSelections } from '../src/features/chart-groups/savedChartSelections';
import { recordingBackend, settleSends } from './helpers/openChartsWindow';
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

function savedSelections(
  chartSelections: readonly (readonly [string, ChartSelection])[],
  imported?: SelectionStorage,
  save: (callNumber: number) => Promise<void> = async () => undefined,
  onSaveFailed: (error: unknown) => void = () => undefined,
) {
  const saves: Array<{ chartId: string; accountKey: string; selection: LastChartSelection }> = [];
  const backend = recordingBackend({
    saveSelection: async (scope, selection) => {
      saves.push({ chartId: scope.chartId, accountKey: scope.accountKey, selection });
      await save(saves.length);
    },
  }).backend;
  const chart = { chartId: CHART_ID, templateId: 'default', selections: new Map(chartSelections) };
  const storage = createSavedChartSelections({ backend, chart, onSaveFailed, ...(imported ? { imported } : {}) });
  return { storage, saves };
}

test('the chart’s own selection beats the import, which answers only accounts it holds none for', () => {
  const own = selectionOf('NAS100', 'M15');
  const otherWindow = selectionOf('GBPUSD', 'H1');
  const importedLoads: string[] = [];
  const importedWindows: Partial<Record<string, LastChartSelection>> = {
    [STUB_ACCOUNT_KEY]: selectionOf('EURUSD', 'M5'),
    [OTHER_ACCOUNT_KEY]: otherWindow,
  };
  const { storage } = savedSelections([[STUB_ACCOUNT_KEY, own]], {
    load: (accountKey) => {
      if (accountKey === undefined) {
        return undefined;
      }
      importedLoads.push(accountKey);
      return importedWindows[accountKey];
    },
    save: () => undefined,
  });
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(own);
  expect(importedLoads).toEqual([]);
  expect(storage.load(OTHER_ACCOUNT_KEY)).toEqual(otherWindow);
  expect(importedLoads).toEqual([OTHER_ACCOUNT_KEY]);
});

test('saving the window the chart already holds sends nothing', async () => {
  const own = selectionOf('NAS100', 'M15');
  const { storage, saves } = savedSelections([[STUB_ACCOUNT_KEY, own]]);
  storage.save(STUB_ACCOUNT_KEY, own);
  await settleSends();
  expect(saves).toEqual([]);
});

test('two saves of one chart arrive in order although the first answers late', async () => {
  const first = selectionOf('NAS100', 'M15');
  const second = selectionOf('GBPUSD', 'H1');
  let releaseFirst: () => void = () => undefined;
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const { storage, saves } = savedSelections([], undefined, async (callNumber) => {
    if (callNumber === 1) {
      await firstHeld;
    }
  });
  const sent = (selection: LastChartSelection) => ({ chartId: CHART_ID, accountKey: STUB_ACCOUNT_KEY, selection });
  storage.save(STUB_ACCOUNT_KEY, first);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(first);
  await settleSends();
  expect(saves).toEqual([sent(first)]);
  storage.save(STUB_ACCOUNT_KEY, second);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(second);
  await settleSends();
  expect(saves).toHaveLength(1);
  releaseFirst();
  await settleSends();
  expect(saves).toEqual([sent(first), sent(second)]);
});

test('a refused save is reported and the same window is sent again when saved next', async () => {
  const windowSelection = selectionOf('NAS100', 'M15');
  const refusal = new Error('the saved selections could not be written');
  const reported: unknown[] = [];
  const { storage, saves } = savedSelections(
    [],
    undefined,
    async (callNumber) => {
      if (callNumber === 1) {
        throw refusal;
      }
    },
    (error) => reported.push(error),
  );
  storage.save(STUB_ACCOUNT_KEY, windowSelection);
  await settleSends();
  expect(reported).toEqual([refusal]);
  expect(saves).toHaveLength(1);
  expect(storage.load(STUB_ACCOUNT_KEY)).toEqual(windowSelection);
  storage.save(STUB_ACCOUNT_KEY, windowSelection);
  await settleSends();
  expect(saves).toHaveLength(2);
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
  const commands = async () => (await stubInvocations(page)).map((entry) => entry.cmd);
  await expect.poll(async () => (await commands()).includes('load_chart_groups')).toBe(true);
  await expect(heading(page)).toBeVisible();
  expect(await commands()).not.toContain('load_chart_layout');
});
