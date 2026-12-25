import { expect, test } from '@playwright/test';
import type { ChartGroup, ChartSelection, SavedChart } from '../src/features/chart-groups/chartGroups';
import { tabLabel } from '../src/features/chart-tabs/tabLabel';
import { dropIndexAt, dropMarkAt, landingIndexAt, moveTabId, type TabBox } from '../src/features/chart-tabs/tabOrder';

const ACCOUNT = 'demo-1';

/** The interval every saved selection carries; a tab label never reads it. */
const TIMEFRAME = '1h';

/** Three tab boxes along the bar, their middles standing at 50, 152 and 254. */
const BOXES: readonly TabBox[] = [
  { left: 0, width: 100 },
  { left: 102, width: 100 },
  { left: 204, width: 100 },
];

const TAB_IDS = ['chart-1', 'chart-2', 'chart-3'];

/** One saved chart whose selections hold the symbol `symbols` gives each account. */
function savedChart(chartId: string, symbols: Readonly<Record<string, string>>): SavedChart {
  const selections = new Map<string, ChartSelection>();
  for (const [accountKey, symbol] of Object.entries(symbols)) {
    selections.set(accountKey, { symbol, timeframe: TIMEFRAME });
  }
  // A tab label reads a chart's id and its selections and nothing else of it.
  return { chartId, selections } as unknown as SavedChart;
}

/** One saved group holding what a tab label reads: its name, its charts, its layout and the chart it shows. */
function savedGroup(
  name: string | undefined,
  charts: readonly SavedChart[],
  activeChartId: string,
  paneCount: number,
): ChartGroup {
  return { groupId: 'group-1', name, activeChartId, charts, layout: { paneCount } } as unknown as ChartGroup;
}

const EURO_CHART = savedChart('chart-1', { [ACCOUNT]: 'EURUSD' });
const POUND_CHART = savedChart('chart-2', { [ACCOUNT]: 'GBPUSD' });
const OTHER_ACCOUNT_CHART = savedChart('chart-3', { 'demo-2': 'USDJPY' });

/** The groups the tab label rules read, one per situation they tell apart. */
const NAMED_TAB = savedGroup('Swings', [EURO_CHART, POUND_CHART], 'chart-1', 2);
const SINGLE_CHART_TAB = savedGroup(undefined, [EURO_CHART], 'chart-1', 1);
const SECOND_CHART_SHOWN_TAB = savedGroup(undefined, [EURO_CHART, POUND_CHART], 'chart-2', 1);
const THREE_CHART_TAB = savedGroup(undefined, [EURO_CHART, POUND_CHART, OTHER_ACCOUNT_CHART], 'chart-1', 1);
const SPLIT_TAB = savedGroup(undefined, [EURO_CHART, POUND_CHART], 'chart-1', 2);
const OTHER_ACCOUNT_TAB = savedGroup(undefined, [OTHER_ACCOUNT_CHART], 'chart-3', 1);
const BLANK_NAME_TAB = savedGroup('   ', [EURO_CHART], 'chart-1', 1);

test('tab label: a tab with a name reads its name, however many panes it holds', () => {
  expect(tabLabel(NAMED_TAB, 'EURUSD', ACCOUNT)).toBe('Swings');
});

test('tab label: a tab the window draws reads its live symbol', () => {
  expect(tabLabel(SINGLE_CHART_TAB, 'EURUSD', ACCOUNT)).toBe('EURUSD');
});

test('tab label: a tab the window does not draw reads the saved symbol of the account', () => {
  expect(tabLabel(SINGLE_CHART_TAB, undefined, ACCOUNT)).toBe('EURUSD');
});

test('tab label: a live symbol the chart has none of falls back to the saved one', () => {
  expect(tabLabel(SINGLE_CHART_TAB, '', ACCOUNT)).toBe('EURUSD');
});

test('tab label: a tab reads the selection of the chart the group shows, never a neighbour chart one', () => {
  expect(tabLabel(SECOND_CHART_SHOWN_TAB, undefined, ACCOUNT)).toBe('GBPUSD');
});

test('tab label: a single layout counts its own pane, not the three charts it keeps', () => {
  expect(tabLabel(THREE_CHART_TAB, 'EURUSD', ACCOUNT)).toBe('EURUSD');
});

