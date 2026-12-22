import { expect, test } from '@playwright/test';
import type { SettingValue } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { FIB_LEVEL_STYLES, FIB_TREND_LINE_STYLE } from '../src/features/tools/fibonacci/fibLevels';
import {
  extensionPrice,
  trendBasedFibExtensionPlugin,
} from '../src/features/tools/fibonacci/trendBasedFibExtensionPlugin';
import { EXTEND_LEFT_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { placeChannelWith } from './helpers/placedChannel';

/**
 * The Trend-based fib extension tool: the three presses that place it, the price every ratio sits at from
 * the three anchors, the two trend segments it strokes and the levels it draws between B and C. Pure Node,
 * no browser.
 */

/** The first press, in pane CSS px: anchor A, where the A-to-B trend starts. */
const TREND_START_PRESS: readonly [number, number] = [20, 150];

/** The second press: anchor B, where the trend turns and the distance the ratios measure ends. */
const TREND_TURN_PRESS: readonly [number, number] = [60, 250];

/** The third press: anchor C, where the levels start and the right end of the stretch they span. */
const LEVEL_ANCHOR_PRESS: readonly [number, number] = [80, 170];

/** The two presses that still leave the extension unplaced: A and B without C. */
const FIRST_TWO_PRESSES: readonly (readonly [number, number])[] = [TREND_START_PRESS, TREND_TURN_PRESS];

/** The three presses one extension is placed by, in order. */
const EXTENSION_PRESSES: readonly (readonly [number, number])[] = [...FIRST_TWO_PRESSES, LEVEL_ANCHOR_PRESS];

/** The ratio every probe uses: 0.786, shown by default and far from both trend segments' midpoints. */
const PROBED_RATIO = 0.786;

/** A pane x between B and C, inside the stretch the levels span. */
const BETWEEN_B_AND_C_X = 75;

/** A pane x left of both B and C, past the end of an unextended level line. */
const LEFT_OF_SPAN_X = 40;

/** The stored id of the Reverse switch, the Inputs tab switch the extension keeps to itself. */
const REVERSE_INPUT_ID = 'reverse';

/** The midpoint of the A-B segment, in pane CSS px, outside the stretch the levels span. */
const A_TO_B_MIDPOINT: readonly [number, number] = [
  (TREND_START_PRESS[0] + TREND_TURN_PRESS[0]) / 2,
  (TREND_START_PRESS[1] + TREND_TURN_PRESS[1]) / 2,
];

/** The midpoint of the B-C segment, in pane CSS px, inside the stretch the levels span. */
const B_TO_C_MIDPOINT: readonly [number, number] = [
  (TREND_TURN_PRESS[0] + LEVEL_ANCHOR_PRESS[0]) / 2,
  (TREND_TURN_PRESS[1] + LEVEL_ANCHOR_PRESS[1]) / 2,
];

/** The settings one test stores over the tool's defaults. */
type StoredSettings = Readonly<Record<string, SettingValue>>;

/** The stored settings that hide the trend line, so only the levels take a press. */
const TREND_LINE_HIDDEN: StoredSettings = { [settingStyleKey(FIB_TREND_LINE_STYLE.id, 'visible')]: false };

/** One extension the tool placed, with the id the tool holds it under. */
interface PlacedExtension {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** Places one extension by its three presses, drawing and hit-testing with the settings a test stores. */
function placeExtension(stored: StoredSettings = {}): PlacedExtension {
  const tool = new trendBasedFibExtensionPlugin.toolClass(createPreviewToolHost());
  placeChannelWith(tool, EXTENSION_PRESSES);
  const drawingId = tool.drawings?.drawingIds()[0];
  if (drawingId === undefined) {
    throw new Error('The three presses placed no extension.');
  }
  tool.drawings?.setSettings(drawingId, resolveSettingValues(trendBasedFibExtensionPlugin, stored));
  return { tool, drawingId };
}

/** Whether the placed extension takes a press at one pane point, through its drawing's hit test. */
function takesPressAt(placed: PlacedExtension, [x, y]: readonly [number, number]): boolean {
  return placed.tool.drawings?.hits(placed.drawingId, x, y) ?? false;
}

/** The stored switches that leave one ratio the only level the Style tab shows. */
function onlyRatioVisible(ratio: number): StoredSettings {
  const switches = FIB_LEVEL_STYLES.map(
    (style) => [settingStyleKey(style.id, 'visible'), style.defaults.value === ratio] as const,
  );
  return Object.fromEntries(switches);
}

/** The stored settings that leave one ratio the only level shown, with no trend line in reach. */
function soleLevelOnly(ratio: number): StoredSettings {
  return { ...TREND_LINE_HIDDEN, ...onlyRatioVisible(ratio) };
}

/**
 * The pane row the level at one ratio sits at. The pane's price scale is linear, so a level's row sits as
 * many A-to-B rows past C as its price sits an A-to-B price from the third price.
 */
function levelRowOf(ratio: number): number {
  return LEVEL_ANCHOR_PRESS[1] + ratio * (TREND_TURN_PRESS[1] - TREND_START_PRESS[1]);
}

/** The pane row Reverse moves that level to: the same distance measured from C the other way. */
function reversedLevelRowOf(ratio: number): number {
  return LEVEL_ANCHOR_PRESS[1] - ratio * (TREND_TURN_PRESS[1] - TREND_START_PRESS[1]);
}

test('a rising triple places its levels from the third price up by the ratio of the A-to-B distance', () => {
  expect(extensionPrice(0, 100, 200, 300)).toBe(300);
  expect(extensionPrice(0.618, 100, 200, 300)).toBeCloseTo(361.8, 6);
  expect(extensionPrice(1, 100, 200, 300)).toBe(400);
  expect(extensionPrice(2.618, 100, 200, 300)).toBeCloseTo(561.8, 6);
});

test('a falling triple mirrors the same levels', () => {
  expect(extensionPrice(0, 200, 100, 50)).toBe(50);
  expect(extensionPrice(0.618, 200, 100, 50)).toBeCloseTo(-11.8, 6);
  expect(extensionPrice(1, 200, 100, 50)).toBe(-50);
  expect(extensionPrice(2.618, 200, 100, 50)).toBeCloseTo(-211.8, 6);
});

test('three presses place one Fib extension', () => {
  const placed = placeExtension();
  expect(placed.tool.drawings?.drawingIds()).toEqual([placed.drawingId]);
});

test('two presses place no Fib extension yet', () => {
  const tool = new trendBasedFibExtensionPlugin.toolClass(createPreviewToolHost());
  placeChannelWith(tool, FIRST_TWO_PRESSES);
  expect(tool.drawings?.drawingIds()).toHaveLength(0);
});

test('a level is hit between B and C and missed left of them until Extend left reaches there', () => {
  const row = levelRowOf(PROBED_RATIO);
  const placed = placeExtension(soleLevelOnly(PROBED_RATIO));
  expect(takesPressAt(placed, [BETWEEN_B_AND_C_X, row])).toBe(true);
  expect(takesPressAt(placed, [LEFT_OF_SPAN_X, row])).toBe(false);

  const extended = placeExtension({ ...soleLevelOnly(PROBED_RATIO), [EXTEND_LEFT_INPUT_ID]: true });
  expect(takesPressAt(extended, [LEFT_OF_SPAN_X, row])).toBe(true);
});

test('both trend segments take a press', () => {
  const placed = placeExtension(onlyRatioVisible(PROBED_RATIO));
  expect(takesPressAt(placed, A_TO_B_MIDPOINT)).toBe(true);
  expect(takesPressAt(placed, B_TO_C_MIDPOINT)).toBe(true);
});

test('Reverse moves the 0.786 level to the other side of C', () => {
  const asPlaced: readonly [number, number] = [BETWEEN_B_AND_C_X, levelRowOf(PROBED_RATIO)];
  const mirrored: readonly [number, number] = [BETWEEN_B_AND_C_X, reversedLevelRowOf(PROBED_RATIO)];

  const placed = placeExtension(soleLevelOnly(PROBED_RATIO));
  expect(takesPressAt(placed, asPlaced)).toBe(true);
  expect(takesPressAt(placed, mirrored)).toBe(false);

  const reversed = placeExtension({ ...soleLevelOnly(PROBED_RATIO), [REVERSE_INPUT_ID]: true });
  expect(takesPressAt(reversed, mirrored)).toBe(true);
  expect(takesPressAt(reversed, asPlaced)).toBe(false);
});
