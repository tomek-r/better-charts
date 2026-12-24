import { expect, test } from '@playwright/test';
import {
  CHART_LAYOUTS,
  DEFAULT_CHART_LAYOUT,
  findChartLayout,
  type ChartLayout,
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

const EXPECTED_LAYOUT_IDS = [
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
];

const ICON_LAYOUT_NUMBERS = [
  ['columns-1-1-1-1-1', 5],
  ['columns-1-1-1-1-1-1', 6],
  ['columns-1-1-1-1-1-1-1', 7],
  ['columns-1-1-1-1-1-1-1-1', 8],
];

const GEOMETRY_EPSILON = 1e-9;

const UNEVEN_SIZES: ChartLayoutSizes = { groups: [0.4, 0.6], panes: [[0.25, 0.75], [1]] };

function expectWithinUnitSquare(rect: ChartPaneRect): void {
  expect(rect.left).toBeGreaterThanOrEqual(-GEOMETRY_EPSILON);
  expect(rect.top).toBeGreaterThanOrEqual(-GEOMETRY_EPSILON);
  expect(rect.left + rect.width).toBeLessThanOrEqual(1 + GEOMETRY_EPSILON);
  expect(rect.top + rect.height).toBeLessThanOrEqual(1 + GEOMETRY_EPSILON);
}

function overlapArea(first: ChartPaneRect, second: ChartPaneRect): number {
  const width = Math.min(first.left + first.width, second.left + second.width) - Math.max(first.left, second.left);
  const height = Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top);
  return Math.max(0, width) * Math.max(0, height);
}

function rectArea(rect: ChartPaneRect): number {
  return rect.width * rect.height;
}

function expectFallbackToEven(layout: ChartLayout, raw: unknown): void {
  expect(readLayoutSizes(layout, raw)).toEqual(evenLayoutSizes(layout));
}

function dragFixture(divider: LayoutDivider, deltaPx: number, extentPx: number, minPanePx: number): ChartLayoutSizes {
  return dragLayoutDivider({ layout: ROWS_2_1, sizes: UNEVEN_SIZES, divider, deltaPx, extentPx, minPanePx });
}

test('the menu lists all 26 layouts in saved id order', () => {
  expect(CHART_LAYOUTS).toHaveLength(26);
  expect(CHART_LAYOUTS.map((layout) => layout.id)).toEqual(EXPECTED_LAYOUT_IDS);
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
    const groupPaneCount = layout.groups.reduce((sum, paneCount) => sum + paneCount, 0);
    expect(layout.paneCount).toBe(groupPaneCount);
    expect(layout.paneCount).toBeLessThanOrEqual(8);
  }
});

test('only the four long column layouts carry a numbered icon', () => {
  const iconLayouts = CHART_LAYOUTS.filter((layout) => layout.iconNumber !== undefined);
  expect(iconLayouts.map((layout) => [layout.id, layout.iconNumber])).toEqual(ICON_LAYOUT_NUMBERS);
});

test('rows-2-1 stacks a two-pane row over one wide pane with uneven sizes', () => {
  const sizes: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[0.25, 0.75], [1]] };

  expect(layoutPaneRects(ROWS_2_1, sizes)).toEqual([
    { left: 0, top: 0, width: 0.25, height: 0.3 },
    { left: 0.25, top: 0, width: 0.75, height: 0.3 },
    { left: 0, top: 0.3, width: 1, height: 0.7 },
  ]);
});

test('columns-1-2 stacks two panes beside one tall pane with uneven sizes', () => {
  const layout = layoutOf('columns-1-2');
  const sizes: ChartLayoutSizes = { groups: [0.4, 0.6], panes: [[1], [0.3, 0.7]] };

  expect(layoutPaneRects(layout, sizes)).toEqual([
    { left: 0, top: 0, width: 0.4, height: 1 },
    { left: 0.4, top: 0, width: 0.6, height: 0.3 },
    { left: 0.4, top: 0.3, width: 0.6, height: 0.7 },
  ]);
});

for (const layout of CHART_LAYOUTS) {
  test(`${layout.id} fills the chart with non-overlapping pane rects`, () => {
    const rects = layoutPaneRects(layout, evenLayoutSizes(layout));

    expect(rects).toHaveLength(layout.paneCount);
    rects.forEach(expectWithinUnitSquare);
    for (const [firstIndex, first] of rects.entries()) {
      for (const second of rects.slice(firstIndex + 1)) {
        expect(overlapArea(first, second)).toBeLessThanOrEqual(GEOMETRY_EPSILON);
      }
    }
    expect(rects.reduce((sum, rect) => sum + rectArea(rect), 0)).toBeCloseTo(1, 9);
  });
}

test('each layout divides its groups and panes at every neighbouring boundary', () => {
  for (const layout of CHART_LAYOUTS) {
    const expectedCount = layout.groups.length - 1 + layout.groups.reduce((total, panes) => total + panes - 1, 0);
    expect(layoutDividers(layout)).toHaveLength(expectedCount);
  }
});

test('a divider is dragged along the axis of the panes or groups it separates', () => {
  const columns = layoutOf('columns-1-2');
  expect(dividerAxis(ROWS_2_1, { kind: 'group', index: 0 })).toBe('y');
  expect(dividerAxis(ROWS_2_1, { kind: 'pane', group: 0, index: 0 })).toBe('x');
  expect(dividerAxis(columns, { kind: 'group', index: 0 })).toBe('x');
  expect(dividerAxis(columns, { kind: 'pane', group: 1, index: 0 })).toBe('y');
});

