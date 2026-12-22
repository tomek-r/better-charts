import { expect, test } from '@playwright/test';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import {
  defaultSettingStyleValues,
  settingStyleKey,
  type SettingStyleLevel,
} from '../src/features/chart/engine/settings/settingStyles';
import { fibBandsOf, type PaneFibSegmentLevel } from '../src/features/tools/fibonacci/fibLevelSegments';
import {
  fibTimeLabelPlacement,
  fibTimeLevelBar,
  fibTimeZoneMeasure,
  trendBasedFibTimeMeasure,
} from '../src/features/tools/fibonacci/fibTimePlacement';
import {
  fibTimeBandOptions,
  fibTimeLabelText,
  readFibTimeSettings,
  type FibTimeSettings,
} from '../src/features/tools/fibonacci/fibTimeToolFactory';
import {
  FIB_TIME_ZONE_LEVEL_STYLES,
  FIB_TIME_ZONE_STYLES,
  fibTimeZonePlugin,
} from '../src/features/tools/fibonacci/fibTimeZonePlugin';
import {
  FIB_TREND_BASED_TIME_LEVEL_STYLES,
  FIB_TREND_BASED_TIME_STYLES,
  trendBasedFibTimePlugin,
} from '../src/features/tools/fibonacci/trendBasedFibTimePlugin';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { dragAnchorTo, hitsAt, placeDrawing, shownRatios, type PressPoint } from './helpers/toolPreview';

/**
 * The two Fibonacci time tools: the whole bar a level stands on, the bands and labels they paint, the
 * defaults their rows hold, the presses a drawing takes and the handle drags it answers. Pure Node, no browser.
 */

/** The pane height the level labels and bands are placed over in the arithmetic tests, in pane CSS px. */
const PANE_HEIGHT = 200;

/** The width the preview host gives one bar slot, in pane CSS px. */
const BAR_SLOT_PX = 20;

/** The first press of a Fib time zone: anchor A, on bar slot 1. */
const ANCHOR_A_PRESS: PressPoint = [20, 60];

/** The second press of a Fib time zone: anchor B, on bar slot 2, one bar after A. */
const ANCHOR_B_PRESS: PressPoint = [40, 60];

/** The presses of a trend-based Fib time: A on slot 1, B on slot 4 and C on slot 2, so a unit of three bars. */
const TREND_PRESSES: readonly PressPoint[] = [
  [20, 60],
  [80, 60],
  [40, 80],
];

/** The presses that put A and B on one bar, so no unit stands between them. */
const SHARED_BAR_PRESSES: readonly PressPoint[] = [
  [20, 60],
  [20, 90],
  [40, 80],
];

/** The x where a bar slot's level line stands, in pane CSS px. */
function slotX(slot: number): number {
  return slot * BAR_SLOT_PX;
}

test('a time level stands on the base bar moved by its coefficient of the unit, rounded to a whole bar', () => {
  const rising = { baseBar: 10, unitBar: 3 };
  expect(fibTimeLevelBar(0, rising)).toBe(10);
  expect(fibTimeLevelBar(1, rising)).toBe(13);
  expect(fibTimeLevelBar(0.382, rising)).toBe(11);
  expect(fibTimeLevelBar(0.5, rising)).toBe(12);
  expect(fibTimeLevelBar(2.618, rising)).toBe(18);
});

test('a negative unit counts its levels back from the base bar', () => {
  const falling = { baseBar: 10, unitBar: -3 };
  expect(fibTimeLevelBar(1, falling)).toBe(7);
  expect(fibTimeLevelBar(0.5, falling)).toBe(9);
  expect(fibTimeLevelBar(3, falling)).toBe(1);
});

test('a zero unit puts every level on the base bar', () => {
  const standing = { baseBar: 10, unitBar: 0 };
  expect([0, 1, 3, 89].map((coefficient) => fibTimeLevelBar(coefficient, standing))).toEqual([10, 10, 10, 10]);
});

test('a bar slot past the last bar is counted like any other', () => {
  expect(fibTimeLevelBar(89, { baseBar: 100, unitBar: 2 })).toBe(278);
});

test('a Fib time zone measures from A and a trend-based one from C, one unit of A to B', () => {
  expect(fibTimeZoneMeasure([5, 8])).toEqual({ baseBar: 5, unitBar: 3 });
  expect(fibTimeZoneMeasure([8, 5])).toEqual({ baseBar: 8, unitBar: -3 });
  expect(fibTimeZoneMeasure([5, 5])).toEqual({ baseBar: 5, unitBar: 0 });
  expect(trendBasedFibTimeMeasure([5, 8, 12])).toEqual({ baseBar: 12, unitBar: 3 });
  expect(trendBasedFibTimeMeasure([5, 5, 12])).toBeNull();
});

/** The style rows one time tool's defaults are read from. */
type StyleRows = Parameters<typeof defaultSettingStyleValues>[0];

