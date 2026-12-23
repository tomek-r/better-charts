import { expect } from '@playwright/test';
import type { SettingInputDefinition } from '../../src/features/chart/engine/settings/settingInputs';
import type { ChartTool } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';

/**
 * What the node specs that drive a tool class share: one click on the pane, the one drawing a tool holds as
 * the collection exports it, and the rows a plugin declares. No browser: a press goes straight to the tool
 * class on a host that maps a pointer to a time and a price.
 */

/** A pane point in CSS px on the preview host. */
export type PaneSpot = readonly [number, number];

/** The drawings surface a tool holds the drawings it placed on. */
export type DrawingsSurface = NonNullable<ChartTool['drawings']>;

/** One drawing as the drawings surface exports it. */
export type ExportedRecord = ReturnType<DrawingsSurface['exportRecords']>[number];

/** One click on the pane: the pointer down and back up on the same spot. */
export function clickPane(tool: ChartTool, spot: PaneSpot): void {
  const [x, y] = spot;
  tool.pointerDown?.(x, y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The drawings a tool holds what it placed on. */
export function drawingsOf(tool: ChartTool): DrawingsSurface {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('the tool holds no drawings');
  }
  return drawings;
}

/** The id the one drawing a tool holds is kept under. */
export function soleDrawingId(tool: ChartTool): string {
  const drawingIds = drawingsOf(tool).drawingIds();
  expect(drawingIds).toHaveLength(1);
  return drawingIds[0];
}

/** The one drawing a tool holds, as the collection exports it now. */
export function exportedRecordOf(tool: ChartTool): ExportedRecord {
  const records = drawingsOf(tool).exportRecords();
  expect(records).toHaveLength(1);
  return records[0];
}

/** The ids a plugin's Inputs declare, in the order its dialog lists them. */
export function inputIdsOf(plugin: ChartToolPlugin): readonly string[] {
  return (plugin.inputs ?? []).map((input) => input.id);
}

/** The row a plugin's Inputs declare under one id, or undefined while it declares none. */
export function inputRowOf(plugin: ChartToolPlugin, inputId: string): SettingInputDefinition | undefined {
  return (plugin.inputs ?? []).find((input) => input.id === inputId);
}
