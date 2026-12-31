import { expect, test } from '@playwright/test';

import {
  BAR_STYLE_GROUPS,
  BAR_STYLES,
  barStyleLabel,
  isBarStyle,
} from '../src/features/chart/engine/barStyle/barStyles';
import { BAR_STYLE_SETTINGS } from '../src/features/chart/chartSettings/barStyleSettings';
import { CANVAS_SETTINGS, canvasFields } from '../src/features/chart/chartSettings/canvasSettings';
import {
  DEFAULT_CHART_SETTINGS,
  chartSettingsOverrides,
  readChartSettingsLayer,
  resolveChartSettings,
  withCanvasValue,
  withChartPrice,
  withScalesValue,
  withSettingValue,
  withTimeZone,
  withTradingValue,
} from '../src/features/chart/chartSettings/chartSettings';
import { candlesFollowLast, priceBasisOf } from '../src/features/chart/chartSettings/chartPrice';
import { SCALES_SETTINGS, scalesFields } from '../src/features/chart/chartSettings/scalesSettings';
import type { QuoteLinesValue, SizedLineValue } from '../src/features/chart/chartSettings/settingFields';
import { EXCHANGE_TIME_ZONE } from '../src/features/chart/timeZone/chartTimeZones';
import { formatPnlByUnit } from '../src/features/chart/engine/trading/moneyLabels';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from '../src/features/chart/engine/trading/tradingDisplayOptions';
import { DEFAULT_CHART_APPEARANCE } from '../src/features/chart/engine/surface/chartAppearance';
import { tradingDisplayOptionsOf } from '../src/features/chart/chartSettings/tradingAppearanceSetting';
import { TRADING_SETTINGS, tradingFields } from '../src/features/chart/chartSettings/tradingSettings';
import { volumeFootprintAppearance } from '../src/features/chart/chartSettings/volumeFootprintAppearanceSetting';
import {
  SUMMARY_TABLE_KEY,
  VOLUME_FOOTPRINT_FIELDS,
  tableRowKey,
} from '../src/features/chart/chartSettings/volumeFootprintSettings';
import { FOOTPRINT_TABLE_ROWS } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintTableRows';
import { MINUS_SIGN } from '../src/shared/format';
import { palette } from '../src/shared/theme/palette';

test('resolving no layers gives the built-in default settings', () => {
  const resolved = resolveChartSettings([]);

  expect(resolved).toEqual(DEFAULT_CHART_SETTINGS);
  expect(resolved.barStyle).toBe('candles');
  expect(resolved.timeZone).toBe(EXCHANGE_TIME_ZONE);
  expect(resolved.barStyles.candles.body).toEqual({ visible: true, up: '#26a69a', down: '#f7525f' });
  expect(resolved.barStyles.candles.borders).toEqual({
    visible: false,
    up: '#26a69a',
    down: '#f7525f',
  });
});

test('a chart override wins per field over the template it starts from', () => {
  const templateLayer = readChartSettingsLayer({
    barStyle: 'line',
    barStyles: {
      candles: {
        colorByPreviousClose: true,
        wick: { visible: false, up: '#26a69a', down: '#f7525f' },
      },
    },
  });
  const overrideLayer = readChartSettingsLayer({
    timeZone: 'UTC',
    barStyles: { candles: { wick: { visible: true, up: '#26a69a', down: '#f7525f' } } },
  });

  const resolved = resolveChartSettings([templateLayer, overrideLayer]);

  expect(resolved.barStyle).toBe('line');
  expect(resolved.timeZone).toBe('UTC');
  expect(resolved.barStyles.candles.wick).toEqual({
    visible: true,
    up: '#26a69a',
    down: '#f7525f',
  });
  expect(resolved.barStyles.candles.colorByPreviousClose).toBe(true);
  expect(resolved.barStyles.candles.body).toEqual(DEFAULT_CHART_SETTINGS.barStyles.candles.body);
});