/** The style values of one time tool as its rows resolve them. */
function defaultTimeSettings(styles: StyleRows, levelStyles: readonly SettingStyleLevel[]): FibTimeSettings {
  return readFibTimeSettings(defaultSettingStyleValues(styles), levelStyles);
}

test('a Fib time zone defaults to eleven shown Fibonacci bars, no band and a one-pixel dashed trend line', () => {
  const settings = defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES);
  expect(settings.levels.map((level) => level.value)).toEqual([0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]);
  expect(settings.levels.map((level) => level.color)).toEqual([
    '#808080',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
    '#2962ff',
  ]);
  expect(settings.levels.every((level) => level.stroke.width === 2)).toBe(true);
  expect(settings.levels.every((level) => level.stroke.style === 'solid')).toBe(true);
  expect(settings.trendLine).toEqual({ visible: true, color: '#808080', width: 1, style: 'dashed' });
  expect(settings.bandOpacityPercent).toBe(0);
  expect(settings.labels.hAlign).toBe('right');
  expect(settings.labels.vAlign).toBe('bottom');
  expect(settings.labels.fontSize).toBe(12);
});

test('a trend-based Fib time defaults to ten shown levels with the half hidden and bands at a fifth strength', () => {
  const settings = defaultTimeSettings(FIB_TREND_BASED_TIME_STYLES, FIB_TREND_BASED_TIME_LEVEL_STYLES);
  expect(settings.levels.map((level) => level.value)).toEqual([0, 0.382, 0.618, 1, 1.382, 1.618, 2, 2.382, 2.618, 3]);
  expect(settings.levels.map((level) => level.color)).toEqual([
    '#808080',
    '#f23645',
    '#4caf50',
    '#089981',
    '#00bcd4',
    '#808080',
    '#2962ff',
    '#e91e63',
    '#9c27b0',
    '#673ab7',
  ]);
  expect(settings.levels.every((level) => level.stroke.width === 2)).toBe(true);
  expect(settings.levels.every((level) => level.stroke.style === 'solid')).toBe(true);
  expect(settings.trendLine).toEqual({ visible: true, color: '#808080', width: 2, style: 'dashed' });
  expect(settings.bandOpacityPercent).toBe(20);
  expect(settings.labels.hAlign).toBe('right');
  expect(settings.labels.vAlign).toBe('bottom');
});

/** The shown levels of a tool as the pane places them: one vertical line each over the whole pane height. */
function verticalLevelsOf(settings: FibTimeSettings): PaneFibSegmentLevel[] {
  return settings.levels.map((level, index) => {
    const x = (index + 1) * 10;
    return { id: level.id, value: level.value, color: level.color, segment: { x1: x, y1: 0, x2: x, y2: PANE_HEIGHT } };
  });
}

test('each band fills in the later level colour at the band strength and covers the whole pane height', () => {
  const settings = defaultTimeSettings(FIB_TREND_BASED_TIME_STYLES, FIB_TREND_BASED_TIME_LEVEL_STYLES);
  const levels = verticalLevelsOf(settings);
  const bands = fibBandsOf(levels, fibTimeBandOptions(settings));

  expect(bands).toHaveLength(levels.length - 1);
  expect(bands.map((band) => band.color)).toEqual(
    settings.levels.slice(1).map((level) => withOpacityPercent(level.color, 20)),
  );
  expect(bands[0].quad).toEqual([
    { x: 10, y: 0 },
    { x: 10, y: PANE_HEIGHT },
    { x: 20, y: PANE_HEIGHT },
    { x: 20, y: 0 },
  ]);
});

test('an unshaded tool shades no band at all', () => {
  const settings = defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES);
  expect(fibBandsOf(verticalLevelsOf(settings), fibTimeBandOptions(settings))).toEqual([]);
});

test('a label stands beside its line, at the pane bottom and on the right by default, and on either side on choice', () => {
  const labels = defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES).labels;
  const right = fibTimeLabelPlacement(50, PANE_HEIGHT, labels, 30);
  expect(right.anchor).toEqual({ x: 52, y: PANE_HEIGHT - 2, textAlign: 'left', textBaseline: 'bottom' });
  expect(right.lineRuns).toEqual([{ x1: 50, y1: 0, x2: 50, y2: PANE_HEIGHT }]);

  const left = fibTimeLabelPlacement(50, PANE_HEIGHT, { ...labels, hAlign: 'left', vAlign: 'top' }, 30);
  expect(left.anchor).toEqual({ x: 48, y: 2, textAlign: 'right', textBaseline: 'top' });
  expect(left.lineRuns).toEqual([{ x1: 50, y1: 0, x2: 50, y2: PANE_HEIGHT }]);
});