test('tab label: a split layout adds how many panes it holds to the live symbol', () => {
  expect(tabLabel(SPLIT_TAB, 'EURUSD', ACCOUNT)).toBe('EURUSD · 2');
});

test('tab label: a split layout adds how many panes it holds to the saved symbol', () => {
  expect(tabLabel(SPLIT_TAB, undefined, ACCOUNT)).toBe('EURUSD · 2');
});

test('tab label: a tab the account never showed, without a live symbol, reads as a new chart', () => {
  expect(tabLabel(OTHER_ACCOUNT_TAB, undefined, ACCOUNT)).toBe('New chart');
});

test('tab label: a tab read for no account at all, without a live symbol, reads as a new chart', () => {
  expect(tabLabel(SINGLE_CHART_TAB, undefined, undefined)).toBe('New chart');
});

test('tab label: a blank name is no name, so the tab falls back to its symbol', () => {
  expect(tabLabel(BLANK_NAME_TAB, 'EURUSD', ACCOUNT)).toBe('EURUSD');
});

test('moving a tab id carries it to either end and to the middle of the bar', () => {
  expect(moveTabId(TAB_IDS, 'chart-3', 0)).toEqual(['chart-3', 'chart-1', 'chart-2']);
  expect(moveTabId(TAB_IDS, 'chart-1', 2)).toEqual(['chart-2', 'chart-3', 'chart-1']);
  expect(moveTabId(TAB_IDS, 'chart-1', 1)).toEqual(['chart-2', 'chart-1', 'chart-3']);
  expect(moveTabId(TAB_IDS, 'chart-3', 9)).toEqual(['chart-1', 'chart-2', 'chart-3']);
});

test('moving a tab id onto where it already stands leaves the ids as they came', () => {
  expect(moveTabId(TAB_IDS, 'chart-2', 1)).toBe(TAB_IDS);
  expect(moveTabId(TAB_IDS, 'no-such-tab', 0)).toBe(TAB_IDS);
});

test('a pointer lands before the first tab, between two tabs and past the last one', () => {
  expect(dropIndexAt(10, BOXES)).toBe(0);
  expect(dropIndexAt(50, BOXES)).toBe(0);
  expect(dropIndexAt(60, BOXES)).toBe(1);
  expect(dropIndexAt(200, BOXES)).toBe(2);
  expect(dropIndexAt(300, BOXES)).toBe(3);
});

test('a pointer in the gap past the next tab moves the dragged tab one place right', () => {
  // 200 stands between the boxes of chart-2 and chart-3.
  const gap = dropIndexAt(200, BOXES);
  expect(moveTabId(TAB_IDS, 'chart-1', landingIndexAt(gap, 0))).toEqual(['chart-2', 'chart-1', 'chart-3']);
});

test('a pointer in the gap before the previous tab moves the dragged tab one place left', () => {
  // 120 stands between the boxes of chart-1 and chart-2.
  const gap = dropIndexAt(120, BOXES);
  expect(moveTabId(TAB_IDS, 'chart-3', landingIndexAt(gap, 2))).toEqual(['chart-1', 'chart-3', 'chart-2']);
});

test('a pointer before the first tab and past the last carry the dragged tab to either end', () => {
  const startGap = dropIndexAt(10, BOXES);
  expect(moveTabId(TAB_IDS, 'chart-3', landingIndexAt(startGap, 2))).toEqual(['chart-3', 'chart-1', 'chart-2']);
  const endGap = dropIndexAt(300, BOXES);
  expect(moveTabId(TAB_IDS, 'chart-1', landingIndexAt(endGap, 0))).toEqual(['chart-2', 'chart-3', 'chart-1']);
});

test('a pointer in either gap beside the dragged tab keeps its place in the bar', () => {
  expect(moveTabId(TAB_IDS, 'chart-2', landingIndexAt(dropIndexAt(120, BOXES), 1))).toBe(TAB_IDS);
  expect(moveTabId(TAB_IDS, 'chart-2', landingIndexAt(dropIndexAt(200, BOXES), 1))).toBe(TAB_IDS);
});

test('the landing mark stands at the left edge of the tab landed before, and past the last tab at the end', () => {
  expect(dropMarkAt(0, BOXES)).toBe(0);
  expect(dropMarkAt(2, BOXES)).toBe(204);
  expect(dropMarkAt(3, BOXES)).toBe(304);
  expect(dropMarkAt(0, [])).toBe(0);
});
