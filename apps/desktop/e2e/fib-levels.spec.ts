import { expect, test } from '@playwright/test';
import {
  defaultSettingStyleValues,
  settingStyleKey,
  settingStyleKeys,
  type SettingStyleDefinition,
} from '../src/features/chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../src/features/chart/engine/tools/toolContract';
import {
  lineRunsAroundGaps,
  levelTextPlacementOf,
  LABEL_CLEARANCE_PX,
} from '../src/features/tools/fibonacci/fibLevelText';
import {
  paintFibLevels,
  type FibLevelsOptions,
  type PaneFibLevel,
} from '../src/features/tools/fibonacci/fibLevelLines';
import { retracementPrice } from '../src/features/tools/fibonacci/fibRetracementPlugin';
import {
  FIB_COLOR_STYLES,
  FIB_LABEL_STYLES,
  FIB_LEVEL_STROKE_STYLES,
  FIB_LEVEL_STYLES,
  FIB_LEVEL_TEXT_STYLES,
  FIB_TEXT_LEVEL_STYLES,
  FIB_TREND_LINE_STYLE,
  fibLevelLabel,
  readFibLevelSettings,
  type FibLabelSettings,
  type FibLevelTextSettings,
} from '../src/features/tools/fibonacci/fibLevels';

/**
 * The Fibonacci level settings and the retracement's own arithmetic, in plain Node with no chart: the price
 * a ratio sits at between two anchors, the text a level's label writes, and what the stored style defaults
 * resolve to.
 */

/** The style groups a retracement stores, in the order its Style tab lists them. */
const FIB_STYLES: readonly SettingStyleDefinition[] = [
  FIB_TREND_LINE_STYLE,
  ...FIB_TEXT_LEVEL_STYLES,
  ...FIB_LEVEL_STROKE_STYLES,
  ...FIB_COLOR_STYLES,
  ...FIB_LABEL_STYLES,
  ...FIB_LEVEL_TEXT_STYLES,
];

/** The eleven ratios the level rows show by default, ascending. */
const DEFAULT_LEVEL_VALUES = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236];

/** The label settings every label test starts from: both parts shown, as plain ratios, left and middle. */
const LABELS: FibLabelSettings = {
  showLabels: true,
  showPrices: true,
  showLevels: true,
  format: 'values',
  hAlign: 'left',
  vAlign: 'middle',
  fontSize: 12,
};

/** The label settings the level text tests start from: labels off, so only the level's own text is measured. */
const LABELS_HIDDEN: FibLabelSettings = { ...LABELS, showLabels: false };

/** The text settings the level text tests start from: shown, centred on the line and middle aligned. */
const LEVEL_TEXT_DEFAULTS: FibLevelTextSettings = { showText: true, hAlign: 'center', vAlign: 'middle' };

/** The pane a recording paint target stands in, in pane CSS px. */
const RECORDING_PANE_WIDTH = 600;
const RECORDING_PANE_HEIGHT = 400;

/** One character's measured width in the recording context, in pane CSS px. */
const TEXT_CHAR_WIDTH_PX = 10;

/** The line one painted level text cuts, in pane CSS px. */
const LEVEL_LINE_Y = 100;
const LEVEL_LINE_FROM_X = 0;
const LEVEL_LINE_TO_X = 200;
const LEVEL_LINE_WIDTH_PX = 2;

/** The level the paint tests write their text on, and the text they write. */
const PAINTED_LEVEL_RATIO = 0.5;
const PAINTED_LEVEL_PRICE = 1234.5;
const PAINTED_LEVEL_COLOR = '#4caf50';
const PAINTED_TEXT = 'Entry';
const PAINTED_DIGITS = 2;

/** One text the recording context was told to write, in the colour and font it held then. */
interface PaintedText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly font: string;
}

/** One run the recording context filled as part of a horizontal line. */
interface PaintedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
}

