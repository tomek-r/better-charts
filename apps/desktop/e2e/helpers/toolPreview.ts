import { expect } from '@playwright/test';
import type { SettingValue } from '../../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey, type SettingStyleLevel } from '../../src/features/chart/engine/settings/settingStyles';
import type { ChartTool } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';
import { clipRayToRect } from '../../src/features/tools/fibonacci/fibFanGeometry';
import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';
import { createPreviewToolHost } from './fakeToolHost';

/** A pane point in CSS px, as the preview host takes a press. */
export type PressPoint = readonly [number, number];

/** Anchor A of a drawing placed on the preview host: bar slot 1 at price 300, pane x 20 and y 100. */
export const ANCHOR_A_PRESS: PressPoint = [20, 100];

/** Anchor B of that drawing: bar slot 3 at price 200, pane x 60 and y 200. */
export const ANCHOR_B_PRESS: PressPoint = [60, 200];

/** The pane point a press of that host lands on, its coordinates in the shape the curve arithmetic reads. */
export function panePointOf([x, y]: PressPoint): PanePoint {
  return { x, y };
}

/** The pane distance between two points, which every arc radius a level draws is a multiple of. */
export function paneDistance(from: PanePoint, to: PanePoint): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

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

/** The pane a drawing's rays are clipped to, in CSS px. */
export interface PaneRect {
  readonly width: number;
  readonly height: number;
}

/** One ray a drawing draws: the point it leaves A from, the point it passes and the stroke it takes. */
export interface DrawnPaneRay {
  readonly origin: PanePoint;
  readonly through: PanePoint;
  readonly color: string;
  readonly stroke: { readonly width: number; readonly style: string };
}

/** One ray a test expects a drawing to draw: the colour it takes and the point it leaves the pane by. */
export interface ExpectedPaneRay {
  readonly color: string;
  readonly end: PanePoint;
}

/** The stroke every drawing paints its rays in: two pixels wide and solid. */
const RAY_STROKE = { width: 2, style: 'solid' };

/**
 * Asserts a drawing draws one ray per expected ray, each out of A in its own colour and stroke, clipped
 * to the pane out to the point the ray's expectation gives.
 */
export function expectDrawnRays(
  rays: readonly DrawnPaneRay[],
  expectedRays: readonly ExpectedPaneRay[],
  origin: PanePoint,
  pane: PaneRect,
): void {
  expect(rays).toHaveLength(expectedRays.length);
  expectedRays.forEach((expected, index) => {
    const ray = rays[index];
    expect(ray.origin).toEqual(origin);
    expect(ray.color).toBe(expected.color);
    expect(ray.stroke).toEqual(RAY_STROKE);
    const segment = clipRayToRect(ray.origin, ray.through, pane);
    expect(segment?.x1).toBeCloseTo(origin.x);
    expect(segment?.y1).toBeCloseTo(origin.y);
    expect(segment?.x2).toBeCloseTo(expected.end.x, 3);
    expect(segment?.y2).toBeCloseTo(expected.end.y, 3);
  });
}
