import { expect } from '@playwright/test';
import type { ChartTool } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';
import { polylinePlugin } from '../../src/features/tools/shapes/polylinePlugin';
import { createPreviewToolHost } from './fakeToolHost';

/**
 * The placement steps the multi-point specs share, on the host that maps a pane point to a time and a price: the
 * presses a tool takes, the drawings it has committed and the points those drawings export.
 */

/** A pane point in CSS px on the preview host. */
export type PaneSpot = readonly [number, number];

/** The drawings surface a tool holds the drawings it placed on. */
export type DrawingsSurface = NonNullable<ChartTool['drawings']>;

/** One point as the drawings export it: the time and the price the host resolved for it. */
export type ExportedPoint = ReturnType<DrawingsSurface['exportRecords']>[number]['points'][number];

/** One tool of a plugin, built on the host that maps a pane point to a time and a price. */
export function toolOf(plugin: ChartToolPlugin): ChartTool {
  return new plugin.toolClass(createPreviewToolHost());
}

/** The drawings surface a tool holds the drawings it placed on, which every shape tool provides. */
export function drawingsOn(tool: ChartTool): DrawingsSurface {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('the tool holds no drawings');
  }
  return drawings;
}

/** One press of the pane as the tool receives it: the pointer down and back up on the same spot. */
export function pressAt(tool: ChartTool, [x, y]: PaneSpot): void {
  tool.pointerDown?.(x, y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The points the drawings export for the one drawing a tool holds, in the order its presses placed them. */
export function recordPoints(tool: ChartTool): readonly ExportedPoint[] {
  const records = drawingsOn(tool).exportRecords();
  expect(records).toHaveLength(1);
  return records[0].points;
}

/**
 * The points a polyline of two points goes on to hold once it has taken the two presses of `lineSpots`, a press
 * at `nearFirstSpot` within the ending distance of that line's first point, and a press at `endingSpot` within
 * the ending distance of the point it just placed. Two points name no outline to close, so the press at
 * `nearFirstSpot` commits nothing, and the press at `endingSpot` ends the drawing where it stands.
 */
export function polylinePointsAfterNearFirstPress(
  lineSpots: readonly [PaneSpot, PaneSpot],
  nearFirstSpot: PaneSpot,
  endingSpot: PaneSpot,
): readonly ExportedPoint[] {
  const tool = toolOf(polylinePlugin);
  for (const spot of lineSpots) {
    pressAt(tool, spot);
  }
  pressAt(tool, nearFirstSpot);
  expect(drawingsOn(tool).drawingIds()).toEqual([]);
  pressAt(tool, endingSpot);
  return recordPoints(tool);
}
