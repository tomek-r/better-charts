import { expect, test } from '@playwright/test';
import { evenLayoutSizes, type ChartLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { readChartGroups, readSavedChart, type ChartSync } from '../src/features/chart-groups/chartGroups';
import { ROWS_2_1 } from './helpers/chartLayoutFixtures';

const UNREADABLE_MESSAGE = 'The saved charts could not be read';

const UNEVEN_SIZES: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[0.25, 0.75], [1]] };
const EVEN_SIZES: ChartLayoutSizes = evenLayoutSizes(ROWS_2_1);
/** Two switches on and three off, so a switch read wrong shows in the read back. */
const SYNC_SWITCHES: ChartSync = { symbol: true, interval: true, crosshair: false, time: false, dateRange: false };

/** One chart as the backend answers it, its selections keyed by the account each belongs to. */
function chartWire(chartId: string, templateId: string, selections: unknown): Record<string, unknown> {
  return { chartId, templateId, selections };
}

/** One group as the backend answers it, every field filled, with the fields a test is about replaced. */
function groupWire(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    groupId: 'group-btc',
    name: 'Bitcoin',
    layoutId: 'rows-2-1',
    layoutSizes: UNEVEN_SIZES,
    sync: SYNC_SWITCHES,
    activeChartId: 'chart-btc',
    isActive: true,
    charts: [
      chartWire('chart-btc', 'template-btc', { 'account-1': { symbol: 'BTCUSDT', timeframe: '1h' } }),
      chartWire('chart-eth', 'template-eth', {}),
    ],
    ...overrides,
  };
}

/** The group `groupWire` reads back as, before a test replaces the fields it is about. */
function expectedGroup(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    groupId: 'group-btc',
    name: 'Bitcoin',
    layout: ROWS_2_1,
    sizes: UNEVEN_SIZES,
    sync: SYNC_SWITCHES,
    activeChartId: 'chart-btc',
    isActive: true,
    charts: [
      {
        chartId: 'chart-btc',
        templateId: 'template-btc',
        selections: new Map([['account-1', { symbol: 'BTCUSDT', timeframe: '1h' }]]),
      },
      { chartId: 'chart-eth', templateId: 'template-eth', selections: new Map() },
    ],
    ...overrides,
  };
}

const NON_FITTING_SIZES: readonly (readonly [string, unknown])[] = [
  ['text in place of sizes', 'even'],
  ['an array in place of sizes', [0.5, 0.5]],
  ['groups that do not fill the tab', { groups: [0.2, 0.3], panes: [[0.25, 0.75], [1]] }],
  ['panes of another layout', { groups: [0.5, 0.5], panes: [[1], [1]] }],
  ['groups of another layout', { groups: [1], panes: [[1]] }],
  ['panes written as text', { groups: [0.3, 0.7], panes: [['0.25', '0.75'], [1]] }],
  ['a negative group', { groups: [1.3, -0.3], panes: [[0.25, 0.75], [1]] }],
];

const CHART_WITHOUT_TEMPLATE = { chartId: 'chart-btc', selections: {} };
const CHART_WITH_TEXT_SELECTIONS = { chartId: 'chart-btc', templateId: 'template-btc', selections: 'none' };
const CHART_WITH_NUMBER_TIMEFRAME = {
  chartId: 'chart-btc',
  templateId: 'template-btc',
  selections: { 'account-1': { symbol: 'BTCUSDT', timeframe: 60 } },
};
const DUPLICATE_CHARTS = [chartWire('chart-btc', 'template-btc', {}), chartWire('chart-btc', 'template-eth', {})];
/** One chart more than a group holds: nine, the widest layout holding eight panes. */
const CHARTS_OVER_THE_LIMIT = 9;
const TOO_MANY_CHARTS = Array.from({ length: CHARTS_OVER_THE_LIMIT }, (_, index) =>
  chartWire(index === 0 ? 'chart-btc' : `chart-${index}`, 'template-btc', {}),
);
const TWO_ACTIVE_GROUPS = [
  groupWire(),
  groupWire({
    groupId: 'group-doge',
    activeChartId: 'chart-doge',
    charts: [chartWire('chart-doge', 'template-doge', {})],
  }),
];

const REFUSED_SAVED_LISTS: readonly (readonly [string, unknown])[] = [
  ['a value that is not a list', 'groups'],
  ['an empty list', []],
  ['a group that is not a record', [42]],
  ['a group with no id', [groupWire({ groupId: undefined })]],
  ['a group whose name is not text', [groupWire({ name: 42 })]],
  ['a group whose active flag is not a boolean', [groupWire({ isActive: 'yes' })]],
  ['a group whose sync is not a record', [groupWire({ sync: null })]],
  ['a group whose date range switch is text', [groupWire({ sync: { ...SYNC_SWITCHES, dateRange: 'true' } })]],
  ['a layout id this build does not know', [groupWire({ layoutId: 'rows-9-9' })]],
  ['a group with no chart', [groupWire({ charts: [] })]],
  ['a group with more charts than it holds', [groupWire({ charts: TOO_MANY_CHARTS })]],
  ['a group whose active chart is no chart of its group', [groupWire({ activeChartId: 'chart-doge' })]],
  ['a group with a chart without a template', [groupWire({ charts: [CHART_WITHOUT_TEMPLATE] })]],
  ['a group with a chart whose selections are text', [groupWire({ charts: [CHART_WITH_TEXT_SELECTIONS] })]],
  ['a group with a selection whose timeframe is a number', [groupWire({ charts: [CHART_WITH_NUMBER_TIMEFRAME] })]],
  ['a group with a chart id used twice', [groupWire({ charts: DUPLICATE_CHARTS })]],
  ['a list with no active group', [groupWire({ isActive: false })]],
  ['a list with two active groups', TWO_ACTIVE_GROUPS],
];

test('a saved group reads back with every field', () => {
  expect(readChartGroups([groupWire()])).toEqual([expectedGroup()]);
});

test('a group without a name or sizes reads back unnamed with even sizes', () => {
  const groups = readChartGroups([groupWire({ name: null, layoutSizes: null })]);

  expect(groups).toEqual([expectedGroup({ name: undefined, sizes: EVEN_SIZES })]);
});

for (const [problem, layoutSizes] of NON_FITTING_SIZES) {
  test(`sizes that do not fit the layout read back even: ${problem}`, () => {
    const groups = readChartGroups([groupWire({ layoutSizes })]);

    expect(groups.map((group) => group.sizes)).toEqual([EVEN_SIZES]);
  });
}

for (const [refusal, saved] of REFUSED_SAVED_LISTS) {
  test(`the saved charts are refused for ${refusal}`, () => {
    expect(() => readChartGroups(saved)).toThrow(UNREADABLE_MESSAGE);
  });
}

test('the chart a group adds reads back with its selections and refuses a broken one', () => {
  const chart = chartWire('chart-doge', 'template-doge', { 'account-1': { symbol: 'DOGEUSDT', timeframe: '4h' } });

  expect(readSavedChart(chart)).toEqual({
    chartId: 'chart-doge',
    templateId: 'template-doge',
    selections: new Map([['account-1', { symbol: 'DOGEUSDT', timeframe: '4h' }]]),
  });
  expect(() => readSavedChart(CHART_WITHOUT_TEMPLATE)).toThrow(UNREADABLE_MESSAGE);
});
