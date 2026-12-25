import { expect, test } from '@playwright/test';
import { readChartGroup } from '../src/features/chart-groups/chartGroups';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { layoutOf } from './helpers/chartLayoutFixtures';

/** What every refusal says: a group this build cannot read is an error, never a default tab. */
const UNREADABLE_MESSAGE = 'The saved charts could not be read';
/** The layout and ids of a readable group. */
const SINGLE_LAYOUT_ID = 'single';
const GROUP_ID = 'group-1';
const CHART_ID = 'chart-1';
const TEMPLATE_ID = 'default';
const UNKNOWN_LAYOUT_ID = 'unknown-layout';
const OTHER_CHART_ID = 'chart-2';
/** The switches of a readable group: the crosshair on, the rest off. */
const CROSSHAIR_ONLY_SYNC = {
  symbol: false,
  interval: false,
  crosshair: true,
  time: false,
  dateRange: false,
};

/** One group as `load_chart_groups` answers it, every field readable unless `overrides` replaces it. */
function readableGroup(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    groupId: GROUP_ID,
    name: null,
    layoutId: SINGLE_LAYOUT_ID,
    layoutSizes: null,
    sync: CROSSHAIR_ONLY_SYNC,
    activeChartId: CHART_ID,
    isActive: true,
    charts: [{ chartId: CHART_ID, templateId: TEMPLATE_ID, selections: {} }],
    ...overrides,
  };
}

test('a readable group is read with its layout, sizes and charts', () => {
  const layout = layoutOf(SINGLE_LAYOUT_ID);

  const group = readChartGroup(readableGroup());

  expect(group).toEqual({
    groupId: GROUP_ID,
    name: undefined,
    layout,
    sizes: evenLayoutSizes(layout),
    sync: CROSSHAIR_ONLY_SYNC,
    activeChartId: CHART_ID,
    isActive: true,
    charts: [{ chartId: CHART_ID, templateId: TEMPLATE_ID, selections: new Map() }],
  });
});

test('a group missing a field is refused', () => {
  const group = readableGroup();
  delete group.layoutId;

  expect(() => readChartGroup(group)).toThrow(UNREADABLE_MESSAGE);
});

test('a group on an unknown layout is refused', () => {
  expect(() => readChartGroup(readableGroup({ layoutId: UNKNOWN_LAYOUT_ID }))).toThrow(UNREADABLE_MESSAGE);
});

test('a group whose active chart is not one of its charts is refused', () => {
  expect(() => readChartGroup(readableGroup({ activeChartId: OTHER_CHART_ID }))).toThrow(UNREADABLE_MESSAGE);
});

test('a value that is not a group object is refused', () => {
  expect(() => readChartGroup('not a chart group')).toThrow(UNREADABLE_MESSAGE);
});
