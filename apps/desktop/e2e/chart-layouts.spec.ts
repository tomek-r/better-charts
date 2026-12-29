import { expect, test } from '@playwright/test';
import {
  CHART_LAYOUTS,
  DEFAULT_CHART_LAYOUT,
  type ChartLayout,
  findChartLayout,
  layoutAfterRemovingPane,
} from '../src/features/chart/layout/chartLayouts';
import {
  evenLayoutSizes,
  layoutPaneRects,
  readLayoutSizes,
  type ChartLayoutSizes,
  type ChartPaneRect,
} from '../src/features/chart/layout/chartLayoutSizes';
import {
  dividerAxis,
  dragLayoutDivider,
  firstPaneSharePercent,
  layoutDividerRect,
  layoutDividers,
  minPanePxOf,
  type LayoutDivider,
} from '../src/features/chart/layout/layoutDividers';
import { layoutOf, ROWS_2_1 } from './helpers/chartLayoutFixtures';

const GEOMETRY_EPSILON = 1e-9;

const UNEVEN_SIZES: ChartLayoutSizes = { groups: [0.4, 0.6], panes: [[0.25, 0.75], [1]] };
const ROWS_SIZES: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[0.25, 0.75], [1]] };
const COLUMNS_SIZES: ChartLayoutSizes = { groups: [0.4, 0.6], panes: [[1], [0.3, 0.7]] };

const COLUMNS_1_2 = layoutOf('columns-1-2');
const GROUP_DIVIDER: LayoutDivider = { kind: 'group', index: 0 };
const FIRST_GROUP_PANE_DIVIDER: LayoutDivider = { kind: 'pane', group: 0, index: 0 };
const SECOND_GROUP_PANE_DIVIDER: LayoutDivider = { kind: 'pane', group: 1, index: 0 };

function overlapArea(first: ChartPaneRect, second: ChartPaneRect): number {
  const width = Math.min(first.left + first.width, second.left + second.width) - Math.max(first.left, second.left);
  const height = Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top);
  return Math.max(0, width) * Math.max(0, height);
}

function dragFixture(divider: LayoutDivider, deltaPx: number, extentPx: number, minPanePx: number): ChartLayoutSizes {
  return dragLayoutDivider({ layout: ROWS_2_1, sizes: UNEVEN_SIZES, divider, deltaPx, extentPx, minPanePx });
}

function expectFallbackToEven(raw: unknown): void {
  expect(readLayoutSizes(ROWS_2_1, raw)).toEqual(evenLayoutSizes(ROWS_2_1));
}

test('the menu lists all 26 layouts in saved id order', () => {
  expect(CHART_LAYOUTS).toHaveLength(26);
  expect(CHART_LAYOUTS.map((layout) => layout.id)).toEqual([
    'single',
    'columns-1-1',
    'rows-1-1',
    'rows-1-1-1',
    'columns-1-1-1',
    'columns-1-2',
    'rows-2-1',
    'rows-1-2',
    'columns-2-1',
    'rows-2-2',
    'columns-1-1-1-1',
    'rows-1-1-1-1',
    'columns-1-3',
    'rows-1-3',
    'rows-2-1-1',
    'rows-1-4',
    'columns-1-4',
    'rows-2-3',
    'columns-1-1-1-1-1',
    'rows-3-3',
    'rows-2-2-2',
    'columns-1-1-1-1-1-1',
    'columns-1-1-1-1-1-1-1',
    'rows-4-4',
    'rows-2-2-2-2',
    'columns-1-1-1-1-1-1-1-1',
  ]);
});

test('the default layout is a single column pane', () => {
  expect(DEFAULT_CHART_LAYOUT.id).toBe('single');
  expect(DEFAULT_CHART_LAYOUT.direction).toBe('columns');
  expect(DEFAULT_CHART_LAYOUT.groups).toEqual([1]);
});

test('every layout id is unique and found by its id', () => {
  const ids = CHART_LAYOUTS.map((layout) => layout.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const layout of CHART_LAYOUTS) {
    expect(findChartLayout(layout.id)).toBe(layout);
  }
  expect(findChartLayout('rows-2-1-1-1')).toBeUndefined();
});

test('no layout holds more than eight panes and each pane count matches its groups', () => {
  for (const layout of CHART_LAYOUTS) {
    expect(layout.paneCount).toBe(layout.groups.reduce((sum, paneCount) => sum + paneCount, 0));
    expect(layout.paneCount).toBeLessThanOrEqual(8);
  }
});

