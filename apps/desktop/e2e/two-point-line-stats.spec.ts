import { expect, test } from '@playwright/test';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { TimeModel } from '../src/features/chart/engine/bars/timeModel';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type {
  ChartDrawingPaintTarget,
  ChartDrawTarget,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { infoLinePlugin } from '../src/features/tools/lines/infoLinePlugin';
import { drawInfoLineCard } from '../src/features/tools/lines/infoLineCard';
import {
  angleText,
  distanceText,
  durationText,
  percentText,
  priceChangeText,
  ticksText,
} from '../src/features/tools/lines/lineStats';
import { drawLineStatsCard } from '../src/features/tools/lines/lineStatsCard';
import { trendAnglePlugin } from '../src/features/tools/lines/trendAnglePlugin';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';
import { quoteDigits } from '../src/shared/format';
import { fakePane, newPaneCalls, type PaneCalls } from './helpers/fakePane';
import { createPreviewToolHost, expectEachPluginBuildsItsTool } from './helpers/fakeToolHost';
import {
  anchorAt,
  FIRST_POINT,
  inputOf,
  SECOND_POINT,
  settingsOf,
  STATS_TOOLS,
  trendLineSettingsOf,
  TWO_POINT_TOOLS,
  twoPointLineGeometryOf,
} from './helpers/twoPointLineFixtures';

/**
 * TradingView's Stats options on the lines that offer them: the trend line, the ray and the extended line with
 * every measure, the info line with them all on and its card centred and always shown, and the trend angle with
 * the four measures that leave the angle to its own arc. The card reads the info line's own formatters, so its
 * rows read exactly the way the info line's rows do, and a drawing saved before the options existed keeps the
 * meaning it was saved with. Pure Node, no browser.
 */

/** The nine Stats inputs, under the ids and titles TradingView gives them, in the order the dialog lists them. */
const STATS_IDS: ReadonlyArray<readonly [string, string]> = [
  ['showPriceRange', 'Price range'],
  ['showPercentPriceRange', 'Percent change'],
  ['showTicksPriceRange', 'Change in ticks'],
  ['showBarsRange', 'Bars range'],
  ['showDateTimeRange', 'Date/time range'],
  ['showDistance', 'Distance'],
  ['showAngle', 'Angle'],
  ['statsPosition', 'Stats position'],
  ['alwaysShowStats', 'Always show stats'],
];

/** The Stats values a card that stands past the right end and shows only while selected starts at. */
const SELECTED_ONLY_STATS: Readonly<Record<string, string | boolean>> = {
  showPriceRange: false,
  showPercentPriceRange: false,
  showTicksPriceRange: false,
  showBarsRange: false,
  showDateTimeRange: false,
  showDistance: false,
  showAngle: false,
  statsPosition: 'right',
  alwaysShowStats: false,
};

/** The Stats values the info line starts at: every measure on, its card centred over the line and always shown. */
const INFO_LINE_STATS: Readonly<Record<string, string | boolean>> = {
  showPriceRange: true,
  showPercentPriceRange: true,
  showTicksPriceRange: true,
  showBarsRange: true,
  showDateTimeRange: true,
  showDistance: true,
  showAngle: true,
  statsPosition: 'center',
  alwaysShowStats: true,
};

/** The Stats values the trend angle starts at: its four measures, off, the card past the right end when selected. */
const TREND_ANGLE_STATS: Readonly<Record<string, string | boolean>> = {
  showPriceRange: false,
  showPercentPriceRange: false,
  showTicksPriceRange: false,
  showBarsRange: false,
  statsPosition: 'right',
  alwaysShowStats: false,
};

/** The Stats position choices, in the order TradingView's drop-down lists them. */
const STATS_POSITION_CHOICES = [
  { value: 'left', title: 'Left' },
  { value: 'center', title: 'Center' },
  { value: 'right', title: 'Right' },
];

/** The group title the Stats options sit under in the drawing's dialog. */
const STATS_GROUP = 'Stats';

/** The measure ids an info line stored before TradingView's Stats options renamed them. */
const RENAMED_MEASURE_IDS = ['showPercentRange', 'showDateRange'];

/** Every measure switched on, which is the one card that carries all four rows. */
const EVERY_STAT_ON: SettingValues = {
  showPriceRange: true,
  showPercentPriceRange: true,
  showTicksPriceRange: true,
  showBarsRange: true,
  showDateTimeRange: true,
  showDistance: true,
  showAngle: true,
};

/** The prices the two anchors hold, and the change between them the card's first row reads. */
const FIRST_PRICE = 1.1005;
const SECOND_PRICE = 1.103;
const PRICE_CHANGE = SECOND_PRICE - FIRST_PRICE;

/** The quote the app has arrived at, whose five decimals make the fallback tick one price step. */
const QUOTE = { bid: '1.10000', ask: '1.10025' };
const QUOTE_DIGITS = quoteDigits(QUOTE.bid, QUOTE.ask);

/**
 * The tick size the host falls back to while it names no instrument tick: one unit of the quote's last
 * decimal.
 */
const QUOTE_TICK_SIZE = 10 ** -QUOTE_DIGITS;

/** The plot area the card is held inside, in pane CSS px. */
const PANE = { x: 0, y: 0, width: 800, height: 600 };

/** How far from the anchor its position names a card may stand before it stops reading as beside it. */
const CARD_ANCHOR_TOLERANCE = 40;

/** The bar the loaded history opens at, one bar's length, and how many bars it holds. */
const FIRST_BAR_SECONDS = 1_700_000_000;
const BAR_SECONDS = 3600;
const BAR_COUNT = 12;

/** The bars between the case's two anchors, and the instants those anchors sit on. */
const BARS_BETWEEN_ANCHORS = 4;
const FIRST_ANCHOR_MS = FIRST_BAR_SECONDS * 1000;
const SECOND_ANCHOR_MS = (FIRST_BAR_SECONDS + BARS_BETWEEN_ANCHORS * BAR_SECONDS) * 1000;

/** The id of the line a case stores, and the two whole minutes and prices its anchors hold. */
const STORED_LINE_ID = 'storedLine';
const STORED_FIRST_MS = 1_080_000;
const STORED_SECOND_MS = 1_200_000;
const STORED_FIRST_PRICE = 300;
const STORED_SECOND_PRICE = 250;
const STORED_PRICE_CHANGE = STORED_SECOND_PRICE - STORED_FIRST_PRICE;
const STORED_POINTS: readonly ChartDrawingPoint[] = [
  { timeMs: STORED_FIRST_MS, price: String(STORED_FIRST_PRICE) },
  { timeMs: STORED_SECOND_MS, price: String(STORED_SECOND_PRICE) },
];

/** The decimals a price reads with on a host whose quote has not arrived, which the preview host's has not. */
const UNQUOTED_PRICE_DIGITS = 2;

/** The x of the line's midpoint, halfway between its two anchors. */
const LINE_MIDDLE_X = (FIRST_POINT.x + SECOND_POINT.x) / 2;

/**
 * The row a card with all seven stats on opens with: the change and its percentage paired in parentheses,
 * then its ticks, joined the way the info line joins the same measures.
 */
function priceRowOfAllStats(): string {
  const change = priceChangeText(PRICE_CHANGE, QUOTE_DIGITS);
  const percent = percentText(PRICE_CHANGE, FIRST_PRICE);
  return `${change} (${percent}), ${ticksText(PRICE_CHANGE, QUOTE_TICK_SIZE)}`;
}

/** The loaded history every case shares: whole bars, so each anchor lands on a bar's own slot. */
const BAR_SERIES: TimeModel = {
  bars: barsOfHistory(),
  timeframe: 'H1',
  intervalSeconds: BAR_SECONDS,
  lastBar: () => undefined,
};

/** One flat bar on each bar slot of the history. */
function barsOfHistory(): RenderBar[] {
  const bars: RenderBar[] = [];
  for (let slot = 0; slot < BAR_COUNT; slot += 1) {
    const open = 1;
    bars.push({ time: FIRST_BAR_SECONDS + slot * BAR_SECONDS, open, high: open, low: open, close: open, volume: 0 });
  }
  return bars;
}

/** A host that answers what a card reads: the plot area, the bars, and the quote its ticks count in. */
function statsHost(): ChartToolHost {
  return {
    geometry: { viewport: () => ({ chartRect: PANE }) },
    barSeries: BAR_SERIES,
    currentMarket: { symbol: () => undefined, quote: () => QUOTE },
  } as unknown as ChartToolHost;
}

/** The drawing context a case paints through: both anchors placed, and the drawing shown as the case asks. */
function contextOf(settings: SettingValues, shown: 'selected' | 'quiet'): GeometricDrawingContext {
  return {
    host: statsHost(),
    drawingId: 'line-1',
    anchors: [anchorAt(FIRST_ANCHOR_MS, FIRST_PRICE), anchorAt(SECOND_ANCHOR_MS, SECOND_PRICE)],
    settings,
    selected: shown === 'selected',
    hovered: false,
    isPreview: false,
  };
}

/** A selected drawing painting the given values over the trend line's defaults. */
function selectedCase(overrides: SettingValues): GeometricDrawingContext {
  return contextOf(trendLineSettingsOf(overrides), 'selected');
}

/** The stats card one case paints through the shared card, and what that paint walked. */
function paintStats(context: GeometricDrawingContext): PaneCalls {
  const calls = newPaneCalls();
  const line = twoPointLineGeometryOf([FIRST_POINT, SECOND_POINT], context.settings);
  drawLineStatsCard(fakePane(calls), context, line);
  return calls;
}

/** The info line's own card, on a line of the case's settings, and what that paint walked. */
function paintInfoLineCard(context: GeometricDrawingContext): PaneCalls {
  const calls = newPaneCalls();
  const line = twoPointLineGeometryOf([FIRST_POINT, SECOND_POINT], context.settings);
  drawInfoLineCard(cardTarget(fakePane(calls)), context, line);
  return calls;
}

/** The plot area the preview host paints in, which is the pane a line stored for it clips itself to. */
const PREVIEW_PANE = { x: 0, y: 0, width: 600, height: 400 };

/** A paint target whose context is the fake pane and whose plot area is the one the paint clips to. */
function cardTarget(paint: CanvasRenderingContext2D): ChartDrawingPaintTarget {
  return {
    context: paint,
    viewport: { chartRect: PREVIEW_PANE } as ChartDrawTarget['viewport'],
    bitmap: {} as ChartDrawTarget['bitmap'],
  };
}

/** A tool of one plugin holding the stored line, which is what its upgrade and its paint both read. */
function toolWithStoredLine(plugin: ChartToolPlugin<string>, storedSettings: SettingValues): ChartTool {
  const tool = new plugin.toolClass(createPreviewToolHost());
  tool.drawings?.importRecords([
    { id: STORED_LINE_ID, locked: false, visible: true, settings: storedSettings, points: STORED_POINTS },
  ]);
  return tool;
}

/**
 * The calls one stored line's paint makes on the preview host, which places both of its anchors and prices,
 * with the drawing selected or left quiet.
 */
function paintedLine(
  plugin: ChartToolPlugin<string>,
  storedSettings: SettingValues,
  shown: 'selected' | 'quiet',
): PaneCalls {
  const calls = newPaneCalls();
  const tool = toolWithStoredLine(plugin, storedSettings);
  if (shown === 'selected') {
    tool.drawings?.select(STORED_LINE_ID);
  }
  tool.drawDrawing?.(cardTarget(fakePane(calls)), STORED_LINE_ID);
  return calls;
}

/** The settings a stored info line comes back with, after the tool's upgrade and the values' resolution. */
function exportedSettings(storedSettings: SettingValues): SettingValues {
  const [exported] = toolWithStoredLine(infoLinePlugin, storedSettings).drawings?.exportRecords() ?? [];
  if (exported === undefined) {
    throw new Error('The stored info line was not imported.');
  }
  return exported.settings;
}

/** The horizontal centre of the one card a case painted. */
function cardCentreXOf(calls: PaneCalls): number {
  const [x, , width] = cardBoxOf(calls);
  return x + width / 2;
}

/** The box the one card a case painted asked for: its left edge, its top edge, its width and its height. */
function cardBoxOf(calls: PaneCalls): readonly [number, number, number, number] {
  const box = calls.roundRect[0];
  if (box === undefined) {
    throw new Error('the case painted no stats card');
  }
  return box;
}

/** Checks that a plugin declares exactly these Stats values, each in the Stats group under its own title. */
function expectStatsInputs(plugin: ChartToolPlugin<string>, stats: Readonly<Record<string, string | boolean>>): void {
  for (const [id, title] of STATS_IDS) {
    const defaultValue = stats[id];
    if (defaultValue === undefined) {
      expect(inputOf(plugin, id)).toBeUndefined();
      continue;
    }
    expect(inputOf(plugin, id)).toMatchObject({ title, defaultValue, group: STATS_GROUP });
  }
}

test('the trend line, the ray and the extended line declare the nine Stats inputs with their defaults', () => {
  for (const plugin of STATS_TOOLS) {
    expectStatsInputs(plugin, SELECTED_ONLY_STATS);
  }
});

test('the Stats position choices are TradingView’s Left, Center and Right, right by default', () => {
  for (const plugin of STATS_TOOLS) {
    expect(inputOf(plugin, 'statsPosition')).toMatchObject({
      kind: 'enum',
      defaultValue: 'right',
      options: STATS_POSITION_CHOICES,
    });
  }
});

test('the Stats options sit in one group of the drawing’s dialog', () => {
  for (const plugin of [...STATS_TOOLS, infoLinePlugin, trendAnglePlugin]) {
    for (const { id, group } of plugin.inputs ?? []) {
      if (STATS_IDS.some(([statsId]) => statsId === id)) {
        expect(group).toBe(STATS_GROUP);
      }
    }
  }
});

test('the info line declares the nine Stats inputs, every measure on, centred and always shown', () => {
  expectStatsInputs(infoLinePlugin, INFO_LINE_STATS);
});

test('the info line declares the shared Text tab: fourteen pixels, centred along the line, written below it', () => {
  const values = resolveSettingValues(infoLinePlugin, undefined);

  expect(values).toMatchObject({
    text: '',
    fontSize: 14,
    textBold: false,
    textItalic: false,
    textVAlign: 'bottom',
    textHAlign: 'center',
  });
  expect(infoLinePlugin.toolbarStyle).toMatchObject({ textColorId: 'textColor', textInputId: 'text' });
});

test('the trend angle declares its own subset: no line ends, no date range, distance or angle', () => {
  const declaredIds = (trendAnglePlugin.inputs ?? []).map(({ id }) => id);

  expect(declaredIds).toEqual([
    'extendLeft',
    'extendRight',
    'showMiddlePoint',
    'showPriceLabels',
    'showPriceRange',
    'showPercentPriceRange',
    'showTicksPriceRange',
    'showBarsRange',
    'statsPosition',
    'alwaysShowStats',
  ]);
  for (const absentId of ['leftEnd', 'rightEnd', 'showDateTimeRange', 'showDistance', 'showAngle']) {
    expect(declaredIds).not.toContain(absentId);
  }
  expectStatsInputs(trendAnglePlugin, TREND_ANGLE_STATS);
});

test('every two-point line tool declares no setting key twice', () => {
  for (const plugin of [...TWO_POINT_TOOLS, trendAnglePlugin]) {
    expect(() => assertUniqueSettingKeys(plugin)).not.toThrow();
  }
});

test('a drawing saved before the Stats options existed resolves to them off, with the position right', () => {
  const values = resolveSettingValues(trendlinePlugin, { extendLeft: true, text: 'Breakout' });

  expect(values.extendLeft).toBe(true);
  expect(values.text).toBe('Breakout');
  for (const [id, defaultValue] of Object.entries(SELECTED_ONLY_STATS)) {
    expect(values[id]).toBe(defaultValue);
  }
});

test('an info line saved before the Stats options resolves to a centred card that shows always', () => {
  const settings = exportedSettings({ showDateRange: false });

  expect(settings.showDateTimeRange).toBe(false);
  expect(settings.statsPosition).toBe('center');
  expect(settings.alwaysShowStats).toBe(true);
});

test('an info line saved with an old measure id keeps an explicit false and turns a missing switch on', () => {
  const settings = exportedSettings({ showPercentRange: false });

  expect(settings.showPercentPriceRange).toBe(false);
  for (const keptId of [
    'showPriceRange',
    'showTicksPriceRange',
    'showBarsRange',
    'showDateTimeRange',
    'showDistance',
    'showAngle',
  ]) {
    expect(settings[keptId]).toBe(true);
  }
});

test('the measure ids an older info line stored are gone from the settings it exports', () => {
  const storedOldIds: SettingValues = { showPercentRange: true, showDateRange: true };
  const exportedIds = Object.keys(exportedSettings(storedOldIds));

  for (const renamedId of RENAMED_MEASURE_IDS) {
    expect(exportedIds).not.toContain(renamedId);
  }
});

test('an info line saved with the current ids passes through the upgrade unchanged', () => {
  const current: SettingValues = { showPercentPriceRange: false, statsPosition: 'left', alwaysShowStats: false };

  expect(exportedSettings(current)).toEqual(resolveSettingValues(infoLinePlugin, current));
});

test('a drawing saved before the Stats options existed paints no card at all', () => {
  const savedSettings = resolveSettingValues(trendlinePlugin, { extendLeft: true });
  const calls = paintStats(contextOf(savedSettings, 'selected'));

  expect(calls.fillText).toEqual([]);
  expect(calls.roundRect).toEqual([]);
});

test('every Stats tool builds its tool from the chart host', () => {
  expectEachPluginBuildsItsTool([...STATS_TOOLS, infoLinePlugin, trendAnglePlugin], createPreviewToolHost);
});

test('a selected drawing with only its price range on writes the price change alone', () => {
  const calls = paintStats(selectedCase({ showPriceRange: true }));

  expect(calls.fillText).toEqual([priceChangeText(PRICE_CHANGE, QUOTE_DIGITS)]);
  expect(calls.roundRect).toHaveLength(1);
});

test('an unselected drawing writes no stats while Always show stats is off', () => {
  const calls = paintStats(contextOf(trendLineSettingsOf({ showPriceRange: true }), 'quiet'));

  expect(calls.fillText).toEqual([]);
  expect(calls.roundRect).toEqual([]);
});

test('an unselected drawing writes its stats anyway while Always show stats is on', () => {
  const calls = paintStats(contextOf(trendLineSettingsOf({ showPriceRange: true, alwaysShowStats: true }), 'quiet'));

  expect(calls.fillText).toEqual([priceChangeText(PRICE_CHANGE, QUOTE_DIGITS)]);
});

test('a placement preview writes no stats, however the drawing is switched', () => {
  const preview: GeometricDrawingContext = {
    ...contextOf(trendLineSettingsOf({ showPriceRange: true, alwaysShowStats: true }), 'selected'),
    isPreview: true,
  };

  expect(paintStats(preview).fillText).toEqual([]);
});

test('the right position stands the card just past the anchor further right', () => {
  const [x] = cardBoxOf(paintStats(selectedCase({ showPriceRange: true })));

  expect(x).toBeGreaterThan(SECOND_POINT.x);
  expect(x - SECOND_POINT.x).toBeLessThanOrEqual(CARD_ANCHOR_TOLERANCE);
});

test('the left position stands the card just short of the anchor further left', () => {
  const [x, , width] = cardBoxOf(paintStats(selectedCase({ showPriceRange: true, statsPosition: 'left' })));
  const cardRight = x + width;

  expect(cardRight).toBeLessThan(FIRST_POINT.x);
  expect(FIRST_POINT.x - cardRight).toBeLessThanOrEqual(CARD_ANCHOR_TOLERANCE);
});

test('the center position centres the card on the line’s midpoint', () => {
  const calls = paintStats(selectedCase({ showPriceRange: true, statsPosition: 'center' }));

  expect(cardCentreXOf(calls)).toBeCloseTo(LINE_MIDDLE_X, 6);
});

test('all seven stats on writes the four rows in TradingView’s order', () => {
  const calls = paintStats(selectedCase(EVERY_STAT_ON));

  expect(calls.fillText).toEqual([
    priceRowOfAllStats(),
    `${BARS_BETWEEN_ANCHORS} bars (${durationText(SECOND_ANCHOR_MS - FIRST_ANCHOR_MS)})`,
    distanceText(FIRST_POINT, SECOND_POINT),
    angleText(FIRST_POINT, SECOND_POINT),
  ]);
});

test('an untouched info line paints its card while it is unselected, centred over its midpoint', () => {
  const calls = paintInfoLineCard(contextOf(settingsOf(infoLinePlugin), 'quiet'));

  expect(cardCentreXOf(calls)).toBeCloseTo(LINE_MIDDLE_X, 6);
});

test('an info line with Always show stats off writes its card only while it is selected', () => {
  const saved = { alwaysShowStats: false };
  const quiet = paintInfoLineCard(contextOf(settingsOf(infoLinePlugin, saved), 'quiet'));
  const selected = paintInfoLineCard(contextOf(settingsOf(infoLinePlugin, saved), 'selected'));

  expect(quiet.roundRect).toEqual([]);
  expect(selected.roundRect).toHaveLength(1);
});

test('a trend angle with its price range on paints its card only while it is selected', () => {
  const quiet = paintedLine(trendAnglePlugin, { showPriceRange: true }, 'quiet');
  const selected = paintedLine(trendAnglePlugin, { showPriceRange: true }, 'selected');

  expect(quiet.roundRect).toEqual([]);
  expect(selected.roundRect).toHaveLength(1);
  expect(selected.fillText).toContain(priceChangeText(STORED_PRICE_CHANGE, UNQUOTED_PRICE_DIGITS));
});
