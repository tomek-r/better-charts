import { palette } from '../../../shared/theme/palette';
import { defaultKagiOptions } from '../engine/barStyle/kagi/kagiOptions';
import { defaultPointFigureOptions } from '../engine/barStyle/pointFigure/pointFigureOptions';
import { barStyleLabel, type BarStyle } from '../engine/barStyle/barStyles';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';
import {
  FOOTPRINT_IMBALANCE_FIELDS,
  FOOTPRINT_LABELS_FIELDS,
  FOOTPRINT_SECTION_TITLES,
  FOOTPRINT_VOLUME_FIELDS,
  VOLUME_FOOTPRINT_FIELDS,
} from './volumeFootprintSettings';

type BarStyleSettingsSection = SettingsSectionFields;

const COLOR_BY_PREVIOUS_CLOSE_FIELD = settingField(
  'checkbox',
  'colorByPreviousClose',
  'Color bars based on previous close',
  false,
);

function colorsField(): ChartSettingField {
  return settingField('colorPair', 'colors', 'Colors', { up: palette.up, down: palette.down });
}

function candleFields(): readonly ChartSettingField[] {
  return [
    COLOR_BY_PREVIOUS_CLOSE_FIELD,
    settingField('toggledColorPair', 'body', 'Body', {
      visible: true,
      up: palette.up,
      down: palette.down,
    }),
    settingField('toggledColorPair', 'borders', 'Borders', {
      visible: false,
      up: palette.up,
      down: palette.down,
    }),
    settingField('toggledColorPair', 'wick', 'Wick', {
      visible: true,
      up: palette.up,
      down: palette.down,
    }),
  ];
}

/**
 * How far the quietest visible body narrows against the busiest one, as the whole percent the dialog shows: the
 * default 80 % leaves the quietest visible bar a fifth of the full body width.
 */
export const WIDTH_SENSITIVITY_FIELD = settingField('percent', 'widthSensitivity', 'Width sensitivity', 80, {
  unit: '%',
});

function highLowFields(): readonly ChartSettingField[] {
  return [
    settingField('toggledColor', 'body', 'Body', { visible: true, color: palette.info }),
    settingField('toggledColor', 'borders', 'Borders', { visible: true, color: palette.info }),
    settingField('toggledColor', 'labels', 'Labels', { visible: true, color: palette.info }),
  ];
}

const PRICE_SOURCE_FIELD = settingField('choice', 'priceSource', 'Price source', 'close', {
  options: [
    { value: 'open', label: 'Open' },
    { value: 'high', label: 'High' },
    { value: 'low', label: 'Low' },
    { value: 'close', label: 'Close' },
    { value: 'hl2', label: '(H + L)/2' },
    { value: 'hlc3', label: '(H + L + C)/3' },
    { value: 'ohlc4', label: '(O + H + L + C)/4' },
  ],
});

function lineColorField(): ChartSettingField {
  return settingField('color', 'lineColor', 'Line', palette.info);
}

const LINE_WIDTH_FIELD = settingField('lineWidth', 'lineWidth', 'Line width', 2);

function lineFields(): readonly ChartSettingField[] {
  return [PRICE_SOURCE_FIELD, lineColorField(), LINE_WIDTH_FIELD];
}

function areaFields(): readonly ChartSettingField[] {
  return [
    PRICE_SOURCE_FIELD,
    lineColorField(),
    LINE_WIDTH_FIELD,
    settingField('color', 'fillTop', 'Fill top', palette.infoWash),
    settingField('color', 'fillBottom', 'Fill bottom', palette.infoClear),
  ];
}

function baselineFields(): readonly ChartSettingField[] {
  return [
    PRICE_SOURCE_FIELD,
    settingField('percent', 'baseLevel', 'Base level', 50),
    settingField('color', 'topLine', 'Top line', palette.up),
    settingField('color', 'topFill', 'Top fill', palette.upWash),
    settingField('color', 'bottomLine', 'Bottom line', palette.down),
    settingField('color', 'bottomFill', 'Bottom fill', palette.sellWashStrong),
    LINE_WIDTH_FIELD,
  ];
}

