import { expect, test } from '@playwright/test';
import { handOverChart } from '../src/features/open-charts/handOverChart';
import { DEFAULT_CHART_TOOL_ID } from '../src/features/tools/registry';
import {
  minimalChart,
  openHandOverWindow,
  openWindow,
  PICKED_TOOL,
  refusingShows,
  SECOND_CHART_ID,
  settleSends,
  shownThenSaved,
  twoPaneGroups,
} from './helpers/openChartsWindow';
import { gotoWithStub, STUB_CHART_ID, stubInvocations } from './helpers/tauriStub';

test('activating a chart changes the store, then shows the open charts, then saves the group', async () => {
  const chartKeys = ['chart-1', 'chart-2'];
  const { store, sends, actions } = openWindow({ charts: chartKeys, active: 'chart-1' });

  actions.activateChart('chart-2');
  expect(store.getState().activeKey).toBe('chart-2');
  expect(store.getState().group?.activeChartId).toBe('chart-2');
  expect(sends).toEqual([]);

  await settleSends();
  expect(sends).toEqual(shownThenSaved(chartKeys, 'chart-2'));
});

test('activating the chart that is already active sends nothing', async () => {
  const { store, sends, failures, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1' });

  actions.activateChart('chart-1');
  await settleSends();

  expect(sends).toEqual([]);
  expect(failures).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
});

test('two quick activations reach the backend one send after the other', async () => {
  const chartKeys = ['chart-1', 'chart-2', 'chart-3'];
  const { store, sends, actions } = openWindow({ charts: chartKeys, active: 'chart-1' });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(sends).toEqual([...shownThenSaved(chartKeys, 'chart-2'), ...shownThenSaved(chartKeys, 'chart-3')]);
  expect(store.getState().activeKey).toBe('chart-3');
  expect(store.getState().group?.activeChartId).toBe('chart-3');
});

test('a refused show goes back to the chart shown before and saves nothing', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2'],
    active: 'chart-1',
    overrides: refusingShows(refusal),
  });

  actions.activateChart('chart-2');
  expect(store.getState().activeKey).toBe('chart-2');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-1');
  expect(store.getState().group?.activeChartId).toBe('chart-1');
  expect(failures).toEqual([refusal]);
  expect(sends).toEqual([]);
});

test('two quick activations whose shows are both refused end on the chart the window started with', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2', 'chart-3'],
    active: 'chart-1',
    overrides: refusingShows(refusal),
  });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-1');
  expect(store.getState().group?.activeChartId).toBe('chart-1');
  expect(failures).toEqual([refusal, refusal]);
  expect(sends).toEqual([]);
});

test('a refusal answered after a later activation leaves the later chart active', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { store, sends, failures, actions } = openWindow({
    charts: ['chart-1', 'chart-2', 'chart-3'],
    active: 'chart-1',
    overrides: {
      showCharts: async (_chartIds, activeChartId) => {
        if (activeChartId === 'chart-2') {
          throw refusal;
        }
      },
    },
  });

  actions.activateChart('chart-2');
  actions.activateChart('chart-3');
  await settleSends();

  expect(store.getState().activeKey).toBe('chart-3');
  expect(store.getState().group?.activeChartId).toBe('chart-3');
  expect(failures).toEqual([refusal]);
  expect(sends).toEqual([{ cmd: 'saveGroup', activeChartId: 'chart-3' }]);
});

test('activating another chart hands its tool over and returns the chart left behind to the pointer', () => {
  const { actions, pickedToolOf } = openHandOverWindow();

  actions.activateChart('chart-2');

  expect(pickedToolOf('chart-1')).toBe(DEFAULT_CHART_TOOL_ID);
  expect(pickedToolOf('chart-2')).toBe(PICKED_TOOL);
});

test('a refused show hands the chart back the tool the refused chart had picked', async () => {
  const refusal = new Error('the open charts could not be shown');
  const { actions, pickedToolOf } = openHandOverWindow(refusingShows(refusal));

  actions.activateChart('chart-2');
  await settleSends();

  expect(pickedToolOf('chart-1')).toBe(PICKED_TOOL);
  expect(pickedToolOf('chart-2')).toBe(DEFAULT_CHART_TOOL_ID);
});

test('handing a chart over clears the drawing and indicator selections of the chart left behind', () => {
  const cleared: string[] = [];
  const renderer = {
    toolInput: { selectTool: () => undefined },
    drawings: { clearSelection: () => cleared.push('drawing') },
    indicatorSelection: { clear: () => cleared.push('indicator') },
  };
  const from = minimalChart('chart-1', renderer);
  const to = minimalChart('chart-2');

  handOverChart(from, to);

  expect(cleared).toEqual(['drawing', 'indicator']);
});

test('activating a chart no chart has throws and sends nothing', async () => {
  const { store, sends, actions } = openWindow({ charts: ['chart-1', 'chart-2'], active: 'chart-1' });

  expect(() => actions.activateChart('chart-9')).toThrow('No open chart has the key "chart-9".');
  await settleSends();

  expect(sends).toEqual([]);
  expect(store.getState().activeKey).toBe('chart-1');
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

  const commands = (await stubInvocations(page)).map((entry) => entry.cmd);
  const shown = (await stubInvocations(page)).find((entry) => entry.cmd === 'show_charts');
  expect(shown?.args).toEqual({ chartIds: [STUB_CHART_ID, SECOND_CHART_ID], activeChartId: SECOND_CHART_ID });
  expect(commands.indexOf('show_charts')).toBeLessThan(commands.indexOf('request_history'));
});
