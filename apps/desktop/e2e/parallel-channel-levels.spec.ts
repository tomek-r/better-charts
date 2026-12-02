import { expect, test } from '@playwright/test';
import type { ChartDrawingPoint, ChartToolDrawingRecord } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import type { ChartDrawTarget, ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { parallelChannelPlugin } from '../src/features/tools/channels/parallelChannelPlugin';
import type { PaneSegment } from '../src/features/tools/geometry/lineGeometry';
import { STYLED_DASHED_LINE_PATTERN } from '../src/shared/canvas/dashPatterns';
import { fakePane, newPaneCalls, type PaneCalls } from './helpers/fakePane';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The parallel channel's seven levels, as TradingView offers them: the coefficients the Style tab edits, the
 * edges and the middle line they draw on the pane, and the channel a record saved before the levels becomes.
 * Pure Node, no browser.
 */

/** One level of the channel as it starts: the coefficient it sits at and the line it is drawn in. */
interface LevelDefaults {
  readonly coefficient: number;
  readonly visible: boolean;
  readonly width: number;
  readonly style: string;
}

/** The seven levels as TradingView lists them: a quarter either side of the band, only the edges and middle shown. */
const LEVEL_DEFAULTS: readonly LevelDefaults[] = [
  { coefficient: -0.25, visible: false, width: 1, style: 'solid' },
  { coefficient: 0, visible: true, width: 2, style: 'solid' },
  { coefficient: 0.25, visible: false, width: 1, style: 'solid' },
  { coefficient: 0.5, visible: true, width: 1, style: 'dashed' },
  { coefficient: 0.75, visible: false, width: 1, style: 'solid' },
  { coefficient: 1, visible: true, width: 2, style: 'solid' },
  { coefficient: 1.25, visible: false, width: 1, style: 'solid' },
];

/** The three presses that place a channel: (1080 s, 300), (1200 s, 300) and (1080 s, 250), in pane CSS px. */
const CHANNEL_PRESSES: ReadonlyArray<readonly [number, number]> = [
  [20, 100],
  [60, 100],
  [20, 150],
];

/** The three anchors of a channel the app stored: the same points, as a record holds them. */
const STORED_POINTS: readonly ChartDrawingPoint[] = [
  { timeMs: 1_080_000, price: '300' },
  { timeMs: 1_200_000, price: '300' },
  { timeMs: 1_080_000, price: '250' },
];

test('the channel starts with the seven levels TradingView offers, the two edges and the middle shown', () => {
  const values = resolveSettingValues(parallelChannelPlugin, undefined);

  LEVEL_DEFAULTS.forEach(({ coefficient, visible, width, style }, index) => {
    const id = `level${index + 1}`;

    expect(values[settingStyleKey(id, 'value')]).toBe(coefficient);
    expect(values[settingStyleKey(id, 'color')]).toBe('#2962ff');
    expect(values[settingStyleKey(id, 'visible')]).toBe(visible);
    expect(values[settingStyleKey(id, 'width')]).toBe(width);
    expect(values[settingStyleKey(id, 'style')]).toBe(style);
  });
});

test('the channel declares its levels and its band instead of an edge and a midline', () => {
  expect(parallelChannelPlugin.styles?.map(({ id }) => id)).toEqual([
    'level1',
    'level2',
    'level3',
    'level4',
    'level5',
    'level6',
    'level7',
    'fill',
  ]);
  expect(parallelChannelPlugin.inputs?.map(({ id }) => id)).not.toContain('showMidline');
  expect(parallelChannelPlugin.toolbarStyle).toMatchObject({ lineStyleId: 'level2', fillColorId: 'fill' });
  expect(() => assertUniqueSettingKeys(parallelChannelPlugin)).not.toThrow();
});

test('a level may sit below the first edge, so its coefficient takes a negative number', () => {
  const values = resolveSettingValues(parallelChannelPlugin, { [settingStyleKey('level1', 'value')]: -0.5 });

  expect(values[settingStyleKey('level1', 'value')]).toBe(-0.5);
});

test('the 0 level draws the first edge, the 1 level the second, and the half level a dashed line between them', () => {
  const calls = paintPlacedChannel(placeChannel());

  expect(strokedSegments(calls)).toEqual([
    { x1: 20, y1: 100, x2: 60, y2: 100 },
    { x1: 20, y1: 125, x2: 60, y2: 125 },
    { x1: 20, y1: 150, x2: 60, y2: 150 },
  ]);
  expect(calls.lineDashAtStroke).toEqual([[], [...STYLED_DASHED_LINE_PATTERN], []]);
});

test('a level the settings show strokes its own line at its own coefficient', () => {
  const tool = placeChannel();
  const shownQuarter = resolveSettingValues(parallelChannelPlugin, { [settingStyleKey('level3', 'visible')]: true });
  tool.drawings?.setSettings(soleDrawingId(tool), shownQuarter);

  expect(strokedSegments(paintPlacedChannel(tool))).toEqual([
    { x1: 20, y1: 100, x2: 60, y2: 100 },
    { x1: 20, y1: 112.5, x2: 60, y2: 112.5 },
    { x1: 20, y1: 125, x2: 60, y2: 125 },
    { x1: 20, y1: 150, x2: 60, y2: 150 },
  ]);
});

test('a channel saved with an edge and a midline draws them at the levels 0, 0.5 and 1', () => {
  const settings = exportedSettings({ 'edge.color': '#ff0000', showMidline: false, 'midline.visible': true });

  expect(settings[settingStyleKey('level2', 'color')]).toBe('#ff0000');
  expect(settings[settingStyleKey('level6', 'color')]).toBe('#ff0000');
  expect(settings[settingStyleKey('level4', 'style')]).toBe('dashed');
  expect(settings[settingStyleKey('level4', 'visible')]).toBe(false);
});

test('a saved midline shows the half level only while its own box and Show Midline were both on', () => {
  const shown = exportedSettings({ 'midline.visible': true, showMidline: true });
  const hidden = exportedSettings({ 'midline.visible': false, showMidline: true });

  expect(shown[settingStyleKey('level4', 'visible')]).toBe(true);
  expect(hidden[settingStyleKey('level4', 'visible')]).toBe(false);
});

test('a switch the old channel never stored counts as on, as both defaulted to on', () => {
  const midlineSwitchedOff = exportedSettings({ showMidline: false });
  const boxOnlyOff = exportedSettings({ 'midline.visible': false });

  expect(midlineSwitchedOff[settingStyleKey('level4', 'visible')]).toBe(false);
  expect(boxOnlyOff[settingStyleKey('level4', 'visible')]).toBe(false);
});

test('a channel saved with levels already passes through the upgrade unchanged', () => {
  const current: SettingValues = {
    [settingStyleKey('level1', 'value')]: -0.5,
    [settingStyleKey('level2', 'color')]: '#ff0000',
    [settingStyleKey('level4', 'visible')]: false,
  };

  expect(exportedSettings(current)).toEqual(resolveSettingValues(parallelChannelPlugin, current));
});

/** One channel placed by its three presses, on the host that maps a pointer to a time and a price. */
function placeChannel(): ChartTool {
  const tool = new parallelChannelPlugin.toolClass(createPreviewToolHost());
  for (const [x, y] of CHANNEL_PRESSES) {
    tool.pointerDown?.(x, y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
  return tool;
}

/** The id the tool holds the one channel it placed under. */
function soleDrawingId(tool: ChartTool): string {
  const [drawingId] = tool.drawings?.drawingIds() ?? [];
  if (drawingId === undefined) {
    throw new Error('The three presses placed no channel.');
  }
  return drawingId;
}

/** The pane painting of the one committed channel, as the fake pane recorded it. */
function paintPlacedChannel(tool: ChartTool): PaneCalls {
  const calls = newPaneCalls();
  const target = {
    context: fakePane(calls),
    layer: { surface: 'pane', depth: 'belowTradingOverlays' },
    isDark: false,
    pixelRatio: 1,
  } as unknown as ChartDrawTarget;

  tool.drawDrawing?.(target, soleDrawingId(tool));
  return calls;
}

/** The segment each stroke ran, from the path the fake pane recorded: a stroke names the end of its own pair. */
function strokedSegments(calls: PaneCalls): PaneSegment[] {
  return calls.strokes.map((stroke) => {
    const [x1, y1] = calls.moveTo[Number(stroke.moveTo) - 1];
    const [x2, y2] = calls.lineTo[Number(stroke.lineTo) - 1];
    return { x1, y1, x2, y2 };
  });
}

/** The settings a stored channel comes back with, after the tool's upgrade and the values' resolution. */
function exportedSettings(storedSettings: SettingValues): SettingValues {
  const tool = new parallelChannelPlugin.toolClass(createPreviewToolHost());
  const record: ChartToolDrawingRecord = {
    id: 'storedChannel',
    locked: false,
    visible: true,
    settings: storedSettings,
    points: STORED_POINTS,
  };

  tool.drawings?.importRecords([record]);
  const [exported] = tool.drawings?.exportRecords() ?? [];
  if (exported === undefined) {
    throw new Error('The stored channel was not imported.');
  }
  return exported.settings;
}
