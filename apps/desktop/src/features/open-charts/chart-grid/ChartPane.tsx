import type { CSSProperties, ReactNode, SyntheticEvent } from 'react';
import type { ChartPaneRect } from '../../chart/layout/chartLayoutSizes';
import { useSavedBarsShown } from '../../bridge/bridgeSelectors';
import { ChartCanvas } from '../../chart/ChartCanvas';
import { useChartDrawn } from '../../chart/useChartDrawn';
import type { OpenChart } from '../openChart';
import {
  OpenChartScope,
  useActivateChart,
  useActiveChartKey,
  useCloseChart,
  useOpenCharts,
} from '../OpenChartsProvider';
import { ActivePaneDrawingTools, ChartPaneSurfaces } from './ChartPaneSurfaces';

/** The space between two panes, each of them keeping half of it on its own side of the edge they share. */
const PANE_GAP_PX = 4;

/** Fractions this close to the grid's own edge are that edge, which keeps none of the gap. */
const GRID_EDGE_EPSILON = 1e-6;

/**
 * The box of one pane: its shares of the grid's width and height, pulled in by half the gap on every edge it
 * shares with another pane — a pane lying on the grid's own edge keeps no gap there.
 */
function paneBoxStyle(rect: ChartPaneRect): CSSProperties {
  const halfGap = PANE_GAP_PX / 2;
  const gapLeft = rect.left <= GRID_EDGE_EPSILON ? 0 : halfGap;
  const gapRight = rect.left + rect.width >= 1 - GRID_EDGE_EPSILON ? 0 : halfGap;
  const gapTop = rect.top <= GRID_EDGE_EPSILON ? 0 : halfGap;
  const gapBottom = rect.top + rect.height >= 1 - GRID_EDGE_EPSILON ? 0 : halfGap;
  return {
    left: `calc(${rect.left * 100}% + ${gapLeft}px)`,
    top: `calc(${rect.top * 100}% + ${gapTop}px)`,
    width: `calc(${rect.width * 100}% - ${gapLeft + gapRight}px)`,
    height: `calc(${rect.height * 100}% - ${gapTop + gapBottom}px)`,
  };
}

/** The name a pane is read with: its place among the charts the window shows side by side. */
function paneLabelOf(charts: readonly OpenChart[], chart: OpenChart): string {
  const position = charts.findIndex((entry) => entry.key === chart.key) + 1;
  return `Chart ${position} of ${charts.length}`;
}

/**
 * One chart's box in the grid, read inside that chart's own scope: the window's active pane is marked, a pane
 * without candles says so, and a pointer press or a focus inside it makes its chart the active one.
 */
function PaneBox({
  chart,
  rect,
  paneCharts,
  hidden = false,
  children,
}: {
  chart: OpenChart;
  rect: ChartPaneRect;
  paneCharts: readonly OpenChart[];
  hidden?: boolean;
  children: ReactNode;
}) {
  const activeKey = useActiveChartKey();
  const activateChart = useActivateChart();
  const closeChart = useCloseChart();
  const drawn = useChartDrawn();
  const savedBarsShown = useSavedBarsShown();
  const several = paneCharts.length > 1;
  const classes = [hidden ? 'chart-pane-hidden' : 'chart-pane'];
  if (!drawn && !savedBarsShown) {
    classes.push('chart-pane-waiting');
  } else if (!drawn && savedBarsShown) {
    classes.push('chart-pane-saved-bars');
  }
  if (!hidden && several && chart.key === activeKey) {
    classes.push('chart-pane-active');
  }
  const activate = (event: SyntheticEvent): void => {
    if (event.target instanceof Element && event.target.closest('.chart-pane-close') !== null) {
      return;
    }
    activateChart(chart.key);
  };
  const paneLabel = paneLabelOf(paneCharts, chart);

  return (
    <div
      className={classes.join(' ')}
      style={paneBoxStyle(rect)}
      role={!hidden && several ? 'group' : undefined}
      aria-label={!hidden && several ? paneLabel : undefined}
      onPointerDownCapture={hidden ? undefined : activate}
      onFocusCapture={hidden ? undefined : activate}
    >
      {children}
      {!hidden && several ? (
        <button
          type="button"
          className="chart-pane-close"
          aria-label={`Close ${paneLabel}`}
          title="Close chart"
          onClick={() => closeChart(chart.key)}
        >
          <svg
            className="chart-pane-close-icon"
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M2 2l6 6M8 2l-6 6" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

/**
 * One open chart's pane: its chart's own scope, its box in the saved layout, and the canvas with the surfaces
 * that belong to that chart alone.
 */
export function ChartPane({
  chart,
  rect,
  paneCharts,
  hidden = false,
}: {
  chart: OpenChart;
  rect: ChartPaneRect;
  paneCharts?: readonly OpenChart[];
  hidden?: boolean;
}) {
  const openCharts = useOpenCharts();
  const charts = paneCharts ?? openCharts;
  const activeKey = useActiveChartKey();
  const closeChart = useCloseChart();
  const onCloseChart = !hidden && charts.length > 1 ? () => closeChart(chart.key) : undefined;
  // A grid of panes says the bridge's reconnect once, in the pane the grid follows; a lone chart keeps its words.
  const reconnectCopy = hidden || (charts.length > 1 && chart.key !== activeKey) ? null : undefined;
  return (
    <OpenChartScope chart={chart}>
      <PaneBox chart={chart} rect={rect} paneCharts={charts} hidden={hidden}>
        <ChartCanvas reconnectCopy={reconnectCopy} hidden={hidden} onCloseChart={onCloseChart}>
          <ChartPaneSurfaces />
          {!hidden && <ActivePaneDrawingTools chart={chart} />}
        </ChartCanvas>
      </PaneBox>
    </OpenChartScope>
  );
}