test('a stored layer keeps the fields it can read and drops the rest', () => {
  const layer = readChartSettingsLayer({
    // A style no version of the model reads: not a bar style now, and not one a later build adds either.
    barStyle: 'notABarStyle',
    timeZone: 'Mars/Olympus',
    barStyles: {
      candles: {
        colorByPreviousClose: true,
        unknownField: 3,
        wick: { visible: true, up: 'nope', down: '#f7525f' },
        body: { visible: true, up: '#26a69a' },
      },
      line: { lineWidth: 7 },
      lineWithMarkers: { lineWidth: 4 },
      area: { lineWidth: 1.5 },
      baseline: { baseLevel: 101 },
      stepLine: { priceSource: 'median' },
      mystery: { lineWidth: 2 },
    },
  });

  expect(layer).toEqual({
    barStyles: {
      candles: { colorByPreviousClose: true },
      lineWithMarkers: { lineWidth: 4 },
    },
  });
});

test('a stored layer that is not an object reads as no layer', () => {
  for (const raw of ['x', null, [], 42]) {
    expect(readChartSettingsLayer(raw)).toEqual({});
  }
});

test('settings equal to the defaults have no overrides', () => {
  expect(chartSettingsOverrides(DEFAULT_CHART_SETTINGS, DEFAULT_CHART_SETTINGS)).toEqual({});
});

