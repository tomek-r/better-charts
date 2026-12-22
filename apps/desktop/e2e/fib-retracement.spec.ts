import { expect, test } from '@playwright/test';
import type { SettingValue, SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type {
  ChartDrawingPaintTarget,
  ChartDrawingTextEditRequest,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import { FIB_TREND_LINE_ID, readFibLevelSettings } from '../src/features/tools/fibonacci/fibLevels';
import { fibRetracementPlugin } from '../src/features/tools/fibonacci/fibRetracementPlugin';
import { ADD_TEXT_CUE } from '../src/features/tools/geometry/canvasDraw';
import type { PointDrawingTool } from '../src/features/tools/geometry/pointDrawingTool';
import { EXTEND_RIGHT_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { TEXT_CHAR_WIDTH_PX, withMeasuringDocument } from './helpers/measuringDocument';

/**
 * The Fib retracement tool: the two presses that place it, the level rows, the bands and the trend line it
 * draws between them, the presses it takes on each of those and the switches that move or hide them.
 * Pure Node, no browser.
 */

/** The first press, in pane CSS px: the anchor the levels hold ratio 1 at. */
const RATIO_ONE_PRESS: readonly [number, number] = [20, 150];

/** The second press: the anchor the levels hold ratio 0 at. */
const RATIO_ZERO_PRESS: readonly [number, number] = [80, 250];

/** The ratios the two anchors hold: ratio 0 sits on the second press and ratio 1 on the first. */
const RATIO_AT_SECOND_ANCHOR = 0;
const RATIO_AT_FIRST_ANCHOR = 1;

/** The pane x in the middle of the retracement's span, where a centred level text stands. */
const MID_SPAN_X = (RATIO_ONE_PRESS[0] + RATIO_ZERO_PRESS[0]) / 2;

/** The ratio halfway between the two anchors, which reads the same whichever end the levels run from. */
const HALF_RATIO = 0.5;

/** The ratio whose line the Reverse switch moves onto the other anchor. */
const RETRACEMENT_RATIO = 0.236;

/** The text the settings dialog stores for the half retracement and keeps when the dialog reopens. */
const HALF_LEVEL_TEXT = 'Entry';

/** The stored id of the Reverse switch, the one Inputs tab switch the retracement keeps to itself. */
const REVERSE_INPUT_ID = 'reverse';

/** The stored id of the switch that shows every level's own text. */
const SHOW_TEXT_STYLE_ID = 'showText';

/** The Style tab row that shades the bands between the levels. */
const BACKGROUND_STYLE_ID = 'background';

/** A pane x inside the retracement's span, where the diagonal trend line runs clear of the level rows. */
const INSIDE_X = 30;

/** A pane x right of the retracement's right anchor, past the end of an unextended level line. */
const RIGHT_OF_SPAN_X = 95;

/** The settings one test stores over the tool's defaults. */
type StoredSettings = Readonly<Record<string, SettingValue>>;

/** The stored settings that hide the trend line, so only the levels and the bands between them take a press. */
const TREND_LINE_HIDDEN: StoredSettings = { [settingStyleKey(FIB_TREND_LINE_ID, 'visible')]: false };

/** The stored settings that leave the bands between the levels unshaded, and so out of reach of a press. */
const BACKGROUND_HIDDEN: StoredSettings = {
  [settingStyleKey(BACKGROUND_STYLE_ID, 'visible')]: false,
  [settingStyleKey(BACKGROUND_STYLE_ID, 'opacity')]: 0,
};

/** The stored settings that leave the 0.236 ratio the only level shown, with no trend line or band in reach. */
const SOLE_RETRACEMENT_RATIO: StoredSettings = {
  ...TREND_LINE_HIDDEN,
  ...BACKGROUND_HIDDEN,
  ...onlyRatioVisible(RETRACEMENT_RATIO),
};

/**
 * The pane row a level's line sits at, between the rows of the two presses. The pane's price scale is
 * linear, so a level's row stands the same ratio between the anchor rows that its price stands between
 * their prices: ratio 0 sits on the second anchor and ratio 1 on the first.
 */
function levelRowOf(ratio: number): number {
  const [, ratioOneRow] = RATIO_ONE_PRESS;
  const [, ratioZeroRow] = RATIO_ZERO_PRESS;
  return ratioZeroRow + ratio * (ratioOneRow - ratioZeroRow);
}

/** The pane column the trend line passes through at one row, between the two anchors. */
function trendColumnAt(row: number): number {
  const [ratioOneX, ratioOneRow] = RATIO_ONE_PRESS;
  const [ratioZeroX, ratioZeroRow] = RATIO_ZERO_PRESS;
  return ratioOneX + ((row - ratioOneRow) / (ratioZeroRow - ratioOneRow)) * (ratioZeroX - ratioOneX);
}

/** The stored id of a level at one ratio, or an error while the retracement holds no such level. */
function levelStyleIdOf(ratio: number): string {
  const row = (fibRetracementPlugin.styles ?? []).find(
    (style) => style.kind === 'level' && style.defaults.value === ratio,
  );
  if (row === undefined) {
    throw new Error(`the retracement holds no level at ${ratio}`);
  }
  return row.id;
}

/** The stored key one level's own text lives under. */
function levelTextKeyOf(ratio: number): string {
  return settingStyleKey(levelStyleIdOf(ratio), 'text');
}

/** The text the settings reader finds on one level, or undefined while the level is hidden. */
function storedLevelTextOf(settings: SettingValues, levelId: string): string | undefined {
  return readFibLevelSettings(settings).levels.find((level) => level.id === levelId)?.text;
}

/** The ratios the Style tab shows until the user hides one, read from the level rows the tool declares. */
function defaultRatios(): number[] {
  return (fibRetracementPlugin.styles ?? [])
    .flatMap((style) => (style.kind === 'level' && style.defaults.visible ? [style.defaults.value] : []))
    .sort((first, second) => first - second);
}

/** The row halfway between two neighbouring rows: the point furthest from a level in the gap between them. */
function middleRowOf(rows: readonly number[]): number {
  const ascending = [...rows].sort((first, second) => first - second);
  const gaps = ascending.slice(1).map((row, index) => row - ascending[index]);
  const widestGapIndex = gaps.indexOf(Math.max(...gaps));
  return (ascending[widestGapIndex] + ascending[widestGapIndex + 1]) / 2;
}

/** The row halfway between the two neighbouring default levels that stand furthest apart. */
function widestBandMiddleRow(): number {
  return middleRowOf(defaultRatios().map(levelRowOf));
}

/** The row halfway between the two neighbouring default levels inside the anchors, where the trend line runs. */
function trendBandMiddleRow(): number {
  return middleRowOf(defaultRatios().filter(isBetweenAnchors).map(levelRowOf));
}

/** Whether a ratio sits between the two anchors, which is where the retracement's trend line runs. */
function isBetweenAnchors(ratio: number): boolean {
  return ratio >= RATIO_AT_SECOND_ANCHOR && ratio <= RATIO_AT_FIRST_ANCHOR;
}

/** The stored switches that leave one ratio the only level the Style tab shows. */
function onlyRatioVisible(ratio: number): StoredSettings {
  const stored: Record<string, boolean> = {};
  for (const style of fibRetracementPlugin.styles ?? []) {
    if (style.kind !== 'level') {
      continue;
    }
    stored[settingStyleKey(style.id, 'visible')] = style.defaults.value === ratio;
  }
  return stored;
}

/** One retracement placed by its two presses, drawing and hit-testing with the settings a test stores. */
function placeRetracement(stored: StoredSettings = {}, host?: ChartToolHost): ChartTool {
  const tool = new fibRetracementPlugin.toolClass(host ?? createPreviewToolHost());
  for (const [x, y] of [RATIO_ONE_PRESS, RATIO_ZERO_PRESS]) {
    tool.pointerDown?.(x, y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
  tool.drawings?.setSettings(soleDrawingId(tool), resolveSettingValues(fibRetracementPlugin, stored));
  return tool;
}

/** One retracement placed, configured and selected, drawing through the host the test records on. */
function placeSelectedRetracement(stored: StoredSettings, host: ChartToolHost): PointDrawingTool {
  const tool = placeRetracement(stored, host) as PointDrawingTool;
  tool.drawings.select(soleDrawingId(tool));
  return tool;
}

/** A host that records the text edits the tool asks for and shares the rest with the preview host. */
function recordingHost(): { readonly host: ChartToolHost; readonly edits: ChartDrawingTextEditRequest[] } {
  const edits: ChartDrawingTextEditRequest[] = [];
  const host: ChartToolHost = {
    ...createPreviewToolHost(),
    requestTextEdit: (request) => {
      edits.push(request);
    },
  };
  return { host, edits };
}

/** A canvas context that records the text painted through it and ignores everything else. */
function recordingContext(paintedTexts: string[]): CanvasRenderingContext2D {
  const context = {
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    closePath: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    setLineDash: () => undefined,
    fillRect: () => undefined,
    arc: () => undefined,
    roundRect: () => undefined,
    measureText: (text: string) => ({ width: text.length * TEXT_CHAR_WIDTH_PX }),
    fillText: (text: string) => {
      paintedTexts.push(text);
    },
  };
  return context as unknown as CanvasRenderingContext2D;
}

/** A pane paint target that records every text the drawing writes, with the bitmap the line passes read. */
function recordingPaintTarget(paintedTexts: string[]): ChartDrawingPaintTarget {
  const context = recordingContext(paintedTexts);
  const bitmap = {
    verticalPixelRatio: 1,
    horizontalPixelRatio: 1,
    withContext: (paint: (ctx: CanvasRenderingContext2D) => void) => paint(context),
  };
  return { context, bitmap } as unknown as ChartDrawingPaintTarget;
}

/** The one retracement the tool holds, as the id it holds it under. */
function soleDrawingId(tool: ChartTool): string {
  const drawingIds = tool.drawings?.drawingIds() ?? [];
  if (drawingIds.length !== 1) {
    throw new Error(`The two presses placed ${drawingIds.length} retracements instead of one.`);
  }
  return drawingIds[0];
}

/** Whether the retracement takes a press at one pane point, through the placed drawing's hit test. */
function takesPressAt(tool: ChartTool, [x, y]: readonly [number, number]): boolean {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('The tool holds no drawings to hit-test.');
  }
  return drawings.hits(soleDrawingId(tool), x, y);
}

test('two presses place one Fib retracement', () => {
  const tool = placeRetracement();
  expect(tool.drawings?.drawingIds()).toHaveLength(1);
});

test('a press on the 0.5 level selects the retracement', () => {
  const tool = placeRetracement({ ...TREND_LINE_HIDDEN, ...BACKGROUND_HIDDEN });
  expect(defaultRatios()).toContain(HALF_RATIO);
  expect(takesPressAt(tool, [INSIDE_X, levelRowOf(HALF_RATIO)])).toBe(true);
});

test('a press inside a band between two levels selects the retracement', () => {
  const tool = placeRetracement(TREND_LINE_HIDDEN);
  expect(takesPressAt(tool, [INSIDE_X, widestBandMiddleRow()])).toBe(true);
});

test('a press on the trend line between two levels selects the retracement', () => {
  const tool = placeRetracement(BACKGROUND_HIDDEN);
  const row = trendBandMiddleRow();
  expect(takesPressAt(tool, [trendColumnAt(row), row])).toBe(true);
});

test('a hidden background leaves the gap between two levels unselected', () => {
  const tool = placeRetracement({ ...TREND_LINE_HIDDEN, ...BACKGROUND_HIDDEN });
  expect(takesPressAt(tool, [INSIDE_X, widestBandMiddleRow()])).toBe(false);
});

test('a press right of the retracement is missed until Extend right reaches there', () => {
  const rightOfSpan: readonly [number, number] = [RIGHT_OF_SPAN_X, levelRowOf(HALF_RATIO)];
  expect(takesPressAt(placeRetracement(), rightOfSpan)).toBe(false);
  expect(takesPressAt(placeRetracement({ [EXTEND_RIGHT_INPUT_ID]: true }), rightOfSpan)).toBe(true);
});

test('Reverse moves the 0.236 level onto the other anchor', () => {
  const asPlaced: readonly [number, number] = [INSIDE_X, levelRowOf(RETRACEMENT_RATIO)];
  const mirrored: readonly [number, number] = [INSIDE_X, levelRowOf(1 - RETRACEMENT_RATIO)];

  const tool = placeRetracement(SOLE_RETRACEMENT_RATIO);
  expect(takesPressAt(tool, asPlaced)).toBe(true);
  expect(takesPressAt(tool, mirrored)).toBe(false);

  const reversedTool = placeRetracement({ ...SOLE_RETRACEMENT_RATIO, [REVERSE_INPUT_ID]: true });
  expect(takesPressAt(reversedTool, mirrored)).toBe(true);
  expect(takesPressAt(reversedTool, asPlaced)).toBe(false);
});

test('the retracement level text starts on, centred and middle, with every level text blank', () => {
  const settings = readFibLevelSettings(resolveSettingValues(fibRetracementPlugin, {}));
  expect(settings.levelText).toEqual({ showText: true, hAlign: 'center', vAlign: 'middle' });
  expect(settings.levels).toHaveLength(11);
  expect(settings.levels.every((level) => level.text === '')).toBe(true);
});

test('the settings dialog stores a level text and the drawing keeps it after closing and opening', () => {
  const levelId = levelStyleIdOf(HALF_RATIO);
  const textKey = settingStyleKey(levelId, 'text');
  const stored = resolveSettingValues(fibRetracementPlugin, { [textKey]: HALF_LEVEL_TEXT });
  expect(stored[textKey]).toBe(HALF_LEVEL_TEXT);
  expect(storedLevelTextOf(stored, levelId)).toBe(HALF_LEVEL_TEXT);

  const reopened = resolveSettingValues(fibRetracementPlugin, stored);
  expect(reopened[textKey]).toBe(HALF_LEVEL_TEXT);
  expect(storedLevelTextOf(reopened, levelId)).toBe(HALF_LEVEL_TEXT);
});

test('hovering the 0.5 line of the selected retracement paints one cue', () => {
  withMeasuringDocument(() => {
    const { host } = recordingHost();
    const tool = placeSelectedRetracement({}, host);
    tool.pointerHover(INSIDE_X, levelRowOf(HALF_RATIO));
    const paintedTexts: string[] = [];
    tool.drawDrawing(recordingPaintTarget(paintedTexts), soleDrawingId(tool));
    expect(paintedTexts.filter((text) => text === ADD_TEXT_CUE)).toHaveLength(1);
  });
});

test('a press on the hovered level cue asks for level4.text and it is empty', () => {
  withMeasuringDocument(() => {
    const { host, edits } = recordingHost();
    const tool = placeSelectedRetracement({}, host);
    tool.pointerHover(INSIDE_X, levelRowOf(HALF_RATIO));
    expect(tool.pointerDown(MID_SPAN_X, levelRowOf(HALF_RATIO), 'editExistingDrawing')).toBe(true);
    expect(levelStyleIdOf(HALF_RATIO)).toBe('level4');
    expect(edits).toHaveLength(1);
    const [request] = edits;
    expect(request.textKey).toBe('level4.text');
    expect(request.currentText).toBe('');
  });
});

test('a press on a painted level text asks for that text', () => {
  withMeasuringDocument(() => {
    const { host, edits } = recordingHost();
    const tool = placeSelectedRetracement({ [levelTextKeyOf(HALF_RATIO)]: HALF_LEVEL_TEXT }, host);
    const paintedTexts: string[] = [];
    tool.drawDrawing(recordingPaintTarget(paintedTexts), soleDrawingId(tool));
    expect(paintedTexts).toContain(HALF_LEVEL_TEXT);
    expect(tool.pointerDown(MID_SPAN_X, levelRowOf(HALF_RATIO), 'editExistingDrawing')).toBe(true);
    expect(edits).toHaveLength(1);
    expect(edits[0].textKey).toBe(levelTextKeyOf(HALF_RATIO));
    expect(edits[0].currentText).toBe(HALF_LEVEL_TEXT);
  });
});

test('a press on a level text of an unselected retracement asks for no edit', () => {
  withMeasuringDocument(() => {
    const { host, edits } = recordingHost();
    const tool = placeRetracement({ [levelTextKeyOf(HALF_RATIO)]: HALF_LEVEL_TEXT }, host);
    expect(tool.pointerDown?.(MID_SPAN_X, levelRowOf(HALF_RATIO), 'editExistingDrawing')).toBe(false);
    expect(edits).toHaveLength(0);
  });
});

test('a press on a level text of a locked retracement asks for no edit', () => {
  withMeasuringDocument(() => {
    const { host, edits } = recordingHost();
    const tool = placeSelectedRetracement({ [levelTextKeyOf(HALF_RATIO)]: HALF_LEVEL_TEXT }, host);
    tool.drawings.setLocked(soleDrawingId(tool), true);
    expect(tool.pointerDown(MID_SPAN_X, levelRowOf(HALF_RATIO), 'editExistingDrawing')).toBe(false);
    expect(edits).toHaveLength(0);
  });
});

test('a press on a level of a retracement with Text off asks for no edit', () => {
  withMeasuringDocument(() => {
    const { host, edits } = recordingHost();
    const tool = placeSelectedRetracement(
      {
        [levelTextKeyOf(HALF_RATIO)]: HALF_LEVEL_TEXT,
        [settingStyleKey(SHOW_TEXT_STYLE_ID, 'visible')]: false,
      },
      host,
    );
    tool.pointerDown(MID_SPAN_X, levelRowOf(HALF_RATIO), 'editExistingDrawing');
    expect(edits).toHaveLength(0);
  });
});