/**
 * How a chart type sizes the move it measures, in TradingView's order and wording: by the ATR until told
 * otherwise, by a fixed amount, or by a share of the last close.
 */
function moveSizeMethodField(key: string, label: string) {
  return settingField('choice', key, label, 'atr', {
    options: [
      { value: 'atr', label: 'ATR' },
      { value: 'traditional', label: 'Traditional' },
      { value: 'percentageLtp', label: 'Percentage LTP' },
    ],
  });
}

/** Which setting sizes a Renko brick or a Point & figure box, in TradingView's order and wording. */
const BOX_METHOD_FIELD = moveSizeMethodField('boxMethod', 'Box size assignment method');

/** Bars of the average true range one box spans: TradingView's own default length. */
const ATR_LENGTH_FIELD = settingField('decimal', 'atrLength', 'ATR length', 14, {
  range: { min: 1, max: 1000, step: 1 },
});

/** The price distance a Renko brick spans, which only the traditional method reads. */
const BOX_SIZE_FIELD = settingField('decimal', 'boxSize', 'Box size', 10, {
  range: { min: 0.00001, max: 1_000_000, step: 0.00001 },
});

/** The share of the last close one box spans, which only the percentage method reads. */
const PERCENTAGE_OF_CLOSE_FIELD = settingField('decimal', 'percentage', 'Percentage', 1, {
  unit: '%',
  range: { min: 0.001, max: 100, step: 0.001 },
});

const WICKS_FIELD = settingField('checkbox', 'wicks', 'Wicks', true);

/** How many lines the close turns against before a Line Break line is drawn. */
const LINE_BREAK_LINES_FIELD = settingField('decimal', 'lines', 'Number of lines', 3, {
  range: { min: 1, max: 100, step: 1 },
});

/** How a Kagi line sizes the move that turns it, in TradingView's order and wording. */
const REVERSAL_METHOD_FIELD = moveSizeMethodField('reversalMethod', 'Reversal amount assignment method');

/** The price distance a Kagi line turns by, which only the traditional method reads. */
const REVERSAL_AMOUNT_FIELD = settingField('decimal', 'reversal', 'Reversal amount', 1, {
  range: { min: 0.00001, max: 1_000_000, step: 0.00001 },
});

function kagiFields(): readonly ChartSettingField[] {
  const defaults = defaultKagiOptions();
  return [
    REVERSAL_METHOD_FIELD,
    ATR_LENGTH_FIELD,
    REVERSAL_AMOUNT_FIELD,
    PERCENTAGE_OF_CLOSE_FIELD,
    settingField('color', 'yangColor', 'Yang', defaults.yangColor),
    settingField('lineWidth', 'yangLineWidth', 'Yang line width', defaults.yangLineWidth),
    settingField('color', 'yinColor', 'Yin', defaults.yinColor),
    settingField('lineWidth', 'yinLineWidth', 'Yin line width', defaults.yinLineWidth),
  ];
}

/** Which prices a Point & figure column reads, in TradingView's order and wording. */
const POINT_FIGURE_SOURCE_FIELD = settingField('choice', 'source', 'Source', 'highLow', {
  options: [
    { value: 'highLow', label: 'High/Low' },
    { value: 'close', label: 'Close' },
  ],
});

/** The price distance one Point & figure box spans, which only the traditional method reads. */
const POINT_FIGURE_BOX_SIZE_FIELD = settingField('decimal', 'boxSize', 'Box size', 1, {
  range: { min: 0.00001, max: 1_000_000, step: 0.00001 },
});

/** How many boxes against a column the price has to travel before the opposite column is drawn. */
const POINT_FIGURE_REVERSAL_FIELD = settingField('decimal', 'reversal', 'Reversal amount', 3, {
  range: { min: 1, max: 1000, step: 1 },
});

function pointFigureFields(): readonly ChartSettingField[] {
  const defaults = defaultPointFigureOptions();
  return [
    POINT_FIGURE_SOURCE_FIELD,
    BOX_METHOD_FIELD,
    ATR_LENGTH_FIELD,
    POINT_FIGURE_BOX_SIZE_FIELD,
    PERCENTAGE_OF_CLOSE_FIELD,
    POINT_FIGURE_REVERSAL_FIELD,
    settingField('color', 'upColor', 'Up color', defaults.upColor),
    settingField('color', 'downColor', 'Down color', defaults.downColor),
  ];
}