test('only the four long column layouts carry a numbered icon', () => {
  const iconLayouts = CHART_LAYOUTS.filter((layout) => layout.iconNumber !== undefined);
  expect(iconLayouts.map((layout) => [layout.id, layout.iconNumber])).toEqual([
    ['columns-1-1-1-1-1', 5],
    ['columns-1-1-1-1-1-1', 6],
    ['columns-1-1-1-1-1-1-1', 7],
    ['columns-1-1-1-1-1-1-1-1', 8],
  ]);
});

test('rows-2-1 stacks a two-pane row over one wide pane with uneven sizes', () => {
  expect(layoutPaneRects(ROWS_2_1, ROWS_SIZES)).toEqual([
    { left: 0, top: 0, width: 0.25, height: 0.3 },
    { left: 0.25, top: 0, width: 0.75, height: 0.3 },
    { left: 0, top: 0.3, width: 1, height: 0.7 },
  ]);
});

test('columns-1-2 stacks two panes beside one tall pane with uneven sizes', () => {
  expect(layoutPaneRects(COLUMNS_1_2, COLUMNS_SIZES)).toEqual([
    { left: 0, top: 0, width: 0.4, height: 1 },
    { left: 0.4, top: 0, width: 0.6, height: 0.3 },
    { left: 0.4, top: 0.3, width: 0.6, height: 0.7 },
  ]);
});

for (const layout of CHART_LAYOUTS) {
  test(`${layout.id} fills the chart with non-overlapping pane rects`, () => {
    const rects = layoutPaneRects(layout, evenLayoutSizes(layout));

    expect(rects).toHaveLength(layout.paneCount);
    for (const rect of rects) {
      expect(rect.left).toBeGreaterThanOrEqual(-GEOMETRY_EPSILON);
      expect(rect.top).toBeGreaterThanOrEqual(-GEOMETRY_EPSILON);
      expect(rect.left + rect.width).toBeLessThanOrEqual(1 + GEOMETRY_EPSILON);
      expect(rect.top + rect.height).toBeLessThanOrEqual(1 + GEOMETRY_EPSILON);
    }
    for (const [index, first] of rects.entries()) {
      for (const second of rects.slice(index + 1)) {
        expect(overlapArea(first, second)).toBeLessThanOrEqual(GEOMETRY_EPSILON);
      }
    }
    expect(rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)).toBeCloseTo(1, 9);
  });
}

test('each layout divides its groups and panes at every neighbouring boundary', () => {
  for (const layout of CHART_LAYOUTS) {
    const expectedCount = layout.groups.length - 1 + layout.groups.reduce((total, panes) => total + panes - 1, 0);
    expect(layoutDividers(layout)).toHaveLength(expectedCount);
  }
});

test('a divider is dragged along the axis of the panes or groups it separates', () => {
  expect(dividerAxis(ROWS_2_1, GROUP_DIVIDER)).toBe('y');
  expect(dividerAxis(ROWS_2_1, FIRST_GROUP_PANE_DIVIDER)).toBe('x');
  expect(dividerAxis(COLUMNS_1_2, GROUP_DIVIDER)).toBe('x');
  expect(dividerAxis(COLUMNS_1_2, SECOND_GROUP_PANE_DIVIDER)).toBe('y');
});

test('a group divider lies across the whole grid and a pane divider only across its group', () => {
  expect(layoutDividerRect(ROWS_2_1, ROWS_SIZES, GROUP_DIVIDER)).toEqual({ left: 0, top: 0.3, width: 1, height: 0 });
  expect(layoutDividerRect(ROWS_2_1, ROWS_SIZES, FIRST_GROUP_PANE_DIVIDER)).toEqual({
    left: 0.25,
    top: 0,
    width: 0,
    height: 0.3,
  });
  expect(layoutDividerRect(COLUMNS_1_2, COLUMNS_SIZES, GROUP_DIVIDER)).toEqual({
    left: 0.4,
    top: 0,
    width: 0,
    height: 1,
  });
  expect(layoutDividerRect(COLUMNS_1_2, COLUMNS_SIZES, SECOND_GROUP_PANE_DIVIDER)).toEqual({
    left: 0.4,
    top: 0.3,
    width: 0.6,
    height: 0,
  });
});

