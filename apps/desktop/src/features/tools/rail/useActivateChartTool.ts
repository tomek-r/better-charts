import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { useChartDrawing } from '../DrawingContextProvider';
import type { ChartToolId } from '../registry';

/**
 * The app's way to make a tool the active one: the drawing state the rail reads and the chart's own
 * controller, in the one order both need. The rail, the favorites bar and the tool shortcuts all
 * activate through it, so a pick from any of them leaves the app in the same state.
 */
export function useActivateChartTool(): (tool: ChartToolId) => void {
  const { selectChartTool } = useChartDrawing();
  const { chart } = useChartResources();
  return (tool: ChartToolId) => {
    selectChartTool(tool);
    chart.current?.toolInput.selectTool(tool);
  };
}