/**
 * Whether the price scale keeps the real MT5 prices on a Heikin Ashi chart: unticked, the drawn series
 * shows the Heikin Ashi close, the legend prints the Heikin Ashi bars, and the Bid and Ask lines and tags are
 * drawn on that close, keeping the real spread, so they never mark a price the scale does not show.
 */
const HEIKIN_ASHI_REAL_PRICES_FIELD = settingField(
  'checkbox',
  'realPricesOnPriceScale',
  'Real prices on price scale (instead of Heikin-Ashi price)',
  false,
);

function settingsSection(style: BarStyle, fields: readonly ChartSettingField[]): BarStyleSettingsSection {
  return { title: barStyleLabel(style), fields };
}

/** Returns each bar style's settings section with defaults resolved against the active theme palette. */
export function barStyleSettingsByStyle(): Readonly<Record<BarStyle, BarStyleSettingsSection>> {
  const candle = candleFields();
  const line = lineFields();
  const colors = colorsField();
  const barsFields: readonly ChartSettingField[] = [
    COLOR_BY_PREVIOUS_CLOSE_FIELD,
    colors,
    settingField('checkbox', 'thinBars', 'Thin bars', true),
    settingField('checkbox', 'hlcBars', 'HLC bars', false),
  ];
  return {
    bars: settingsSection('bars', barsFields),
    candles: settingsSection('candles', candle),
    hollowCandles: settingsSection('hollowCandles', candle),
    volumeCandles: settingsSection('volumeCandles', [...candle, WIDTH_SENSITIVITY_FIELD]),
    volumeFootprint: settingsSection('volumeFootprint', [...candle, ...VOLUME_FOOTPRINT_FIELDS]),
    line: settingsSection('line', line),
    lineWithMarkers: settingsSection('lineWithMarkers', line),
    stepLine: settingsSection('stepLine', line),
    area: settingsSection('area', areaFields()),
    baseline: settingsSection('baseline', baselineFields()),
    columns: settingsSection('columns', [COLOR_BY_PREVIOUS_CLOSE_FIELD, colors]),
    highLow: settingsSection('highLow', highLowFields()),
    heikinAshi: settingsSection('heikinAshi', [HEIKIN_ASHI_REAL_PRICES_FIELD, ...candle]),
    renko: settingsSection('renko', [
      BOX_METHOD_FIELD,
      ATR_LENGTH_FIELD,
      BOX_SIZE_FIELD,
      PERCENTAGE_OF_CLOSE_FIELD,
      WICKS_FIELD,
      ...candle,
    ]),
    lineBreak: settingsSection('lineBreak', [
      LINE_BREAK_LINES_FIELD,
      COLOR_BY_PREVIOUS_CLOSE_FIELD,
      candle[1],
      candle[2],
    ]),
    kagi: settingsSection('kagi', kagiFields()),
    pointFigure: settingsSection('pointFigure', pointFigureFields()),
  };
}

/** What each bar style's settings dialog draws. */
export const BAR_STYLE_SETTINGS: Readonly<Record<BarStyle, BarStyleSettingsSection>> = barStyleSettingsByStyle();

/** The sections a style's settings dialog draws, in order: the footprint's three groups, or its one section. */
export function barStyleSettingSections(style: BarStyle): readonly BarStyleSettingsSection[] {
  if (style === 'volumeFootprint') {
    return [
      { title: FOOTPRINT_SECTION_TITLES[0], fields: [...candleFields(), ...FOOTPRINT_VOLUME_FIELDS] },
      { title: FOOTPRINT_SECTION_TITLES[1], fields: FOOTPRINT_IMBALANCE_FIELDS },
      { title: FOOTPRINT_SECTION_TITLES[2], fields: FOOTPRINT_LABELS_FIELDS },
    ];
  }
  return [barStyleSettingsByStyle()[style]];
}
