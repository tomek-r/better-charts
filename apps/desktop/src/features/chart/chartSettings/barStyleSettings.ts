import { palette } from '../../../shared/theme/palette';
import { KAGI_DEFAULT_OPTIONS } from '../engine/barStyle/kagi/kagiOptions';
import { POINT_FIGURE_DEFAULT_OPTIONS } from '../engine/barStyle/pointFigure/pointFigureOptions';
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

const COLORS_FIELD = settingField('colorPair', 'colors', 'Colors', { up: palette.up, down: palette.sell });

const BODY_FIELD = settingField('toggledColorPair', 'body', 'Body', {
  visible: true,
  up: palette.up,
  down: palette.sell,
});

const BORDERS_FIELD = settingField('toggledColorPair', 'borders', 'Borders', {
  visible: false,
  up: palette.up,
  down: palette.sell,
});

const WICK_FIELD = settingField('toggledColorPair', 'wick', 'Wick', {
  visible: true,
  up: palette.up,
  down: palette.sell,
});

/**
 * How far the quietest visible body narrows against the busiest one, as the whole percent the dialog shows: the
 * default 80 % leaves the quietest visible bar a fifth of the full body width.
 */
export const WIDTH_SENSITIVITY_FIELD = settingField('percent', 'widthSensitivity', 'Width sensitivity', 80, {
  unit: '%',
});

const HIGH_LOW_BODY_FIELD = settingField('toggledColor', 'body', 'Body', { visible: true, color: palette.info });

const HIGH_LOW_BORDERS_FIELD = settingField('toggledColor', 'borders', 'Borders', {
  visible: true,
  color: palette.info,
});

const HIGH_LOW_LABELS_FIELD = settingField('toggledColor', 'labels', 'Labels', { visible: true, color: palette.info });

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

const LINE_COLOR_FIELD = settingField('color', 'lineColor', 'Line', palette.info);

const LINE_WIDTH_FIELD = settingField('lineWidth', 'lineWidth', 'Line width', 2);

const CANDLE_FIELDS: readonly ChartSettingField[] = [
  COLOR_BY_PREVIOUS_CLOSE_FIELD,
  BODY_FIELD,
  BORDERS_FIELD,
  WICK_FIELD,
];

/** The candles' own fields, and how far the quietest body on screen narrows against the busiest one. */
const VOLUME_CANDLES_FIELDS: readonly ChartSettingField[] = [...CANDLE_FIELDS, WIDTH_SENSITIVITY_FIELD];

/** The volume footprint's own fields: the colours of the thin candle its bars draw, then every footprint row. */
const VOLUME_FOOTPRINT_ALL_FIELDS: readonly ChartSettingField[] = [...CANDLE_FIELDS, ...VOLUME_FOOTPRINT_FIELDS];

const BARS_FIELDS: readonly ChartSettingField[] = [
  COLOR_BY_PREVIOUS_CLOSE_FIELD,
  COLORS_FIELD,
  settingField('checkbox', 'thinBars', 'Thin bars', true),
  settingField('checkbox', 'hlcBars', 'HLC bars', false),
];

const LINE_FIELDS: readonly ChartSettingField[] = [PRICE_SOURCE_FIELD, LINE_COLOR_FIELD, LINE_WIDTH_FIELD];

const AREA_FIELDS: readonly ChartSettingField[] = [
  PRICE_SOURCE_FIELD,
  LINE_COLOR_FIELD,
  LINE_WIDTH_FIELD,
  settingField('color', 'fillTop', 'Fill top', palette.infoWash),
  settingField('color', 'fillBottom', 'Fill bottom', palette.infoClear),
];

const BASELINE_FIELDS: readonly ChartSettingField[] = [
  PRICE_SOURCE_FIELD,
  settingField('percent', 'baseLevel', 'Base level', 50),
  settingField('color', 'topLine', 'Top line', palette.up),
  settingField('color', 'topFill', 'Top fill', palette.upWash),
  settingField('color', 'bottomLine', 'Bottom line', palette.sell),
  settingField('color', 'bottomFill', 'Bottom fill', palette.sellWashStrong),
  LINE_WIDTH_FIELD,
];

const COLUMNS_FIELDS: readonly ChartSettingField[] = [COLOR_BY_PREVIOUS_CLOSE_FIELD, COLORS_FIELD];

const HIGH_LOW_FIELDS: readonly ChartSettingField[] = [
  HIGH_LOW_BODY_FIELD,
  HIGH_LOW_BORDERS_FIELD,
  HIGH_LOW_LABELS_FIELD,
];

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

/** The thick style a Kagi line takes once it rises above the previous shoulder. */
const YANG_COLOR_FIELD = settingField('color', 'yangColor', 'Yang', KAGI_DEFAULT_OPTIONS.yangColor);

const YANG_WIDTH_FIELD = settingField(
  'lineWidth',
  'yangLineWidth',
  'Yang line width',
  KAGI_DEFAULT_OPTIONS.yangLineWidth,
);

/** The thin style a Kagi line takes once it falls below the previous waist. */
const YIN_COLOR_FIELD = settingField('color', 'yinColor', 'Yin', KAGI_DEFAULT_OPTIONS.yinColor);

const YIN_WIDTH_FIELD = settingField('lineWidth', 'yinLineWidth', 'Yin line width', KAGI_DEFAULT_OPTIONS.yinLineWidth);

