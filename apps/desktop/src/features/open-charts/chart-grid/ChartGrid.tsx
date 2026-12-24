import type { ChartGroup } from '../../chart-groups/chartGroups';
import { layoutPaneRects, readLayoutSizes, type ChartPaneRect } from '../../chart/layout/chartLayoutSizes';
import { useChartGroup, useOpenCharts } from '../OpenChartsProvider';
import { ActiveChartWindowKeys } from './ActiveChartWindowKeys';
import { ChartPane } from './ChartPane';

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
 * The window's open charts side by side in the saved layout: one live pane per chart, in the layout's order and
 * each in its own share of the room, with the window's key listeners raised once for the chart it follows.
 */
export function ChartGrid() {
  const charts = useOpenCharts();
  const group = useChartGroup();
  const rects = paneRects(group);
  const className = charts.length > 1 ? 'chart-grid chart-grid-several' : 'chart-grid';
  return (
    <div className={className}>
      <ActiveChartWindowKeys />
      {charts.map((chart, index) => (
        <ChartPane key={chart.key} chart={chart} rect={rects[index] ?? WHOLE_PANE} />
      ))}
    </div>
  );
}