test('a divider stands nowhere in sizes that hold no such pair, and answers no share of one', () => {
  const singlePaneGroups: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[1], [1]] };
  expect(layoutDividerRect(ROWS_2_1, singlePaneGroups, FIRST_GROUP_PANE_DIVIDER)).toBeUndefined();
  expect(layoutDividerRect(ROWS_2_1, UNEVEN_SIZES, SECOND_GROUP_PANE_DIVIDER)).toBeUndefined();
  expect(firstPaneSharePercent(ROWS_2_1, singlePaneGroups, FIRST_GROUP_PANE_DIVIDER)).toBe(50);
});

test('a divider reports the share of its pair the first pane holds, and the minimum of its own axis', () => {
  expect(firstPaneSharePercent(ROWS_2_1, UNEVEN_SIZES, GROUP_DIVIDER)).toBe(40);
  expect(firstPaneSharePercent(ROWS_2_1, UNEVEN_SIZES, FIRST_GROUP_PANE_DIVIDER)).toBe(25);
  expect(minPanePxOf('x')).toBe(160);
  expect(minPanePxOf('y')).toBe(100);
});

test('dragging a group divider moves only its two neighbouring groups', () => {
  const moved = dragFixture(GROUP_DIVIDER, 100, 1000, 100);
  expect(moved.groups).toEqual([0.5, 0.5]);
  expect(moved.panes).toBe(UNEVEN_SIZES.panes);
});

test('dragging a pane divider moves only its two neighbouring panes', () => {
  const moved = dragFixture(FIRST_GROUP_PANE_DIVIDER, 250, 1000, 100);
  expect(moved.panes[0]).toEqual([0.5, 0.5]);
  expect(moved.groups).toBe(UNEVEN_SIZES.groups);
  expect(moved.panes[1]).toBe(UNEVEN_SIZES.panes[1]);
});

test('a divider drag clamps at the minimum pane size on either side', () => {
  const grownFirst = dragFixture(GROUP_DIVIDER, 900, 1000, 250);
  const shrunkFirst = dragFixture(GROUP_DIVIDER, -900, 1000, 250);
  expect(grownFirst.groups).toEqual([0.75, 0.25]);
  expect(shrunkFirst.groups).toEqual([0.25, 0.75]);
});

test('a drag returns the same sizes when the layout cannot hold two minimum panes', () => {
  const moved = dragFixture(GROUP_DIVIDER, 10, 100, 60);
  expect(moved).toBe(UNEVEN_SIZES);
});

test('a drag with a non-finite value or an extent not above zero returns the same sizes', () => {
  const invalidDrags: readonly (readonly [number, number, number])[] = [
    [Number.NaN, 1000, 100],
    [Number.POSITIVE_INFINITY, 1000, 100],
    [10, Number.NaN, 100],
    [10, Number.POSITIVE_INFINITY, 100],
    [10, 0, 100],
    [10, -1000, 100],
    [10, 1000, Number.NaN],
  ];
  for (const [deltaPx, extentPx, minPanePx] of invalidDrags) {
    expect(dragFixture(GROUP_DIVIDER, deltaPx, extentPx, minPanePx)).toBe(UNEVEN_SIZES);
  }
});

test('saved sizes with the layout shape and unit sums are read back', () => {
  expect(readLayoutSizes(ROWS_2_1, UNEVEN_SIZES)).toEqual(UNEVEN_SIZES);
});

test('a saved record with the wrong shape falls back to even sizes', () => {
  const { groups, panes } = UNEVEN_SIZES;
  expectFallbackToEven(null);
  expectFallbackToEven('sizes');
  expectFallbackToEven({ groups: [0.2, 0.3, 0.5], panes });
  expectFallbackToEven({ groups, panes: [[0.5, 0.5]] });
  expectFallbackToEven({ groups, panes: [[1], [1]] });
  expectFallbackToEven({
    groups,
    panes: [
      [0.5, 0.5],
      [0.5, 0.5],
    ],
  });
  expectFallbackToEven({ groups: 'groups', panes });
  expectFallbackToEven({ groups, panes: [null, [1]] });
});