/** A paint target that records every text and line run the level painter draws. */
interface RecordingCanvas {
  readonly target: ChartDrawingPaintTarget;
  readonly texts: PaintedText[];
  readonly rects: PaintedRect[];
}

/** A paint target standing in a pane, recording the texts and line runs a level paint writes. */
function recordingCanvas(): RecordingCanvas {
  let fillStyle = '';
  let font = '';
  const texts: PaintedText[] = [];
  const rects: PaintedRect[] = [];
  const context = {
    save: () => undefined,
    restore: () => undefined,
    measureText: (text: string) => ({ width: text.length * TEXT_CHAR_WIDTH_PX }),
    fillRect: (x: number, y: number, width: number, height: number) => {
      rects.push({ x, y, width, height, color: fillStyle });
    },
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y, color: fillStyle, font });
    },
    get fillStyle(): string {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get font(): string {
      return font;
    },
    set font(value: string) {
      font = value;
    },
    textAlign: 'start',
    textBaseline: 'alphabetic',
  };
  const target = {
    context,
    bitmap: {
      horizontalPixelRatio: 1,
      verticalPixelRatio: 1,
      width: RECORDING_PANE_WIDTH,
      height: RECORDING_PANE_HEIGHT,
      withContext: (paint: (ctx: CanvasRenderingContext2D) => void) =>
        paint(context as unknown as CanvasRenderingContext2D),
    },
  } as unknown as ChartDrawingPaintTarget;
  return { target, texts, rects };
}

/** The style row id of a level at one ratio, or an error while the rows hold no such level. */
function levelStyleIdOf(ratio: number): string {
  const row = FIB_TEXT_LEVEL_STYLES.find((style) => style.defaults.value === ratio);
  if (row === undefined) {
    throw new Error(`the level rows hold no level at ${ratio}`);
  }
  return row.id;
}

/** Paints one level with its own text, labels hidden and bands off, on a recording target. */
function paintOneLevelText(textSettings: FibLevelTextSettings): RecordingCanvas {
  const canvas = recordingCanvas();
  const options: FibLevelsOptions = {
    span: { fromX: LEVEL_LINE_FROM_X, toX: LEVEL_LINE_TO_X, extendLeft: false, extendRight: false },
    stroke: { width: LEVEL_LINE_WIDTH_PX, style: 'solid' },
    bandOpacityPercent: 0,
    labels: LABELS_HIDDEN,
    levelText: textSettings,
    digits: PAINTED_DIGITS,
  };
  const levels: readonly PaneFibLevel[] = [
    {
      id: levelStyleIdOf(PAINTED_LEVEL_RATIO),
      value: PAINTED_LEVEL_RATIO,
      color: PAINTED_LEVEL_COLOR,
      text: PAINTED_TEXT,
      price: PAINTED_LEVEL_PRICE,
      y: LEVEL_LINE_Y,
    },
  ];
  paintFibLevels(canvas.target, levels, options);
  return canvas;
}

/** The runs a recording canvas filled along a horizontal line, as the stretch each run covers. */
function lineRunsOf(canvas: RecordingCanvas): Array<{ readonly from: number; readonly to: number }> {
  return canvas.rects.map((rect) => ({ from: rect.x, to: rect.x + rect.width }));
}

test('a falling pair places its levels from the second price up to the first', () => {
  expect(retracementPrice(0, 200, 100)).toBe(100);
  expect(retracementPrice(0.5, 200, 100)).toBe(150);
  expect(retracementPrice(1, 200, 100)).toBe(200);
  expect(retracementPrice(1.618, 200, 100)).toBeCloseTo(261.8, 6);
});

test('a rising pair mirrors the same levels', () => {
  expect(retracementPrice(0, 100, 200)).toBe(200);
  expect(retracementPrice(0.5, 100, 200)).toBe(150);
  expect(retracementPrice(1, 100, 200)).toBe(100);
  expect(retracementPrice(1.618, 100, 200)).toBeCloseTo(38.2, 6);
});

