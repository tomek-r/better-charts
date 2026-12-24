import { DEFAULT_CHART_TOOL_ID, type ChartToolId } from '../tools/registry';
import type { OpenChart } from './openChart';

/** The tool the chart currently has picked, as the rail shows it. */
function pickedToolOf(chart: OpenChart): ChartToolId {
  return chart.workspace.fieldStore.getState().activeChartToolId;
}

/** Gives one chart a tool: the state its rail reads and, once it exists, its renderer's own tool input. */
function pickTool(chart: OpenChart, tool: ChartToolId): void {
  chart.workspace.selectChartTool(tool);
  chart.workspace.chart.current?.toolInput.selectTool(tool);
}

/**
 * Hands the chart becoming active the tool the chart it leaves had picked. The chart left behind
 * returns to the pointer, which drops a half-drawn drawing, and drops its selected drawing and its
 * selected indicator. A chart with no renderer yet is skipped, its tool state still set.
 */
export function handOverChart(from: OpenChart, to: OpenChart): void {
  if (from === to) {
    return;
  }
  const tool = pickedToolOf(from);
  pickTool(to, tool);
  pickTool(from, DEFAULT_CHART_TOOL_ID);
  from.workspace.chart.current?.drawings.clearSelection();
  from.workspace.chart.current?.indicatorSelection?.clear();
}
