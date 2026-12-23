import type { ChartDrawingSelection } from '../drawings/drawingRecord';
import type { ResolvedChartTool } from './resolvedTool';
import type { ChartToolDefinition } from './toolContract';

/** A registered tool: what the app says about it and the instance the engine built. */
export interface ToolEntry {
  readonly definition: ChartToolDefinition;
  readonly tool: ResolvedChartTool;
}

/**
 * Whether a press may edit the drawing it left selected: one that was selected before it, or one it just
 * selected whose tool drags on the selecting press.
 */
export function pressMayEdit(
  entries: readonly ToolEntry[],
  selectedBefore: ChartDrawingSelection | null,
  selected: ChartDrawingSelection | null,
): boolean {
  if (selected === selectedBefore) {
    return true;
  }
  const entry = entries.find(({ definition }) => definition.id === selected?.toolId);
  return entry?.definition.dragsOnSelectingPress === true;
}
