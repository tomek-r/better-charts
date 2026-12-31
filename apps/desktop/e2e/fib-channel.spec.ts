// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import { expect, test } from '@playwright/test';
import type { SettingValue } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { channelLevelSegment, fibChannelPlugin } from '../src/features/tools/fibonacci/fibChannelPlugin';
import { FIB_LEVEL_STYLES } from '../src/features/tools/fibonacci/fibLevels';
import { EXTEND_RIGHT_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { placeChannelWith, soleDrawingId } from './helpers/placedChannel';
// jscpd:ignore-end

/**
 * The Fib channel tool: the level every ratio sits along from the three anchors, the three presses that
 * place it, the levels and bands a press selects, the two extensions and the handles a drag moves. Pure
 * Node, no browser.
 */

/** The first press, in pane CSS px: anchor A, where the base line starts; the press stands on a bar slot. */
const ANCHOR_A_PRESS: readonly [number, number] = [20, 60];

/** The second press: anchor B, where the base line ends; the press stands on a bar slot. */
const ANCHOR_B_PRESS: readonly [number, number] = [40, 60];

/**
 * The third press: anchor C, which moves the base line one C-minus-A step to level 1. The preview host
 * rounds a press to its 20 px bar slots, so this press stands at the slot x 60 and C lands there.
 */
const ANCHOR_C_PRESS: readonly [number, number] = [60, 90];

/** The three presses one channel is placed by, in order. */
const CHANNEL_PRESSES: readonly (readonly [number, number])[] = [ANCHOR_A_PRESS, ANCHOR_B_PRESS, ANCHOR_C_PRESS];

/**
 * Where C lands when dragged straight up across the base line A-B: C minus A turns from one step
 * down to one step up, so level 1 and the band between it and level 0 leave the old level behind.
 * The released point stands on a bar slot too.
 */
const MOVED_ANCHOR_C_PRESS: readonly [number, number] = [60, 40];

/** The midpoint of level 0, the base line A-B, in pane CSS px. */
const ON_LEVEL_ZERO: readonly [number, number] = [30, 60];

/** The midpoint of level 1, the base line moved by C minus A: (60, 90)-(80, 90), in pane CSS px. */
const ON_LEVEL_ONE: readonly [number, number] = [70, 90];

/** The midpoint of level 1 after C is dragged: A-B moved by C minus A, now (40, -20), in pane CSS px. */
const ON_MOVED_LEVEL_ONE: readonly [number, number] = [70, 40];

/** A point between level 0 and level 1, inside the band the two shade, in pane CSS px. */
const BETWEEN_LEVEL_ZERO_AND_ONE: readonly [number, number] = [45, 75];

/** A point left of level 0's first end, outside every level and band, in pane CSS px. */
const OUTSIDE_THE_CHANNEL: readonly [number, number] = [10, 60];

/** A point on level 0's row past B, which only Extend right carries the line out to, in pane CSS px. */
const PAST_B_ON_LEVEL_ZERO: readonly [number, number] = [50, 60];

/** The stored id of the Background row, which hides every band while its checkbox is off. */
const BACKGROUND_STYLE_ID = 'background';

/** The settings one test stores over the tool's defaults. */
type StoredSettings = Readonly<Record<string, SettingValue>>;

/** The stored settings that hide the shaded bands, leaving only the level lines to take a press. */
const BACKGROUND_HIDDEN: StoredSettings = { [settingStyleKey(BACKGROUND_STYLE_ID, 'visible')]: false };

/** One channel the tool placed, with the id the tool holds it under. */
interface PlacedChannel {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** Places one channel by its three presses, drawing and hit-testing with the settings a test stores. */
function placeChannel(stored: StoredSettings = {}): PlacedChannel {
  const tool = new fibChannelPlugin.toolClass(createPreviewToolHost());
  placeChannelWith(tool, CHANNEL_PRESSES);
  const drawingId = soleDrawingId(tool);
  tool.drawings?.setSettings(drawingId, resolveSettingValues(fibChannelPlugin, stored));
  return { tool, drawingId };
}

/** The stored visibility switches that leave only the named ratios shown. */
function stylesForShownRatios(shownRatios: readonly number[]): StoredSettings {
  const switches: Record<string, SettingValue> = {};
  for (const style of FIB_LEVEL_STYLES) {
    switches[settingStyleKey(style.id, 'visible')] = shownRatios.includes(style.defaults.value);
  }
  return switches;
}

/** Whether the placed channel takes a press at one pane point, through its drawing's hit test. */
function hitsAt(placed: PlacedChannel, point: readonly [number, number]): boolean {
  const [x, y] = point;
  return placed.tool.drawings?.hits(placed.drawingId, x, y) ?? false;
}

/**
 * Selects the placed channel and drags one anchor handle from where it stands to where the pointer
 * lets go. The press must start a drag, so a press that misses the handle fails here rather than
 * leaving the channel untouched.
 */
function dragAnchor(placed: PlacedChannel, from: readonly [number, number], to: readonly [number, number]): void {
  placed.tool.drawings?.select(placed.drawingId);
  const started = placed.tool.pointerDown?.(from[0], from[1], 'editExistingDrawing');
  expect(started).toBe(true);
  placed.tool.pointerMove?.(to[0], to[1]);
  placed.tool.pointerUp?.('released');
}

test('a channel level is the base line A-B moved by the ratio of C minus A', () => {
  const a = { x: 10, y: 20 };
  const b = { x: 50, y: 20 };
  const c = { x: 30, y: 60 };

  expect(channelLevelSegment(0, a, b, c)).toEqual({ x1: 10, y1: 20, x2: 50, y2: 20 });

  const half = channelLevelSegment(0.5, a, b, c);
  expect(half.x1).toBeCloseTo(20, 6);
  expect(half.y1).toBeCloseTo(40, 6);
  expect(half.x2).toBeCloseTo(60, 6);
  expect(half.y2).toBeCloseTo(40, 6);

  const one = channelLevelSegment(1, a, b, c);
  expect(one.x1).toBeCloseTo(30, 6);
  expect(one.y1).toBeCloseTo(60, 6);
  expect(one.x2).toBeCloseTo(70, 6);
  expect(one.y2).toBeCloseTo(60, 6);

  const golden = channelLevelSegment(1.618, a, b, c);
  expect(golden.x1).toBeCloseTo(42.36, 6);
  expect(golden.y1).toBeCloseTo(84.72, 6);
  expect(golden.x2).toBeCloseTo(82.36, 6);
  expect(golden.y2).toBeCloseTo(84.72, 6);
});

test('three presses place one Fib channel', () => {
  const placed = placeChannel();
  expect(placed.tool.drawings?.drawingIds()).toEqual([placed.drawingId]);
});

test('a level is hit, a point between levels only while the background shows and a point outside not at all', () => {
  const shaded = placeChannel(stylesForShownRatios([0, 1]));
  expect(hitsAt(shaded, ON_LEVEL_ZERO)).toBe(true);
  expect(hitsAt(shaded, BETWEEN_LEVEL_ZERO_AND_ONE)).toBe(true);
  expect(hitsAt(shaded, OUTSIDE_THE_CHANNEL)).toBe(false);

  const unshaded = placeChannel({ ...stylesForShownRatios([0, 1]), ...BACKGROUND_HIDDEN });
  expect(hitsAt(unshaded, ON_LEVEL_ZERO)).toBe(true);
  expect(hitsAt(unshaded, BETWEEN_LEVEL_ZERO_AND_ONE)).toBe(false);
});

test('Extend right carries a level past B', () => {
  const visible = stylesForShownRatios([0]);
  expect(hitsAt(placeChannel(visible), PAST_B_ON_LEVEL_ZERO)).toBe(false);

  const extended = placeChannel({ ...visible, [EXTEND_RIGHT_INPUT_ID]: true });
  expect(hitsAt(extended, PAST_B_ON_LEVEL_ZERO)).toBe(true);
});

test('dragging C moves level 1 and leaves level 0 where it was', () => {
  const placed = placeChannel({ ...stylesForShownRatios([0, 1]), ...BACKGROUND_HIDDEN });
  expect(hitsAt(placed, ON_LEVEL_ZERO)).toBe(true);
  expect(hitsAt(placed, ON_LEVEL_ONE)).toBe(true);

  dragAnchor(placed, ANCHOR_C_PRESS, MOVED_ANCHOR_C_PRESS);

  expect(hitsAt(placed, ON_LEVEL_ZERO)).toBe(true);
  expect(hitsAt(placed, ON_LEVEL_ONE)).toBe(false);
  expect(hitsAt(placed, ON_MOVED_LEVEL_ONE)).toBe(true);
});