test('an edit and a time zone change round-trip through one sparse layer', () => {
  const hiddenWick = { visible: false, up: '#26a69a', down: '#f7525f' };
  const edited = withTimeZone(withSettingValue(DEFAULT_CHART_SETTINGS, 'candles', 'wick', hiddenWick), 'UTC');

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({
    timeZone: 'UTC',
    barStyles: { candles: { wick: { visible: false, up: '#26a69a', down: '#f7525f' } } },
  });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

test('a chart follows MT5 chart mode for its tick-built intervals until told otherwise', () => {
  expect(DEFAULT_CHART_SETTINGS.chartPrice).toBe('mt5');
});

test('a stored chart price resolves to the price the chart builds its tick intervals from', () => {
  const layer = readChartSettingsLayer({ chartPrice: 'last' });

  expect(layer).toEqual({ chartPrice: 'last' });
  expect(resolveChartSettings([layer]).chartPrice).toBe('last');
});

test('a stored chart price this build cannot build from reads as nothing', () => {
  for (const chartPrice of ['mid', 'LAST', 1, null]) {
    expect(readChartSettingsLayer({ chartPrice })).toEqual({});
  }
});

test('a chart price edit stores that price and nothing else', () => {
  const edited = withChartPrice(DEFAULT_CHART_SETTINGS, 'bid');

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ chartPrice: 'bid' });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

test("following MT5 names no price basis, so the host reads the symbol's chart mode", () => {
  expect(priceBasisOf('mt5')).toBeNull();
  expect(priceBasisOf('bid')).toBe('bid');
  expect(priceBasisOf('last')).toBe('last');
});

/** Ten-tick bars, which this app builds from the symbol's raw ticks rather than MT5. */
const TICKS = 'T10';

test('candles follow the last trade only where the chart builds them from it', () => {
  expect(candlesFollowLast('mt5', 'M1', 'last')).toBe(true);
  expect(candlesFollowLast('mt5', 'M1', 'bid')).toBe(false);
  expect(candlesFollowLast('mt5', 'M1', undefined)).toBe(false);
  // A regular timeframe comes from MT5 already built, so a pinned price never reaches its candles.
  expect(candlesFollowLast('bid', 'M1', 'last')).toBe(true);
  expect(candlesFollowLast('last', 'M1', 'bid')).toBe(false);
  expect(candlesFollowLast('last', TICKS, 'bid')).toBe(true);
  expect(candlesFollowLast('bid', TICKS, 'last')).toBe(false);
  expect(candlesFollowLast('mt5', TICKS, 'last')).toBe(true);
});

test('every bar style declares at least one field with unique keys', () => {
  for (const style of BAR_STYLES) {
    const section = BAR_STYLE_SETTINGS[style];
    const keys = section.fields.map((field) => field.key);

    expect(section.title).toBe(barStyleLabel(style));
    expect(section.fields.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  }
});

test('the dialog groups list every bar style exactly once', () => {
  const groupedStyles = BAR_STYLE_GROUPS.flat().map((option) => option.style);

  expect(groupedStyles.sort()).toEqual([...BAR_STYLES].sort());
  expect(isBarStyle('candles')).toBe(true);
  expect(isBarStyle('renko')).toBe(true);
  expect(isBarStyle('lineBreak')).toBe(true);
  expect(isBarStyle('kagi')).toBe(true);
});

/** The rows a footprint summary table writes while the settings leave them at their default. */
const DEFAULT_SUMMARY_ROWS = ['volume', 'volumeChange', 'buy', 'sell', 'delta', 'deltaShare'];

test('a footprint summary table starts off with its six default rows', () => {
  const table = volumeFootprintAppearance({}).summaryTable;

  expect(table).toEqual({ visible: false, rows: DEFAULT_SUMMARY_ROWS });
});

test('ticking Session CVD adds its row after the default rows', () => {
  const table = volumeFootprintAppearance({ summaryTable: true, tableSessionDelta: true }).summaryTable;

  expect(table.rows).toEqual([...DEFAULT_SUMMARY_ROWS, 'sessionDelta']);
});

test('ticking Session CVD and POC while unticking Volume keeps the rows in the table order', () => {
  const table = volumeFootprintAppearance({
    summaryTable: true,
    tableVolume: false,
    tableSessionDelta: true,
    tablePoc: true,
  }).summaryTable;

  expect(table.rows).toEqual(['volumeChange', 'buy', 'sell', 'delta', 'deltaShare', 'sessionDelta', 'poc']);
});

test('a footprint summary table value that is no boolean keeps its default', () => {
  const table = volumeFootprintAppearance({
    summaryTable: 'yes',
    tableVolume: 'no',
    tableSessionDelta: 'no',
  }).summaryTable;

  expect(table.visible).toBe(false);
  expect(table.rows).toEqual(DEFAULT_SUMMARY_ROWS);
});

test('the footprint summary table row fields show only while the table is on', () => {
  const fields = new Map(VOLUME_FOOTPRINT_FIELDS.map((field) => [field.key, field] as const));

  for (const row of FOOTPRINT_TABLE_ROWS) {
    expect(fields.get(tableRowKey(row))?.visibleWhen).toEqual({ key: SUMMARY_TABLE_KEY, values: [true] });
  }
});

/** The chart's default appearance, keyed by the canvas field that sets each part of it. */
const CANVAS_DEFAULTS: Readonly<Record<string, unknown>> = {
  background: DEFAULT_CHART_APPEARANCE.background,
  verticalGrid: DEFAULT_CHART_APPEARANCE.verticalGrid,
  horizontalGrid: DEFAULT_CHART_APPEARANCE.horizontalGrid,
  crosshair: DEFAULT_CHART_APPEARANCE.crosshair,
  scaleText: DEFAULT_CHART_APPEARANCE.scaleText,
  scaleLines: DEFAULT_CHART_APPEARANCE.scaleLines,
  topMargin: DEFAULT_CHART_APPEARANCE.topMarginPercent,
  bottomMargin: DEFAULT_CHART_APPEARANCE.bottomMarginPercent,
  rightMargin: DEFAULT_CHART_APPEARANCE.rightMarginBars,
};

test('every canvas field defaults to the way the chart looks today', () => {
  expect(DEFAULT_CHART_SETTINGS.canvas).toEqual(CANVAS_DEFAULTS);
  for (const field of canvasFields()) {
    expect(field.defaultValue).toEqual(CANVAS_DEFAULTS[field.key]);
  }
});

test('the canvas settings are drawn in the three sections the dialog lists, in order', () => {
  expect(CANVAS_SETTINGS.map((section) => section.title)).toEqual(['Chart basic styles', 'Scales', 'Margins']);
  expect(canvasFields().map((field) => field.key)).toEqual(Object.keys(CANVAS_DEFAULTS));
});

test('a chart canvas override wins per field over the template it starts from', () => {
  // The crosshair is stored the way a build before the width existed stored it: two keys, no width.
  const templateLayer = readChartSettingsLayer({
    canvas: { topMargin: 20, crosshair: { color: palette.info, style: 'dashed' } },
  });
  const overrideLayer = readChartSettingsLayer({ canvas: { topMargin: 30, rightMargin: 12 } });

  const resolved = resolveChartSettings([templateLayer, overrideLayer]);

  expect(resolved.canvas.topMargin).toBe(30);
  expect(resolved.canvas.rightMargin).toBe(12);
  expect(resolved.canvas.crosshair).toEqual({ color: palette.info, style: 'dashed', width: 1 });
  expect(resolved.canvas.bottomMargin).toBe(18);
  expect(resolved.canvas.background).toEqual(CANVAS_DEFAULTS.background);
});

test('a stored canvas layer keeps the fields it can read and drops the rest', () => {
  const layer = readChartSettingsLayer({
    canvas: {
      background: { mode: 'radial', color: palette.overlay, bottomColor: palette.overlay },
      verticalGrid: { visible: false, color: 'nope', style: 'solid' },
      horizontalGrid: { visible: false, color: palette.borderSubtle, style: 'solid' },
      crosshair: { color: palette.textLabel, style: 'wavy' },
      scaleText: { color: palette.mutedStrong, fontSize: 9 },
      rightMargin: 51,
      topMargin: 20,
      unknownField: 3,
    },
  });

  expect(layer).toEqual({
    canvas: { horizontalGrid: { visible: false, color: palette.borderSubtle, style: 'solid' }, topMargin: 20 },
  });
});

test('a stored layer whose margins leave the bars no height drops its canvas settings', () => {
  const layer = readChartSettingsLayer({ timeZone: 'UTC', canvas: { topMargin: 60, bottomMargin: 40 } });

  expect(layer).toEqual({ timeZone: 'UTC' });
});

test('a canvas edit round-trips through one sparse layer', () => {
  const edited = withCanvasValue(DEFAULT_CHART_SETTINGS, 'rightMargin', 3);

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ canvas: { rightMargin: 3 } });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

test('the crosshair is the one canvas line whose thickness the settings set', () => {
  const kindByKey = new Map(canvasFields().map((field) => [field.key, field.kind]));

  expect(kindByKey.get('crosshair')).toBe('sizedLine');
  expect(kindByKey.get('verticalGrid')).toBe('toggledLine');
  expect(kindByKey.get('horizontalGrid')).toBe('toggledLine');
});

test('a crosshair stored before it had a width keeps its colour and dash, one pixel wide', () => {
  const layer = readChartSettingsLayer({ canvas: { crosshair: { color: palette.info, style: 'dashed' } } });

  expect(layer).toEqual({ canvas: { crosshair: { color: palette.info, style: 'dashed', width: 1 } } });
});

test('a stored crosshair whose width is not one of the four is dropped', () => {
  for (const width of [5, 1.5, 0]) {
    const layer = readChartSettingsLayer({
      canvas: { crosshair: { color: palette.textLabel, style: 'solid', width } },
    });

    expect(layer).toEqual({});
  }
});

test('a crosshair thickness edit round-trips through one sparse layer', () => {
  const crosshair: SizedLineValue = { color: palette.textLabel, style: 'solid', width: 2 };
  const edited = withCanvasValue(DEFAULT_CHART_SETTINGS, 'crosshair', crosshair);

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ canvas: { crosshair } });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

/** How the chart's scales and lines behave today, which is what every scales field defaults to. */
const SCALES_DEFAULTS: Readonly<Record<string, unknown>> = {
  scaleModeButtons: 'mouseOver',
  countdown: true,
  bidAsk: { mode: 'lineAndLabel', bid: palette.down, ask: palette.up },
  lastPrice: 'followMt5',
  lastPriceColor: palette.textTertiary,
  dayOfWeek: true,
  dateFormat: 'dayMonthYear',
  hourFormat: 'h24',
  priceScaleMode: 'regular',
  invertScale: false,
  symbolNameLabel: false,
};

/** The bid and ask with nothing drawn of them, as the dialog's Hidden option writes them. */
const HIDDEN_QUOTES: QuoteLinesValue = { mode: 'hidden', bid: palette.down, ask: palette.up };

test('every scales field defaults to the way the chart behaves today', () => {
  expect(DEFAULT_CHART_SETTINGS.scales).toEqual(SCALES_DEFAULTS);
  for (const field of scalesFields()) {
    expect(field.defaultValue).toEqual(SCALES_DEFAULTS[field.key]);
  }
});

test('the scales settings are drawn in the three sections the dialog lists, in order', () => {
  expect(SCALES_SETTINGS.map((section) => section.title)).toEqual([
    'Price scale',
    'Price labels & lines',
    'Time scale',
  ]);
  expect(scalesFields().map((field) => field.key)).toEqual(Object.keys(SCALES_DEFAULTS));
});

test('a chart scales override wins per field over the template it starts from', () => {
  const templateLayer = readChartSettingsLayer({
    scales: { scaleModeButtons: 'always', countdown: false, dateFormat: 'iso', hourFormat: 'h12' },
  });
  const overrideLayer = readChartSettingsLayer({ scales: { countdown: true, hourFormat: 'h24', dayOfWeek: true } });

  const resolved = resolveChartSettings([templateLayer, overrideLayer]);

  expect(resolved.scales).toEqual({
    scaleModeButtons: 'always',
    countdown: true,
    bidAsk: SCALES_DEFAULTS.bidAsk,
    lastPrice: SCALES_DEFAULTS.lastPrice,
    lastPriceColor: SCALES_DEFAULTS.lastPriceColor,
    dayOfWeek: true,
    dateFormat: 'iso',
    hourFormat: 'h24',
    priceScaleMode: 'regular',
    invertScale: false,
    symbolNameLabel: false,
  });
});

test('a stored scales layer keeps the fields it can read and drops the rest', () => {
  const layer = readChartSettingsLayer({
    scales: {
      scaleModeButtons: 'sometimes',
      countdown: false,
      bidAsk: { mode: 'blink', bid: palette.down, ask: palette.up },
      lastPrice: 'sometimes',
      lastPriceColor: 'nope',
      dayOfWeek: true,
      dateFormat: 'julian',
      hourFormat: 'h36',
      priceScaleMode: 'sometimes',
      invertScale: 'yes',
      symbolNameLabel: 1,
      unknownField: 3,
    },
  });

  expect(layer).toEqual({ scales: { countdown: false, dayOfWeek: true } });
});

/** The four drawings a stored last price mode can name, each read back as it was stored. */
const LAST_PRICE_DRAWINGS = ['lineAndLabel', 'line', 'label', 'hidden'];

test('a stored last price mode older versions wrote reads as the drawing it now names', () => {
  const readLastPrice = (lastPrice: string): unknown => readChartSettingsLayer({ scales: { lastPrice } });

  expect(readLastPrice('always')).toEqual({ scales: { lastPrice: 'lineAndLabel' } });
  for (const drawing of LAST_PRICE_DRAWINGS) {
    expect(readLastPrice(drawing)).toEqual({ scales: { lastPrice: drawing } });
  }
  expect(readLastPrice('constructor')).toEqual({});
});

test('a stored bid and ask whose colour is not a colour is dropped whole', () => {
  const layer = readChartSettingsLayer({ scales: { bidAsk: { mode: 'line', bid: 'nope', ask: palette.up } } });

  expect(layer).toEqual({});
});

test('a scales edit round-trips through one sparse layer', () => {
  const edited = withScalesValue(DEFAULT_CHART_SETTINGS, 'countdown', false);

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ scales: { countdown: false } });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

test('a bid and ask edit round-trips through one sparse layer', () => {
  const edited = withScalesValue(DEFAULT_CHART_SETTINGS, 'bidAsk', HIDDEN_QUOTES);

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ scales: { bidAsk: HIDDEN_QUOTES } });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

/** The parts of a settings field these tests read, which the dialog renders generically. */
type TradingFieldLike = { key: string; kind: string; defaultValue: unknown };

/** The trading fields the Trading tab edits, in the order it draws them. */
const TRADING_FIELDS: ReadonlyArray<TradingFieldLike> = tradingFields();

/** The trading fields that pair a switch with a P&L unit, Positions and Brackets. */
const UNIT_CHOICE_KEYS = TRADING_FIELDS.filter((field) => field.kind === 'toggledChoice').map((field) => field.key);

/** A Positions or Brackets choice with its switch off and Points chosen. */
const HIDDEN_POINTS_CHOICE = { visible: false, value: 'points' };

/** The trading layer a chart stores while every field still holds its default. */
function defaultTradingLayer(): Record<string, unknown> {
  return Object.fromEntries(TRADING_FIELDS.map((field) => [field.key, field.defaultValue] as const));
}

/** Every unit choice field stored with the same value, as one layer holds them. */
function unitChoiceLayer(value: unknown): Record<string, unknown> {
  return Object.fromEntries(UNIT_CHOICE_KEYS.map((key) => [key, value] as const));
}

/** The trading values by the key the settings layer stores them under. */
function tradingValues(settings: typeof DEFAULT_CHART_SETTINGS.trading): Record<string, unknown> {
  return settings as unknown as Record<string, unknown>;
}

test('the Trading tab draws every trading field of the settings model', () => {
  const drawn = TRADING_SETTINGS.flatMap((section) => section.fields.map((field) => field.key));

  expect(drawn).toEqual(TRADING_FIELDS.map((field) => field.key));
});

test('every trading field defaults to the value the chart starts with', () => {
  const stored = tradingValues(DEFAULT_CHART_SETTINGS.trading);

  for (const field of TRADING_FIELDS) {
    expect(field.defaultValue).toEqual(stored[field.key]);
  }
});

test('the trading settings default to the display options the chart engine starts with', () => {
  expect(tradingDisplayOptionsOf(DEFAULT_CHART_SETTINGS.trading)).toEqual(DEFAULT_TRADING_DISPLAY_OPTIONS);
});

test('a stored trading layer keeps the fields it can read and drops the rest', () => {
  // Positions and Brackets are the two fields that pair a switch with a P&L unit.
  expect(UNIT_CHOICE_KEYS).toHaveLength(2);

  const kept = { ...defaultTradingLayer(), ...unitChoiceLayer(HIDDEN_POINTS_CHOICE) };

  expect(readChartSettingsLayer({ trading: { ...kept, unknownField: 3 } })).toEqual({ trading: kept });
});

test('a stored alignment this build cannot show reads as nothing', () => {
  expect(readChartSettingsLayer({ trading: { alignment: 'justified' } })).toEqual({});
});

test('a stored unit choice the chart cannot read is dropped with its switch', () => {
  const malformed = [{ value: 'points' }, { visible: true, value: 'dollars' }, { visible: 'no', value: 'money' }, null];

  for (const choice of malformed) {
    expect(readChartSettingsLayer({ trading: unitChoiceLayer(choice) })).toEqual({});
  }
});

test('a trading edit stores that field and nothing else', () => {
  const alignment = DEFAULT_CHART_SETTINGS.trading.alignment === 'right' ? 'center' : 'right';
  const edited = withTradingValue(DEFAULT_CHART_SETTINGS, 'alignment', alignment);

  const overrides = chartSettingsOverrides(DEFAULT_CHART_SETTINGS, edited);

  expect(overrides).toEqual({ trading: { alignment } });
  expect(resolveChartSettings([overrides])).toEqual(edited);
});

test('profit and loss keeps the unit it is shown in and its sign', () => {
  expect(formatPnlByUnit('money', '+1.20 USD', 1.085, 1.0852, 'buy', 0.0001)).toBe('+1.20 USD');
  expect(formatPnlByUnit('points', '+1.20 USD', 1.085, 1.0852, 'buy', 0.0001)).toBe('+2 pts');
  expect(formatPnlByUnit('points', undefined, 1.085, 1.084, 'buy', 0.0001)).toBe(`${MINUS_SIGN}10 pts`);
  expect(formatPnlByUnit('points', undefined, 1.085, 1.086, 'sell', 0.0001)).toBe(`${MINUS_SIGN}10 pts`);
  expect(formatPnlByUnit('percent', '+1.20 USD', 1.085, 1.0852, 'buy', 0.0001)).toBe('+0.02%');
  expect(formatPnlByUnit('percent', undefined, 1.085, 1.084, 'buy', 0.0001)).toBe(`${MINUS_SIGN}0.09%`);
});
