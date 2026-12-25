import type { ChartGroup } from '../../chart-groups/chartGroups';
import { layoutPaneRects, readLayoutSizes, type ChartPaneRect } from '../../chart/layout/chartLayoutSizes';
import { useChartGroup, useOpenCharts } from '../OpenChartsProvider';
import { useCrosshairSync } from '../useCrosshairSync';
import { useTimeSync } from '../useTimeSync';
import { ActiveChartWindowKeys } from './ActiveChartWindowKeys';
import { ChartPane } from './ChartPane';
import { LayoutDividers } from './LayoutDividers';

/** The whole grid as one pane: what a window without a saved layout to divide it shows. */
const WHOLE_PANE: ChartPaneRect = { left: 0, top: 0, width: 1, height: 1 };

/** Where each pane of the saved layout stands, or nowhere while the window has no saved group to open. */
function paneRects(group: ChartGroup | undefined): readonly ChartPaneRect[] {
  if (group === undefined) {
    return [];
  }
  return layoutPaneRects(group.layout, readLayoutSizes(group.layout, group.sizes));
}

/**
 * The dividers over the panes the window divides: a lone chart has nothing to divide, and a window with no
 * saved group has no layout to divide it by. They are keyed by the layout, so a layout change remounts them.
 */
function GridDividers({ group, chartCount }: { group: ChartGroup | undefined; chartCount: number }) {
  if (chartCount < 2 || group === undefined) {
    return null;
  }
  const sizes = readLayoutSizes(group.layout, group.sizes);
  return <LayoutDividers key={group.layout.id} layout={group.layout} sizes={sizes} />;
}

/**
 * The window's open charts side by side in the saved layout: one live pane per chart, in the layout's order and
 * each in its own share of the room, with the window's key listeners raised once for the chart it follows and a
 * divider over every pair of panes the layout divides.
 */
export function ChartGrid() {
  const charts = useOpenCharts();
  const group = useChartGroup();
  const rects = paneRects(group);
  useCrosshairSync();
  useTimeSync();
  const className = charts.length > 1 ? 'chart-grid chart-grid-several' : 'chart-grid';
  return (
    <div className={className}>
      <ActiveChartWindowKeys />
      {charts.map((chart, index) => (
        <ChartPane key={chart.key} chart={chart} rect={rects[index] ?? WHOLE_PANE} />
      ))}
      <GridDividers group={group} chartCount={charts.length} />
    </div>
  );
}