const RENKO_FIELDS: readonly ChartSettingField[] = [
  BOX_METHOD_FIELD,
  ATR_LENGTH_FIELD,
  BOX_SIZE_FIELD,
  PERCENTAGE_OF_CLOSE_FIELD,
  WICKS_FIELD,
  ...CANDLE_FIELDS,
];

/** A line has no wick to draw, so its section offers the body and border colours alone. */
const LINE_BREAK_FIELDS: readonly ChartSettingField[] = [
  LINE_BREAK_LINES_FIELD,
  COLOR_BY_PREVIOUS_CLOSE_FIELD,
  BODY_FIELD,
  BORDERS_FIELD,
];

/** A Kagi line is drawn in its own two styles rather than in the chart's candle colours. */
const KAGI_FIELDS: readonly ChartSettingField[] = [
  REVERSAL_METHOD_FIELD,
  ATR_LENGTH_FIELD,
  REVERSAL_AMOUNT_FIELD,
  PERCENTAGE_OF_CLOSE_FIELD,
  YANG_COLOR_FIELD,
  YANG_WIDTH_FIELD,
  YIN_COLOR_FIELD,
  YIN_WIDTH_FIELD,
];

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

/** The colour a rising Point & figure column's X marks are drawn in. */
const POINT_FIGURE_UP_COLOR_FIELD = settingField('color', 'upColor', 'Up color', POINT_FIGURE_DEFAULT_OPTIONS.upColor);

/** The colour a falling Point & figure column's O marks are drawn in. */
const POINT_FIGURE_DOWN_COLOR_FIELD = settingField(
  'color',
  'downColor',
  'Down color',
  POINT_FIGURE_DEFAULT_OPTIONS.downColor,
);

/** Point & figure prints its own marks rather than the chart's candles, so its section offers its two colours. */
const POINT_FIGURE_FIELDS: readonly ChartSettingField[] = [
  POINT_FIGURE_SOURCE_FIELD,
  BOX_METHOD_FIELD,
  ATR_LENGTH_FIELD,
  POINT_FIGURE_BOX_SIZE_FIELD,
  PERCENTAGE_OF_CLOSE_FIELD,
  POINT_FIGURE_REVERSAL_FIELD,
  POINT_FIGURE_UP_COLOR_FIELD,
  POINT_FIGURE_DOWN_COLOR_FIELD,
];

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

/** The Heikin Ashi section opens on where the price scale keeps its labels, then offers the candles' colours. */
const HEIKIN_ASHI_FIELDS: readonly ChartSettingField[] = [HEIKIN_ASHI_REAL_PRICES_FIELD, ...CANDLE_FIELDS];

function settingsSection(style: BarStyle, fields: readonly ChartSettingField[]): BarStyleSettingsSection {
  return { title: barStyleLabel(style), fields };
}

/** What each bar style's settings dialog draws. */
export const BAR_STYLE_SETTINGS: Readonly<Record<BarStyle, BarStyleSettingsSection>> = {
  bars: settingsSection('bars', BARS_FIELDS),
  candles: settingsSection('candles', CANDLE_FIELDS),
  hollowCandles: settingsSection('hollowCandles', CANDLE_FIELDS),
  volumeCandles: settingsSection('volumeCandles', VOLUME_CANDLES_FIELDS),
  volumeFootprint: settingsSection('volumeFootprint', VOLUME_FOOTPRINT_ALL_FIELDS),
  line: settingsSection('line', LINE_FIELDS),
  lineWithMarkers: settingsSection('lineWithMarkers', LINE_FIELDS),
  stepLine: settingsSection('stepLine', LINE_FIELDS),
  area: settingsSection('area', AREA_FIELDS),
  baseline: settingsSection('baseline', BASELINE_FIELDS),
  columns: settingsSection('columns', COLUMNS_FIELDS),
  highLow: settingsSection('highLow', HIGH_LOW_FIELDS),
  heikinAshi: settingsSection('heikinAshi', HEIKIN_ASHI_FIELDS),
  renko: settingsSection('renko', RENKO_FIELDS),
  lineBreak: settingsSection('lineBreak', LINE_BREAK_FIELDS),
  kagi: settingsSection('kagi', KAGI_FIELDS),
  pointFigure: settingsSection('pointFigure', POINT_FIGURE_FIELDS),
};

/** The footprint's three groups: the candle rows and its own settings, then its imbalance and label rows. */
const VOLUME_FOOTPRINT_SECTIONS: readonly BarStyleSettingsSection[] = [
  { title: FOOTPRINT_SECTION_TITLES[0], fields: [...CANDLE_FIELDS, ...FOOTPRINT_VOLUME_FIELDS] },
  { title: FOOTPRINT_SECTION_TITLES[1], fields: FOOTPRINT_IMBALANCE_FIELDS },
  { title: FOOTPRINT_SECTION_TITLES[2], fields: FOOTPRINT_LABELS_FIELDS },
];

/** The sections a style's settings dialog draws, in order: the footprint's three groups, or its one section. */
export function barStyleSettingSections(style: BarStyle): readonly BarStyleSettingsSection[] {
  return style === 'volumeFootprint' ? VOLUME_FOOTPRINT_SECTIONS : [BAR_STYLE_SETTINGS[style]];
}
