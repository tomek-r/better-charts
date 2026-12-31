import type { ChartGroup } from '../../chart-groups/chartGroups';
import { layoutPaneRects, readLayoutSizes, type ChartPaneRect } from '../../chart/layout/chartLayoutSizes';
import { FavoriteDrawingToolsBar } from '../../tools/favorites/FavoriteDrawingToolsBar';
import { useChartTabs } from '../chartTabs';
import type { OpenChart } from '../openChart';
import { useChartGroup, useHiddenTabs, useOpenCharts } from '../OpenChartsProvider';
import { useCrosshairSync } from '../useCrosshairSync';
import { useTimeSync } from '../useTimeSync';
import { ActiveChartWindowKeys } from './ActiveChartWindowKeys';
import { ChartPane } from './ChartPane';
import { LayoutDividers } from './LayoutDividers';

/** The whole grid as one pane: what a window without a saved layout to divide it shows. */
const WHOLE_PANE: ChartPaneRect = { left: 0, top: 0, width: 1, height: 1 };

const FALLBACK_LAYER_KEY = '__single__';

interface LiveTabLayer {
  readonly groupId: string;
  readonly group: ChartGroup | undefined;
  readonly charts: readonly OpenChart[];
  readonly hidden: boolean;
}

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

/** Builds visible and cached hidden tab layers in stable saved-tab order so DOM nodes never reparent. */
function liveTabLayers(
  tabs: readonly ChartGroup[],
  activeGroup: ChartGroup | undefined,
  visibleCharts: readonly OpenChart[],
  hiddenTabs: readonly { readonly groupId: string; readonly charts: readonly OpenChart[] }[],
): readonly LiveTabLayer[] {
  if (activeGroup === undefined) {
    return [{ groupId: FALLBACK_LAYER_KEY, group: undefined, charts: visibleCharts, hidden: false }];
  }
  const byGroupId = new Map<string, LiveTabLayer>([
    [activeGroup.groupId, { groupId: activeGroup.groupId, group: activeGroup, charts: visibleCharts, hidden: false }],
  ]);
  for (const cached of hiddenTabs) {
    const group = tabs.find((tab) => tab.groupId === cached.groupId);
    byGroupId.set(cached.groupId, { groupId: cached.groupId, group, charts: cached.charts, hidden: true });
  }
  const ordered: LiveTabLayer[] = [];
  for (const tab of tabs) {
    const layer = byGroupId.get(tab.groupId);
    if (layer !== undefined) {
      ordered.push(layer);
      byGroupId.delete(tab.groupId);
    }
  }
  for (const layer of byGroupId.values()) {
    ordered.push(layer);
  }
  return ordered;
}

/**
 * The window's open charts side by side in the saved layout, keeping visited tabs mounted behind the active
 * tab within the bridge's live-chart cap so returning to them is instant without reloading. The favorites bar
 * hangs over the whole grid, so it can be dragged across every open chart.
 */
export function ChartGrid() {
  const visibleCharts = useOpenCharts();
  const activeGroup = useChartGroup();
  const hiddenTabs = useHiddenTabs();
  const tabs = useChartTabs();
  useCrosshairSync();
  useTimeSync();
  const layers = liveTabLayers(tabs, activeGroup, visibleCharts, hiddenTabs);
  return (
    <div className="chart-grid">
      <ActiveChartWindowKeys />
      {layers.map((layer) => {
        const rects = paneRects(layer.group);
        const classes = ['chart-grid-layer'];
        if (layer.charts.length > 1) {
          classes.push('chart-grid-several');
        }
        if (layer.hidden) {
          classes.push('chart-grid-layer-hidden');
        }
        return (
          <div
            key={layer.groupId}
            className={classes.join(' ')}
            aria-hidden={layer.hidden ? true : undefined}
            inert={layer.hidden}
          >
            {layer.charts.map((chart, index) => (
              <ChartPane
                key={chart.key}
                chart={chart}
                rect={rects[index] ?? WHOLE_PANE}
                paneCharts={layer.charts}
                hidden={layer.hidden}
              />
            ))}
            {!layer.hidden && <GridDividers group={layer.group} chartCount={layer.charts.length} />}
          </div>
        );
      })}
      <FavoriteDrawingToolsBar />
    </div>
  );
}
