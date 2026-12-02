import { expect, test } from '@playwright/test';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { TimeModel } from '../src/features/chart/engine/bars/timeModel';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { infoLinePlugin } from '../src/features/tools/lines/infoLinePlugin';
import {
  angleText,
  distanceText,
  durationText,
  percentText,
  pipsText,
  priceChangeText,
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
  STATS_TOOLS,
  trendLineSettingsOf,
  TWO_POINT_TOOLS,
  twoPointLineGeometryOf,
} from './helpers/twoPointLineFixtures';

/**
 * TradingView's Stats options on the three lines that span it — the trend line, the ray and the extended
 * line: which measures their card shows, where the card stands and whether it shows always. The card reads
 * the info line's own formatters, so its rows read exactly the way the info line's rows do. Pure Node, no
 * browser.
 */

/** The nine Stats inputs, under the ids, titles and defaults TradingView gives them. */
const STATS_OPTIONS: ReadonlyArray<readonly [string, string, string | boolean]> = [
  ['showPriceRange', 'Price range', false],
  ['showPercentPriceRange', 'Percent change', false],
  ['showPipsPriceRange', 'Change in pips', false],
  ['showBarsRange', 'Bars range', false],
  ['showDateTimeRange', 'Date/time range', false],
  ['showDistance', 'Distance', false],
  ['showAngle', 'Angle', false],
  ['statsPosition', 'Stats position', 'right'],
  ['alwaysShowStats', 'Always show stats', false],
];

/** The Stats position choices, in the order TradingView's drop-down lists them. */
const STATS_POSITION_CHOICES = [
  { value: 'left', title: 'Left' },
  { value: 'center', title: 'Center' },
  { value: 'right', title: 'Right' },
];

/** The group title the Stats options sit under in the drawing's dialog. */
const STATS_GROUP = 'Stats';

/** Every measure switched on, which is the one card that carries all four rows. */
const EVERY_STAT_ON: SettingValues = {
  showPriceRange: true,
  showPercentPriceRange: true,
  showPipsPriceRange: true,
  showBarsRange: true,
  showDateTimeRange: true,
  showDistance: true,
  showAngle: true,
};

/** The prices the two anchors hold, and the change between them the card's first row reads. */
const FIRST_PRICE = 1.1005;
const SECOND_PRICE = 1.103;
const PRICE_CHANGE = SECOND_PRICE - FIRST_PRICE;

/** The quote the app has arrived at, whose five decimals make a pip span ten price steps. */
const QUOTE = { bid: '1.10000', ask: '1.10025' };
const QUOTE_DIGITS = quoteDigits(QUOTE.bid, QUOTE.ask);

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

/**
 * The row a card with all seven stats on opens with: the change and its percentage paired in parentheses,
 * then its pips, joined the way the info line joins the same measures.
 */
function priceRowOfAllStats(): string {
  const change = priceChangeText(PRICE_CHANGE, QUOTE_DIGITS);
  const percent = percentText(PRICE_CHANGE, FIRST_PRICE);
  return `${change} (${percent}), ${pipsText(PRICE_CHANGE, QUOTE_DIGITS)}`;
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

/** A host that answers what a card reads: the plot area, the bars, and the quote its pips count in. */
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
    isPreview: false,
  };
}

/** A selected drawing painting the given values over the trend line's defaults. */
function selectedCase(overrides: SettingValues): GeometricDrawingContext {
  return contextOf(trendLineSettingsOf(overrides), 'selected');
}

/** The stats card one case paints, and what that paint walked. */
function paintStats(context: GeometricDrawingContext): PaneCalls {
  const calls = newPaneCalls();
  const line = twoPointLineGeometryOf([FIRST_POINT, SECOND_POINT], context.settings);
  drawLineStatsCard(fakePane(calls), context, line);
  return calls;
}

/** The box the one card a case painted asked for: its left edge, its top edge, its width and its height. */
function cardBoxOf(calls: PaneCalls): readonly [number, number, number, number] {
  const box = calls.roundRect[0];
  if (box === undefined) {
    throw new Error('the case painted no stats card');
  }
  return box;
}

test('the trend line, the ray and the extended line declare the nine Stats inputs with their defaults', () => {
  for (const plugin of STATS_TOOLS) {
    for (const [id, title, defaultValue] of STATS_OPTIONS) {
      expect(inputOf(plugin, id)).toMatchObject({ title, defaultValue });
    }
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
  for (const plugin of STATS_TOOLS) {
    for (const [id] of STATS_OPTIONS) {
      expect(inputOf(plugin, id)?.group).toBe(STATS_GROUP);
    }
  }
});

test('the trend angle declares none of the nine Stats inputs', () => {
  const declaredIds = (trendAnglePlugin.inputs ?? []).map(({ id }) => id);
  const statsIds = declaredIds.filter((id) => STATS_OPTIONS.some(([statsId]) => statsId === id));

  expect(statsIds).toEqual([]);
});

test('the info line keeps its own measure switches, outside the Stats group of the other lines', () => {
  const inputs = infoLinePlugin.inputs ?? [];
  const declaredIds = inputs.map(({ id }) => id);

  // The info line's switches are its own: same ids as TradingView's Stats measures, but none of the
  // card placement the stats lines offer, and no input sitting in their group.
  expect(declaredIds).toContain('showPriceRange');
  expect(declaredIds).not.toContain('statsPosition');
  expect(declaredIds).not.toContain('alwaysShowStats');
  expect(inputs.filter(({ group }) => group === STATS_GROUP)).toEqual([]);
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
  expect(values.statsPosition).toBe('right');
  expect(values.alwaysShowStats).toBe(false);
  for (const [id, , defaultValue] of STATS_OPTIONS) {
    expect(values[id]).toBe(defaultValue);
  }
});

test('a drawing saved before the Stats options existed paints no card at all', () => {
  const savedSettings = resolveSettingValues(trendlinePlugin, { extendLeft: true });
  const calls = paintStats(contextOf(savedSettings, 'selected'));

  expect(calls.fillText).toEqual([]);
  expect(calls.roundRect).toEqual([]);
});

test('every Stats tool builds its tool from the chart host', () => {
  expectEachPluginBuildsItsTool(STATS_TOOLS, createPreviewToolHost);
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
  const [x, , width] = cardBoxOf(paintStats(selectedCase({ showPriceRange: true, statsPosition: 'center' })));
  const middleX = (FIRST_POINT.x + SECOND_POINT.x) / 2;

  expect(x + width / 2).toBeCloseTo(middleX, 6);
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
