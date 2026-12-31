import { expect } from '@playwright/test';
import type { SettingInputDefinition, SettingValues } from '../../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolHost } from '../../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../../src/features/tools/chartToolPlugin';
import type { GeometricAnchor } from '../../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../../src/features/tools/geometry/lineGeometry';
import { extendedLinePlugin } from '../../src/features/tools/lines/extendedLinePlugin';
import { infoLinePlugin } from '../../src/features/tools/lines/infoLinePlugin';
import type { TwoPointLineGeometry } from '../../src/features/tools/lines/lineDecorations';
import { readLine } from '../../src/features/tools/lines/lineSettings';
import { rayPlugin } from '../../src/features/tools/lines/rayPlugin';
import { trendlinePlugin } from '../../src/features/tools/lines/trendlinePlugin';

/**
 * What the two-point line specs share: the tools they name, the two anchors every case paints between, the
 * geometry such a case paints with and the readers that find a tool's declared input or stub the host a
 * drawing asks for. Pure Node, no browser.
 */

/** The trend line, the ray and the extended line: the three lines that offer TradingView's Stats options. */
export const STATS_TOOLS: readonly ChartToolPlugin<string>[] = [trendlinePlugin, rayPlugin, extendedLinePlugin];

/**
 * The four tools that draw a line between two anchors: the stats tools and the info line. The trend angle
 * draws one too, but offers a subset of their options, so the specs that check those name it themselves.
 */
export const TWO_POINT_TOOLS: readonly ChartToolPlugin<string>[] = [...STATS_TOOLS, infoLinePlugin];

/** The two pane points every case paints between: the higher anchor on the left, the lower one on the right. */
export const FIRST_POINT: PanePoint = { x: 100, y: 120 };
export const SECOND_POINT: PanePoint = { x: 300, y: 200 };

/** A time-and-price anchor at one price and one instant. */
export function anchorAt(timeMs: number, price: number): GeometricAnchor {
  return { timeMs, price };
}

/** The pane geometry of a line between two anchors, in the style the settings name, reaching past neither. */
export function twoPointLineGeometryOf(
  points: readonly [PanePoint, PanePoint],
  settings: SettingValues,
): TwoPointLineGeometry {
  const [first, second] = points;
  return { p1: first, p2: second, style: readLine(settings), extendLeft: false, extendRight: false };
}

/** A tool's resolved defaults, with the values a case gives on top of them. */
export function settingsOf(plugin: ChartToolPlugin<string>, overrides: SettingValues = {}): SettingValues {
  return { ...resolveSettingValues(plugin, undefined), ...overrides };
}

/** The trend line's resolved defaults, which every case starts from, with the values it gives on top. */
export function trendLineSettingsOf(overrides: SettingValues): SettingValues {
  return settingsOf(trendlinePlugin, overrides);
}

/** The two values a trend line stored before any of its newer options existed. */
const SAVED_TREND_LINE_SETTINGS: SettingValues = { extendLeft: true, text: 'Breakout' };

/**
 * A trend line drawing saved before the newer options existed, resolved against its plugin: the two values
 * it was saved with are kept, and every option it never stored resolves to its default.
 */
export function resolvedSavedTrendLineSettings(): SettingValues {
  const values = resolveSettingValues(trendlinePlugin, SAVED_TREND_LINE_SETTINGS);
  expect(values.extendLeft).toBe(true);
  expect(values.text).toBe('Breakout');
  return values;
}

/** A host with only what building a tool touches: the repaint its drawings ask for. */
export function stubHost(): ChartToolHost {
  return { requestRepaint: () => undefined } as unknown as ChartToolHost;
}

/** The input one tool declares under an id, or undefined while it declares none. */
export function inputOf(plugin: ChartToolPlugin<string>, id: string): SettingInputDefinition | undefined {
  return (plugin.inputs ?? []).find((input) => input.id === id);
}
