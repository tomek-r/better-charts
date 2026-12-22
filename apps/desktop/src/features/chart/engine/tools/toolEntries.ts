import type { ResolvedChartTool } from './resolvedTool';
import type { ChartToolDefinition } from './toolContract';

/** A registered tool: what the app says about it and the instance the engine built. */
export interface ToolEntry {
  readonly definition: ChartToolDefinition;
  readonly tool: ResolvedChartTool;
}