test('a group divider lies across the whole grid and a pane divider only across its group', () => {
  const rowsSizes: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[0.25, 0.75], [1]] };
  const columnsSizes: ChartLayoutSizes = { groups: [0.4, 0.6], panes: [[1], [0.3, 0.7]] };
  const columns = layoutOf('columns-1-2');

  expect(layoutDividerRect(ROWS_2_1, rowsSizes, { kind: 'group', index: 0 })).toEqual({
    left: 0,
    top: 0.3,
    width: 1,
    height: 0,
  });
  expect(layoutDividerRect(ROWS_2_1, rowsSizes, { kind: 'pane', group: 0, index: 0 })).toEqual({
    left: 0.25,
    top: 0,
    width: 0,
    height: 0.3,
  });
  expect(layoutDividerRect(columns, columnsSizes, { kind: 'group', index: 0 })).toEqual({
    left: 0.4,
    top: 0,
    width: 0,
    height: 1,
  });
  expect(layoutDividerRect(columns, columnsSizes, { kind: 'pane', group: 1, index: 0 })).toEqual({
    left: 0.4,
    top: 0.3,
    width: 0.6,
    height: 0,
  });
});

test('a divider stands nowhere in sizes that hold no such pair, and answers no share of one', () => {
  const divider: LayoutDivider = { kind: 'pane', group: 0, index: 0 };
  const narrow: ChartLayoutSizes = { groups: [0.3, 0.7], panes: [[1], [1]] };

  expect(layoutDividerRect(ROWS_2_1, narrow, divider)).toBeUndefined();
  expect(layoutDividerRect(ROWS_2_1, UNEVEN_SIZES, { kind: 'pane', group: 1, index: 0 })).toBeUndefined();
  expect(firstPaneSharePercent(ROWS_2_1, narrow, divider)).toBe(50);
});

test('a divider reports the share of its pair the first pane holds, and the minimum of its own axis', () => {
  expect(firstPaneSharePercent(ROWS_2_1, UNEVEN_SIZES, { kind: 'group', index: 0 })).toBe(40);
  expect(firstPaneSharePercent(ROWS_2_1, UNEVEN_SIZES, { kind: 'pane', group: 0, index: 0 })).toBe(25);
  expect(minPanePxOf('x')).toBe(160);
  expect(minPanePxOf('y')).toBe(100);
});

test('dragging a group divider moves only its two neighbouring groups', () => {
  const moved = dragFixture({ kind: 'group', index: 0 }, 100, 1000, 100);

  expect(moved.groups).toEqual([0.5, 0.5]);
  expect(moved.panes).toBe(UNEVEN_SIZES.panes);
});

test('dragging a pane divider moves only its two neighbouring panes', () => {
  const moved = dragFixture({ kind: 'pane', group: 0, index: 0 }, 250, 1000, 100);

  expect(moved.panes[0]).toEqual([0.5, 0.5]);
  expect(moved.groups).toBe(UNEVEN_SIZES.groups);
  expect(moved.panes[1]).toBe(UNEVEN_SIZES.panes[1]);
});

test('a divider drag clamps at the minimum pane size on either side', () => {
  const grownFirst = dragFixture({ kind: 'group', index: 0 }, 900, 1000, 250);
  const shrunkFirst = dragFixture({ kind: 'group', index: 0 }, -900, 1000, 250);

  expect(grownFirst.groups).toEqual([0.75, 0.25]);
  expect(shrunkFirst.groups).toEqual([0.25, 0.75]);
});

test('a drag returns the same sizes when the layout cannot hold two minimum panes', () => {
  const moved = dragFixture({ kind: 'group', index: 0 }, 10, 100, 60);

  expect(moved).toBe(UNEVEN_SIZES);
});

test('a drag with a non-finite value or an extent not above zero returns the same sizes', () => {
  const divider: LayoutDivider = { kind: 'group', index: 0 };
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
    expect(dragFixture(divider, deltaPx, extentPx, minPanePx)).toBe(UNEVEN_SIZES);
  }
});

test('saved sizes with the layout shape and unit sums are read back', () => {
  expect(readLayoutSizes(ROWS_2_1, UNEVEN_SIZES)).toEqual(UNEVEN_SIZES);
});

test('a saved record with the wrong shape falls back to even sizes', () => {
  const { groups, panes } = UNEVEN_SIZES;
  expectFallbackToEven(ROWS_2_1, null);
  expectFallbackToEven(ROWS_2_1, 'sizes');
  expectFallbackToEven(ROWS_2_1, { groups: [0.2, 0.3, 0.5], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[0.5, 0.5]] });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[1], [1]] });
  expectFallbackToEven(ROWS_2_1, {
    groups,
    panes: [
      [0.5, 0.5],
      [0.5, 0.5],
    ],
  });
  expectFallbackToEven(ROWS_2_1, { groups: 'groups', panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [null, [1]] });
});

test('saved values that are negative, zero, non-finite, text or not unit sums fall back to even sizes', () => {
  const { groups, panes } = UNEVEN_SIZES;
  expectFallbackToEven(ROWS_2_1, { groups: [1.1, -0.1], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[1.1, -0.1], [1]] });
  expectFallbackToEven(ROWS_2_1, { groups: [0, 1], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[0, 1], [1]] });
  expectFallbackToEven(ROWS_2_1, { groups: [Number.NaN, 1], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[0.5, Number.NaN], [1]] });
  expectFallbackToEven(ROWS_2_1, { groups: [Number.POSITIVE_INFINITY, 0], panes });
  expectFallbackToEven(ROWS_2_1, { groups: ['0.4', '0.6'], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [['0.25', '0.75'], [1]] });
  expectFallbackToEven(ROWS_2_1, { groups: [0.4, 0.5], panes });
  expectFallbackToEven(ROWS_2_1, { groups, panes: [[0.4, 0.5], [1]] });
});
