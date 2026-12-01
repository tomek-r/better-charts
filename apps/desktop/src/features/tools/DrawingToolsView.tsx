import { DrawingToolRail } from './rail/DrawingToolRail';
import { useChartDrawing } from './DrawingContextProvider';
import { useActivateChartTool } from './rail/useActivateChartTool';
import { useDrawingToolShortcuts } from './rail/useDrawingToolShortcuts';

/**
 * The drawing tools as a whole: the rail of every registered tool, and the Alt bindings the plugins
 * declare, both activating a tool the one way the chart and the app agree on.
 */
export function DrawingToolsView() {
  const { activeChartToolId } = useChartDrawing();
  const activateTool = useActivateChartTool();
  useDrawingToolShortcuts();

  return <DrawingToolRail activeChartToolId={activeChartToolId} onPick={activateTool} />;
}
