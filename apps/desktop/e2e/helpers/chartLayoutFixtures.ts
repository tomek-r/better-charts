import { findChartLayout, type ChartLayout } from '../../src/features/chart/layout/chartLayouts';

/** The chart layout with the given id, throwing when this build does not know it. */
export function layoutOf(id: string): ChartLayout {
  const layout = findChartLayout(id);
  if (layout === undefined) {
    throw new Error(`unknown layout: ${id}`);
  }
  return layout;
}

/** Two panes above one wide pane, so a group of it can carry uneven sizes. */
export const ROWS_2_1 = layoutOf('rows-2-1');