test('saved values that are negative, zero, non-finite, text or not unit sums fall back to even sizes', () => {
  const { groups, panes } = UNEVEN_SIZES;
  expectFallbackToEven({ groups: [1.1, -0.1], panes });
  expectFallbackToEven({ groups, panes: [[1.1, -0.1], [1]] });
  expectFallbackToEven({ groups: [0, 1], panes });
  expectFallbackToEven({ groups, panes: [[0, 1], [1]] });
  expectFallbackToEven({ groups: [Number.NaN, 1], panes });
  expectFallbackToEven({ groups, panes: [[0.5, Number.NaN], [1]] });
  expectFallbackToEven({ groups: [Number.POSITIVE_INFINITY, 0], panes });
  expectFallbackToEven({ groups: ['0.4', '0.6'], panes });
  expectFallbackToEven({ groups, panes: [['0.25', '0.75'], [1]] });
  expectFallbackToEven({ groups: [0.4, 0.5], panes });
  expectFallbackToEven({ groups, panes: [[0.4, 0.5], [1]] });
});

test('layoutAfterRemovingPane reduces every multi-pane layout by one pane and keeps single unchanged', () => {
  expect(layoutAfterRemovingPane(DEFAULT_CHART_LAYOUT, 0)).toBe(DEFAULT_CHART_LAYOUT);
  for (const layout of CHART_LAYOUTS) {
    if (layout.paneCount <= 1) {
      continue;
    }
    for (let paneIndex = 0; paneIndex < layout.paneCount; paneIndex += 1) {
      const next = layoutAfterRemovingPane(layout, paneIndex);
      expect(next.paneCount).toBe(layout.paneCount - 1);
    }
  }
});

test('layoutAfterRemovingPane picks natural layouts when collapsing specific panes', () => {
  expect(layoutAfterRemovingPane(layoutOf('columns-1-1'), 0).id).toBe('single');
  expect(layoutAfterRemovingPane(layoutOf('rows-1-1'), 1).id).toBe('single');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), 0).id).toBe('rows-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), 2).id).toBe('columns-1-1');
  expect(layoutAfterRemovingPane(layoutOf('columns-1-2'), 0).id).toBe('rows-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-2'), 3).id).toBe('rows-2-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-3-3'), 0).paneCount).toBe(5);
  expect(layoutAfterRemovingPane(layoutOf('rows-4-4'), 0).paneCount).toBe(7);
});

test('layoutAfterRemovingPane clamps a pane index outside the layout into it', () => {
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), -1).id).toBe('rows-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), 99).id).toBe('columns-1-1');
});

test('layoutAfterRemovingPane counts the pane index from the groups it belongs to', () => {
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), 1).id).toBe('rows-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1'), 2).id).toBe('columns-1-1');
});

test('layoutAfterRemovingPane turns a lone group into the opposite direction strip of single panes', () => {
  expect(layoutAfterRemovingPane(layoutOf('rows-1-3'), 0).id).toBe('columns-1-1-1');
  expect(layoutAfterRemovingPane(layoutOf('columns-1-3'), 0).id).toBe('rows-1-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-1-4'), 0).id).toBe('columns-1-1-1-1');
  expect(layoutAfterRemovingPane(layoutOf('columns-1-4'), 0).id).toBe('rows-1-1-1-1');
});

test('layoutAfterRemovingPane keeps the reduced group shape when a layout holds it', () => {
  expect(layoutAfterRemovingPane(layoutOf('rows-3-3'), 0).id).toBe('rows-2-3');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-3'), 0).id).toBe('rows-1-3');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-3'), 2).id).toBe('rows-2-2');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1-1'), 0).id).toBe('rows-1-1-1');
  expect(layoutAfterRemovingPane(layoutOf('rows-2-1-1'), 2).id).toBe('rows-2-1');
});

test('layoutAfterRemovingPane falls back to a same-direction layout of the reduced pane count', () => {
  expect(layoutAfterRemovingPane(layoutOf('rows-2-2-2'), 0).id).toBe('rows-1-4');
  expect(layoutAfterRemovingPane(layoutOf('rows-4-4'), 0).id).toBe('columns-1-1-1-1-1-1-1');
});

test('layoutAfterRemovingPane falls back to the default for a layout it cannot reduce', () => {
  const noPanes: ChartLayout = { id: 'empty', direction: 'rows', groups: [], paneCount: 0, iconNumber: undefined };
  const oversize: ChartLayout = {
    id: 'oversize',
    direction: 'rows',
    groups: [5, 5],
    paneCount: 10,
    iconNumber: undefined,
  };

  expect(layoutAfterRemovingPane(noPanes, 0)).toBe(DEFAULT_CHART_LAYOUT);
  expect(layoutAfterRemovingPane(oversize, 0)).toBe(DEFAULT_CHART_LAYOUT);
});