test('a level label writes its ratio and its price, as ratios or as percents', () => {
  expect(fibLevelLabel(0.618, '1234.50', LABELS)).toBe('0.618 (1234.50)');
  expect(fibLevelLabel(0.5, '1234.50', { ...LABELS, format: 'percents' })).toBe('50.00% (1234.50)');
});

test('a level label leaves out each part its settings hide', () => {
  expect(fibLevelLabel(0.618, '1234.50', { ...LABELS, showLabels: false })).toBe('');
  expect(fibLevelLabel(0.618, '1234.50', { ...LABELS, showPrices: false })).toBe('0.618');
  expect(fibLevelLabel(0.618, '1234.50', { ...LABELS, showLevels: false })).toBe('(1234.50)');
});

test('the default settings show eleven levels in ascending order', () => {
  const levels = readFibLevelSettings(defaultSettingStyleValues(FIB_STYLES)).levels;
  expect(levels).toHaveLength(11);
  expect(levels.map((level) => level.value)).toEqual(DEFAULT_LEVEL_VALUES);
});

test('one colour recolours every level and the trend line', () => {
  const recoloured = readFibLevelSettings({
    ...defaultSettingStyleValues(FIB_STYLES),
    [settingStyleKey('useOneColor', 'visible')]: true,
    [settingStyleKey('useOneColor', 'color')]: '#123456',
  });
  expect(recoloured.levels).toHaveLength(11);
  expect(recoloured.levels.every((level) => level.color === '#123456')).toBe(true);
  expect(recoloured.trendLine.color).toBe('#123456');
});

test('a hidden background takes the band opacity to zero', () => {
  const shown = defaultSettingStyleValues(FIB_STYLES);
  expect(readFibLevelSettings(shown).bandOpacityPercent).toBe(20);
  const hidden = { ...shown, [settingStyleKey('background', 'visible')]: false };
  expect(readFibLevelSettings(hidden).bandOpacityPercent).toBe(0);
});

test('the text level rows start blank and the text settings start on, centred and middle', () => {
  expect(FIB_TEXT_LEVEL_STYLES).toHaveLength(24);
  expect(FIB_TEXT_LEVEL_STYLES.every((level) => level.defaults.text === '')).toBe(true);
  expect(FIB_LEVEL_STYLES.every((level) => level.defaults.text === undefined)).toBe(true);
  const textKeys = settingStyleKeys(FIB_TEXT_LEVEL_STYLES[0]);
  expect(textKeys.indexOf(settingStyleKey('level1', 'text'))).toBe(
    textKeys.indexOf(settingStyleKey('level1', 'value')) + 1,
  );
  expect(settingStyleKeys(FIB_LEVEL_STYLES[0])).not.toContain(settingStyleKey('level1', 'text'));
  const settings = readFibLevelSettings(defaultSettingStyleValues(FIB_STYLES));
  expect(settings.levelText).toEqual(LEVEL_TEXT_DEFAULTS);
  expect(settings.levels.every((level) => level.text === '')).toBe(true);
  expect(defaultSettingStyleValues(FIB_STYLES)[settingStyleKey(levelStyleIdOf(0.5), 'text')]).toBe('');
});

test('a level text paints in its level colour at the middle of its line and cuts it in two runs', () => {
  const canvas = paintOneLevelText(LEVEL_TEXT_DEFAULTS);
  const painted = canvas.texts[0];
  expect(canvas.texts).toHaveLength(1);
  expect(painted).toMatchObject({
    text: PAINTED_TEXT,
    x: (LEVEL_LINE_FROM_X + LEVEL_LINE_TO_X) / 2,
    y: LEVEL_LINE_Y,
    color: PAINTED_LEVEL_COLOR,
  });
  expect(painted?.font).toContain(`${LABELS.fontSize}px`);
  const middle = (LEVEL_LINE_FROM_X + LEVEL_LINE_TO_X) / 2;
  const halfGap = (PAINTED_TEXT.length * TEXT_CHAR_WIDTH_PX) / 2 + LABEL_CLEARANCE_PX;
  expect(lineRunsOf(canvas)).toEqual([
    { from: LEVEL_LINE_FROM_X, to: middle - halfGap },
    { from: middle + halfGap, to: LEVEL_LINE_TO_X },
  ]);
});

