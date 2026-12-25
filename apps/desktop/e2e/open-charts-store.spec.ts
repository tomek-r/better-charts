import { expect, test } from '@playwright/test';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { handOverChart } from '../src/features/open-charts/handOverChart';
import type { OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { DEFAULT_CHART_TOOL_ID } from '../src/features/tools/registry';
import {
  minimalChart,
  type OpenedWindow,
  openHandOverWindow,
  openWindow,
  PICKED_TOOL,
  refusingShows,
  SECOND_CHART_ID,
  settleSends,
  shownThenSaved,
  twoPaneGroups,
} from './helpers/openChartsWindow';
import { gotoWithStub, STUB_CHART_ID, stubInvocations, wasInvoked } from './helpers/tauriStub';

const FIRST_CHART = 'chart-1';
const TWO_CHARTS = [FIRST_CHART, 'chart-2'];
const THREE_CHARTS = [FIRST_CHART, 'chart-2', 'chart-3'];
const LATER_CHARTS = ['chart-2', 'chart-3'];
const REFUSED_SHOW = new Error('the open charts could not be shown');

/** The active chart the window holds, which its saved group names too. */
function expectActiveChart(store: OpenChartsStore, key: string): void {
  expect(store.getState().activeKey).toBe(key);
  expect(store.getState().group?.activeChartId).toBe(key);
}

/** A window of `charts` on `FIRST_CHART` after `keys` were activated in turn and their sends answered. */
async function openAndActivate(
  charts: readonly string[],
  keys: readonly string[],
  overrides: Partial<ChartGroupsBackend> = {},
): Promise<OpenedWindow> {
  const opened = openWindow({ charts, active: FIRST_CHART, overrides });
  keys.forEach((key) => opened.actions.activateChart(key));
  await settleSends();
  return opened;
}

test('activating a chart changes the store, then shows the open charts, then saves the group', async () => {
  const { store, sends, actions } = openWindow({ charts: TWO_CHARTS, active: FIRST_CHART });

  actions.activateChart('chart-2');
  expectActiveChart(store, 'chart-2');
  expect(sends).toEqual([]);

  await settleSends();
  expect(sends).toEqual(shownThenSaved(TWO_CHARTS, 'chart-2'));
});

test('activating the chart that is already active sends nothing', async () => {
  const { store, sends, failures } = await openAndActivate(TWO_CHARTS, [FIRST_CHART]);

  expect(sends).toEqual([]);
  expect(failures).toEqual([]);
  expect(store.getState().activeKey).toBe(FIRST_CHART);
});

test('two quick activations reach the backend one send after the other', async () => {
  const { store, sends } = await openAndActivate(THREE_CHARTS, LATER_CHARTS);

  expect(sends).toEqual([...shownThenSaved(THREE_CHARTS, 'chart-2'), ...shownThenSaved(THREE_CHARTS, 'chart-3')]);
  expectActiveChart(store, 'chart-3');
});

test('a refused show goes back to the chart shown before and saves nothing', async () => {
  const { store, sends, failures, actions } = openWindow({
    charts: TWO_CHARTS,
    active: FIRST_CHART,
    overrides: refusingShows(REFUSED_SHOW),
  });

  actions.activateChart('chart-2');
  expect(store.getState().activeKey).toBe('chart-2');
  await settleSends();

  expectActiveChart(store, FIRST_CHART);
  expect(failures).toEqual([REFUSED_SHOW]);
  expect(sends).toEqual([]);
});

test('two quick activations whose shows are both refused end on the chart the window started with', async () => {
  const { store, sends, failures } = await openAndActivate(THREE_CHARTS, LATER_CHARTS, refusingShows(REFUSED_SHOW));

  expectActiveChart(store, FIRST_CHART);
  expect(failures).toEqual([REFUSED_SHOW, REFUSED_SHOW]);
  expect(sends).toEqual([]);
});

test('a refusal answered after a later activation leaves the later chart active', async () => {
  const { store, sends, failures } = await openAndActivate(THREE_CHARTS, LATER_CHARTS, {
    // Only chart-2 is refused, so its refusal answers once chart-3 became active.
    showCharts: async (_chartIds, activeChartId) => {
      if (activeChartId === 'chart-2') {
        throw REFUSED_SHOW;
      }
    },
  });

  expectActiveChart(store, 'chart-3');
  expect(failures).toEqual([REFUSED_SHOW]);
  expect(sends).toEqual([{ cmd: 'saveGroup', activeChartId: 'chart-3' }]);
});

test('activating another chart hands its tool over and returns the chart left behind to the pointer', () => {
  const { actions, pickedToolOf } = openHandOverWindow();
  actions.activateChart('chart-2');

  expect(pickedToolOf('chart-1')).toBe(DEFAULT_CHART_TOOL_ID);
  expect(pickedToolOf('chart-2')).toBe(PICKED_TOOL);
});

test('a refused show hands the chart back the tool the refused chart had picked', async () => {
  const { actions, pickedToolOf } = openHandOverWindow(refusingShows(REFUSED_SHOW));
  actions.activateChart('chart-2');
  await settleSends();

  expect(pickedToolOf('chart-1')).toBe(PICKED_TOOL);
  expect(pickedToolOf('chart-2')).toBe(DEFAULT_CHART_TOOL_ID);
});

test('handing a chart over clears the drawing and indicator selections of the chart left behind', () => {
  const cleared: string[] = [];
  const leftBehind = minimalChart('chart-1', {
    toolInput: { selectTool: () => undefined },
    drawings: { clearSelection: () => cleared.push('drawing') },
    indicatorSelection: { clear: () => cleared.push('indicator') },
  });

  handOverChart(leftBehind, minimalChart('chart-2'));

  expect(cleared).toEqual(['drawing', 'indicator']);
});

test('activating a chart no chart has throws and sends nothing', async () => {
  const { store, sends, actions } = openWindow({ charts: TWO_CHARTS, active: FIRST_CHART });

  expect(() => actions.activateChart('chart-9')).toThrow('No open chart has the key "chart-9".');
  await settleSends();

  expect(sends).toEqual([]);
  expect(store.getState().activeKey).toBe(FIRST_CHART);
});

test('a saved group of two charts opens naming both of them to the backend before asking for history', async ({
  page,
}) => {
  await gotoWithStub(page, { chartGroups: twoPaneGroups() });
  await expect
    .poll(async () => {
      const commands = (await stubInvocations(page)).map((entry) => entry.cmd);
      return commands.includes('show_charts') && commands.includes('request_history');
    })
    .toBe(true);

  const shown = await wasInvoked(page, 'show_charts');
  expect(shown?.args).toEqual({ chartIds: [STUB_CHART_ID, SECOND_CHART_ID], activeChartId: SECOND_CHART_ID });
  const commands = (await stubInvocations(page)).map((entry) => entry.cmd);
  expect(commands.indexOf('show_charts')).toBeLessThan(commands.indexOf('request_history'));
});
