import type { ChartDrawTarget, ChartTool } from '../../src/features/chart/engine/tools/toolContract';
import { fakePane, newPaneCalls, type PaneCalls } from './fakePane';

/** The channel specs' steps on a tool built on the preview host, which maps a pointer to a time and a price. */

/** Places one channel with its three presses, each a press and a release where a user would click. */
export function placeChannelWith(tool: ChartTool, presses: ReadonlyArray<readonly [number, number]>): void {
  for (const [x, y] of presses) {
    tool.pointerDown?.(x, y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
}

/** The id the tool holds the one channel it placed under. */
export function soleDrawingId(tool: ChartTool): string {
  const [drawingId] = tool.drawings?.drawingIds() ?? [];
  if (drawingId === undefined) {
    throw new Error('The three presses placed no channel.');
  }
  return drawingId;
}

/** One drawing's pane painting, as the fake pane recorded it. */
export function paintedDrawing(tool: ChartTool, drawingId: string = soleDrawingId(tool)): PaneCalls {
  const calls = newPaneCalls();
  const target = {
    context: fakePane(calls),
    layer: { surface: 'pane', depth: 'belowTradingOverlays' },
    isDark: false,
    pixelRatio: 1,
  } as unknown as ChartDrawTarget;

  tool.drawDrawing?.(target, drawingId);
  return calls;
}
