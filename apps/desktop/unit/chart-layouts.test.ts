import { expect, test } from 'vitest';
import {
  DEFAULT_CHART_LAYOUT,
  findChartLayout,
  layoutAfterRemovingPane,
  type ChartDirection,
  type ChartLayout,
} from '../src/features/chart/layout/chartLayouts';

/** The catalogued layout with `id`, which every case expects the catalog to hold. */
function layoutOf(id: string): ChartLayout {
  const layout = findChartLayout(id);
  if (layout === undefined) {
    throw new Error(`Unknown chart layout id: ${id}`);
  }
  return layout;
}

/** A layout the catalog does not hold, built from its direction and group sizes the way the catalog builds one. */
function layoutFromGroups(id: string, direction: ChartDirection, groups: readonly number[]): ChartLayout {
  return {
    id,
    direction,
    groups,
    paneCount: groups.reduce((total, count) => total + count, 0),
    iconNumber: undefined,
  };
}

/** One removal the chooser is asked for, and the layout it must pick for it. */
interface LayoutCase {
  readonly from: ChartLayout;
  readonly paneIndex: number;
  readonly expected: ChartLayout;
}

const LAYOUT_CASES: readonly LayoutCase[] = [
  // A layout of one or two panes has nothing left to lay out once a pane is removed.
  { from: DEFAULT_CHART_LAYOUT, paneIndex: 0, expected: DEFAULT_CHART_LAYOUT },
  { from: layoutOf('columns-1-1'), paneIndex: 1, expected: DEFAULT_CHART_LAYOUT },
  { from: layoutOf('rows-1-1'), paneIndex: 0, expected: DEFAULT_CHART_LAYOUT },
  // The exact reduced group shape is catalogued, for a pane in the first group and in a later one.
  { from: layoutOf('rows-2-2'), paneIndex: 0, expected: layoutOf('rows-1-2') },
  { from: layoutOf('rows-2-2'), paneIndex: 2, expected: layoutOf('rows-2-1') },
  { from: layoutOf('rows-2-1-1'), paneIndex: 0, expected: layoutOf('rows-1-1-1') },
  { from: layoutOf('rows-2-1-1'), paneIndex: 2, expected: layoutOf('rows-2-1') },
  { from: layoutOf('columns-1-3'), paneIndex: 1, expected: layoutOf('columns-1-2') },
  // A pane index outside the layout counts as the nearest pane it does hold.
  { from: layoutOf('rows-2-2'), paneIndex: -1, expected: layoutOf('rows-1-2') },
  { from: layoutOf('rows-2-2'), paneIndex: 99, expected: layoutOf('rows-2-1') },
  // A lone multi-pane group left behind becomes a strip of single panes in the opposite direction.
  { from: layoutOf('rows-1-2'), paneIndex: 0, expected: layoutOf('columns-1-1') },
  { from: layoutOf('columns-1-3'), paneIndex: 0, expected: layoutOf('rows-1-1-1') },
  { from: layoutOf('rows-1-4'), paneIndex: 0, expected: layoutOf('columns-1-1-1-1') },
  { from: layoutOf('columns-1-4'), paneIndex: 0, expected: layoutOf('rows-1-1-1-1') },
  // Five panes have no strip to collapse into, so the chooser falls back to a catalogued five-pane layout.
  { from: layoutFromGroups('columns-1-5', 'columns', [1, 5]), paneIndex: 0, expected: layoutOf('columns-1-4') },
  // With no exact match, the fallback takes a same-direction layout whose group count matches the reduced one.
  { from: layoutFromGroups('rows-1-2-2', 'rows', [1, 2, 2]), paneIndex: 1, expected: layoutOf('rows-2-1-1') },
  { from: layoutFromGroups('columns-2-3', 'columns', [2, 3]), paneIndex: 2, expected: layoutOf('columns-1-3') },
  // When no same-direction layout has that group count either, any same-direction one of the pane count will do.
  { from: layoutOf('rows-2-2-2'), paneIndex: 0, expected: layoutOf('rows-1-4') },
  // No layout runs in that direction, so the first layout of the target pane count is picked.
  { from: layoutOf('rows-4-4'), paneIndex: 0, expected: layoutOf('columns-1-1-1-1-1-1-1') },
  // No catalogued layout has the target pane count, so the default layout is the last resort.
  { from: layoutFromGroups('rows-5-5', 'rows', [5, 5]), paneIndex: 0, expected: DEFAULT_CHART_LAYOUT },
];

for (const { from, paneIndex, expected } of LAYOUT_CASES) {
  test(`removing pane ${paneIndex} from ${from.id} leaves ${expected.id}`, () => {
    expect(layoutAfterRemovingPane(from, paneIndex)).toBe(expected);
  });
}