test('a label centred on its line breaks the line over the rows the text covers', () => {
  const labels = defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES).labels;
  const centred = fibTimeLabelPlacement(50, PANE_HEIGHT, { ...labels, hAlign: 'center', vAlign: 'middle' }, 30);
  expect(centred.anchor).toEqual({ x: 50, y: PANE_HEIGHT / 2, textAlign: 'center', textBaseline: 'middle' });
  expect(centred.lineRuns).toEqual([
    { x1: 50, y1: 0, x2: 50, y2: PANE_HEIGHT / 2 - 6 - 2 },
    { x1: 50, y1: PANE_HEIGHT / 2 + 6 + 2, x2: 50, y2: PANE_HEIGHT },
  ]);
});

test('a centred label over the top of the pane cuts the line once, below its text', () => {
  const labels = defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES).labels;
  const centred = fibTimeLabelPlacement(50, PANE_HEIGHT, { ...labels, hAlign: 'center', vAlign: 'top' }, 30);
  expect(centred.lineRuns).toEqual([{ x1: 50, y1: 2 + 12 + 2, x2: 50, y2: PANE_HEIGHT }]);
});

test('both time tools list a Labels switch that starts on', () => {
  const labelSwitches = [FIB_TIME_ZONE_STYLES, FIB_TREND_BASED_TIME_STYLES].map(
    (styles) => defaultSettingStyleValues(styles)[settingStyleKey('labels', 'visible')],
  );
  expect(labelSwitches).toEqual([true, true]);
});

test('a switched-off label writes no text and leaves the line a centred label would cut unbroken', () => {
  const labelsOff = {
    ...defaultTimeSettings(FIB_TIME_ZONE_STYLES, FIB_TIME_ZONE_LEVEL_STYLES).labels,
    showLabels: false,
  };
  const stored = readFibTimeSettings(
    resolveSettingValues(fibTimeZonePlugin, { [settingStyleKey('labels', 'visible')]: false }),
    FIB_TIME_ZONE_LEVEL_STYLES,
  );
  expect(stored.labels).toEqual(labelsOff);
  expect(fibTimeLabelText(1, stored.labels)).toBe('');

  // The paint writes the label text and strokes the runs the placement leaves visible.
  const centred = fibTimeLabelPlacement(50, PANE_HEIGHT, { ...stored.labels, hAlign: 'center' }, 30);
  expect(centred.lineRuns).toEqual([{ x1: 50, y1: 0, x2: 50, y2: PANE_HEIGHT }]);
});

/** The settings that show only the time zone's levels 0 and 1, one unit apart. */
const TIME_ZONE_LOW_LEVELS = shownRatios(FIB_TIME_ZONE_LEVEL_STYLES, [0, 1]);

test('a press selects a Fib time zone on its level line and nowhere off it while its band is off', () => {
  const placed = placeDrawing(fibTimeZonePlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], TIME_ZONE_LOW_LEVELS);
  expect(hitsAt(placed, [slotX(1), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(2), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(1.5), 20])).toBe(false);
  expect(hitsAt(placed, [slotX(0.5), 20])).toBe(false);
});

test('a press selects a Fib time zone inside its band once the background is on', () => {
  const backgroundOn = {
    ...TIME_ZONE_LOW_LEVELS,
    [settingStyleKey('background', 'visible')]: true,
  };
  const placed = placeDrawing(fibTimeZonePlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], backgroundOn);
  expect(hitsAt(placed, [slotX(1.5), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(0.5), 20])).toBe(false);
});

test('a press selects a trend-based Fib time on its level lines, inside its shaded band and nowhere off them', () => {
  const placed = placeDrawing(
    trendBasedFibTimePlugin,
    TREND_PRESSES,
    shownRatios(FIB_TREND_BASED_TIME_LEVEL_STYLES, [0, 1]),
  );
  expect(hitsAt(placed, [slotX(2), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(5), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(3.5), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(0.5), 20])).toBe(false);
});

test('a trend-based Fib time stands no level while A and B share a bar', () => {
  const placed = placeDrawing(
    trendBasedFibTimePlugin,
    SHARED_BAR_PRESSES,
    shownRatios(FIB_TREND_BASED_TIME_LEVEL_STYLES, [0, 1]),
  );
  expect(hitsAt(placed, [slotX(2), 20])).toBe(false);
  expect(hitsAt(placed, [slotX(5), 20])).toBe(false);
});

test('dragging anchor B one bar further moves the level the unit measures and leaves level 0 on A', () => {
  const placed = placeDrawing(fibTimeZonePlugin, [ANCHOR_A_PRESS, ANCHOR_B_PRESS], TIME_ZONE_LOW_LEVELS);
  expect(hitsAt(placed, [slotX(2), 20])).toBe(true);

  dragAnchorTo(placed, ANCHOR_B_PRESS, [slotX(3), 60]);

  expect(hitsAt(placed, [slotX(1), 20])).toBe(true);
  expect(hitsAt(placed, [slotX(2), 20])).toBe(false);
  expect(hitsAt(placed, [slotX(3), 20])).toBe(true);
});