test('a label left outside the line and a level text in the middle each keep their own place', () => {
  const placement = levelTextPlacementOf({
    segment: { x1: 50, y1: LEVEL_LINE_Y, x2: 250, y2: LEVEL_LINE_Y },
    label: { text: '0.5', width: 30, hAlign: 'left', vAlign: 'middle' },
    text: { text: PAINTED_TEXT, width: 50, hAlign: 'center', vAlign: 'middle' },
    extendLeft: false,
    extendRight: false,
  });
  expect(placement.label.x).toBe(50 - LABEL_CLEARANCE_PX);
  expect(placement.label.textAlign).toBe('right');
  expect(placement.text?.x).toBe(150);
  expect(placement.text?.textAlign).toBe('center');
});

test('a centred label and a centred level text stand side by side without overlapping', () => {
  const labelWidth = 80;
  const textWidth = 50;
  const placement = levelTextPlacementOf({
    segment: { x1: LEVEL_LINE_FROM_X, y1: LEVEL_LINE_Y, x2: LEVEL_LINE_TO_X, y2: LEVEL_LINE_Y },
    label: { text: '0.5', width: labelWidth, hAlign: 'center', vAlign: 'middle' },
    text: { text: PAINTED_TEXT, width: textWidth, hAlign: 'center', vAlign: 'middle' },
    extendLeft: false,
    extendRight: false,
  });
  const own = placement.text;
  if (own === null) {
    throw new Error('the level text was placed nowhere');
  }
  const labelLeft = placement.label.x - labelWidth / 2;
  const labelRight = placement.label.x + labelWidth / 2;
  const textLeft = own.x - textWidth / 2;
  const textRight = own.x + textWidth / 2;
  expect(textLeft - labelRight).toBeCloseTo(LABEL_CLEARANCE_PX, 6);
  expect((labelLeft + textRight) / 2).toBeCloseTo((LEVEL_LINE_FROM_X + LEVEL_LINE_TO_X) / 2, 6);
});

test('overlapping label and text gaps cut the line once over their union', () => {
  const segment = { x1: LEVEL_LINE_FROM_X, y1: LEVEL_LINE_Y, x2: LEVEL_LINE_TO_X, y2: LEVEL_LINE_Y };
  const runs = lineRunsAroundGaps(segment, [
    { from: 20, to: 90 },
    { from: 60, to: 140 },
  ]);
  expect(runs).toEqual([
    { x1: LEVEL_LINE_FROM_X, y1: LEVEL_LINE_Y, x2: 20, y2: LEVEL_LINE_Y },
    { x1: 140, y1: LEVEL_LINE_Y, x2: LEVEL_LINE_TO_X, y2: LEVEL_LINE_Y },
  ]);
});

test('Text off paints no level text and leaves its line whole', () => {
  const canvas = paintOneLevelText({ ...LEVEL_TEXT_DEFAULTS, showText: false });
  expect(canvas.texts).toEqual([]);
  expect(lineRunsOf(canvas)).toEqual([{ from: LEVEL_LINE_FROM_X, to: LEVEL_LINE_TO_X }]);
});

test('a hidden level takes its text out of the drawing', () => {
  const levelId = levelStyleIdOf(0.5);
  const settings = readFibLevelSettings({
    ...defaultSettingStyleValues(FIB_STYLES),
    [settingStyleKey(levelId, 'visible')]: false,
    [settingStyleKey(levelId, 'text')]: PAINTED_TEXT,
  });
  expect(settings.levels.some((level) => level.id === levelId)).toBe(false);
});
