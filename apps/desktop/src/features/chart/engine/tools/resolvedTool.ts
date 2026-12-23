import type { ChartTool } from './toolContract';

/**
 * A tool with every optional member defaulted: `resolveTool` is the single place a missing member
 * means a no-op. `drawings` stays undefined when a tool places no drawings, which is how the set
 * knows to skip it.
 */
export type ResolvedChartTool = Required<Omit<ChartTool, 'drawings'>> & Pick<ChartTool, 'drawings'>;

export function resolveTool(tool: ChartTool): ResolvedChartTool {
  return {
    hasGesture: () => tool.hasGesture?.() ?? false,
    holdsResult: () => tool.holdsResult?.() ?? false,
    activate: () => tool.activate?.(),
    deactivate: () => tool.deactivate?.(),
    pressStarting: () => tool.pressStarting?.(),
    pointerDown: (x, y, purpose) => tool.pointerDown?.(x, y, purpose) ?? false,
    pointerMove: (x, y) => tool.pointerMove?.(x, y) ?? false,
    pointerUp: (outcome) => tool.pointerUp?.(outcome) ?? false,
    pointerHover: (x, y) => tool.pointerHover?.(x, y),
    pointerLeave: () => tool.pointerLeave?.(),
    cancelGesture: () => tool.cancelGesture?.(),
    drawings: tool.drawings,
    draw: (target) => tool.draw?.(target),
    drawDrawing: (target, drawingId) => tool.drawDrawing?.(target, drawingId),
    editNextText: (drawingId, textKey, step) => tool.editNextText?.(drawingId, textKey, step),
    barsChanged: () => tool.barsChanged?.(),
    reset: (reason) => tool.reset?.(reason),
    dispose: () => tool.dispose?.(),
    testApi: () => tool.testApi?.(),
  };
}
