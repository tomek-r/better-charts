import { expect } from '@playwright/test';
import type { SettingValue } from '../../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey, type SettingStyleLevel } from '../../src/features/chart/engine/settings/settingStyles';
import type { ChartTool } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';
import { createPreviewToolHost } from './fakeToolHost';

/** A pane point in CSS px, as the preview host takes a press. */
export type PressPoint = readonly [number, number];

/** The settings one test stores over the plugin's defaults. */
export type StoredSettings = Readonly<Record<string, SettingValue>>;

/** One drawing the tool placed, with the id the tool holds it under. */
export interface PlacedDrawing {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** The stored visibility switches that hide every level row except the named ratios. */
export function shownRatios(rows: readonly SettingStyleLevel[], ratios: readonly number[]): StoredSettings {
  const switches: Record<string, SettingValue> = {};
  for (const row of rows) {
    switches[settingStyleKey(row.id, 'visible')] = ratios.includes(row.defaults.value);
  }
  return switches;
}

/** Presses one anchor of a drawing the tool has active, at one pane point. */
export function pressAnchor(tool: ChartTool, [x, y]: PressPoint): void {
  expect(tool.pointerDown?.(x, y, 'startNewDrawing')).toBe(true);
  tool.pointerUp?.('released');
}

/** Places one drawing by its presses and stores the settings a test overrides over the plugin's defaults. */
export function placeDrawing(
  plugin: ChartToolPlugin,
  presses: readonly PressPoint[],
  stored: StoredSettings = {},
): PlacedDrawing {
  const tool = new plugin.toolClass(createPreviewToolHost());
  for (const press of presses) {
    pressAnchor(tool, press);
  }
  const drawingIds = tool.drawings?.drawingIds() ?? [];
  expect(drawingIds).toHaveLength(1);
  const [drawingId] = drawingIds;
  tool.drawings?.setSettings(drawingId, resolveSettingValues(plugin, stored));
  return { tool, drawingId };
}

/** Whether the placed drawing takes a press at one pane point, through its drawing's hit test. */
export function hitsAt(placed: PlacedDrawing, point: PressPoint): boolean {
  return placed.tool.drawings?.hits(placed.drawingId, point[0], point[1]) ?? false;
}

/** Drags one anchor of the placed drawing from its handle to a new pane point, as a pointer would. */
export function dragAnchorTo(placed: PlacedDrawing, anchor: PressPoint, target: PressPoint): void {
  placed.tool.drawings?.select(placed.drawingId);
  const grabbed = placed.tool.pointerDown?.(anchor[0], anchor[1], 'editExistingDrawing');
  expect(grabbed).toBe(true);
  placed.tool.pointerMove?.(target[0], target[1]);
  placed.tool.pointerUp?.('released');
}
