import { palette } from '../../../shared/theme/palette';
import type { BarStyle } from '../engine/barStyle/barStyles';
import {
  isBarStyleLineWidth,
  type AreaAppearance,
  type BarDirectionColors,
  type BarStyleAppearance,
  type BarStyleLineWidth,
  type BarsAppearance,
  type BaselineAppearance,
  type ColumnsAppearance,
  type DrawnBarStyleAppearance,
  type HeikinAshiAppearance,
  type HighLowAppearance,
  type KagiAppearance,
  type LineBreakAppearance,
  type LineStyleAppearance,
  type PointFigureAppearance,
  type RenkoAppearance,
  type ToggledColor,
  type VolumeCandlesAppearance,
} from '../engine/barStyle/barStyleAppearance';
import { isBoxMethod, type BoxMethod } from '../engine/barStyle/boxMethod';
import { KAGI_DEFAULT_OPTIONS } from '../engine/barStyle/kagi/kagiOptions';
import { POINT_FIGURE_DEFAULT_OPTIONS } from '../engine/barStyle/pointFigure/pointFigureOptions';
import { isPointFigureSource, type PointFigureSource } from '../engine/barStyle/pointFigureSource';
import { isPriceSource, type PriceSource } from '../engine/barStyle/priceSource';
import { BAR_STYLE_SETTINGS, WIDTH_SENSITIVITY_FIELD } from './barStyleSettings';
import { candleAppearanceOf } from './candleAppearanceSetting';
import type { BarStyleSettingValues } from './chartSettings';
import { readSettingValue } from './settingFields';
import { isSettingRecord } from './settingValueReaders';
import { volumeFootprintAppearance } from './volumeFootprintAppearanceSetting';

export { volumeFootprintAppearance };

const COLOR_BY_PREVIOUS_CLOSE_KEY = 'colorByPreviousClose';
const COLORS_KEY = 'colors';
const THIN_BARS_KEY = 'thinBars';
const HLC_BARS_KEY = 'hlcBars';
const REAL_PRICES_ON_PRICE_SCALE_KEY = 'realPricesOnPriceScale';
const PRICE_SOURCE_KEY = 'priceSource';
const BASE_LEVEL_KEY = 'baseLevel';
const LINE_COLOR_KEY = 'lineColor';
const LINE_WIDTH_KEY = 'lineWidth';
const FILL_TOP_KEY = 'fillTop';
const FILL_BOTTOM_KEY = 'fillBottom';
const TOP_LINE_KEY = 'topLine';
const TOP_FILL_KEY = 'topFill';
const BOTTOM_LINE_KEY = 'bottomLine';
const BOTTOM_FILL_KEY = 'bottomFill';
const BODY_KEY = 'body';
const BORDERS_KEY = 'borders';
const LABELS_KEY = 'labels';
const WIDTH_SENSITIVITY_KEY = 'widthSensitivity';
const BOX_METHOD_KEY = 'boxMethod';
const ATR_LENGTH_KEY = 'atrLength';
const BOX_SIZE_KEY = 'boxSize';
const PERCENTAGE_KEY = 'percentage';
const WICKS_KEY = 'wicks';
const LINES_KEY = 'lines';
const REVERSAL_METHOD_KEY = 'reversalMethod';
const REVERSAL_KEY = 'reversal';
const YANG_COLOR_KEY = 'yangColor';
const YANG_WIDTH_KEY = 'yangLineWidth';
const YIN_COLOR_KEY = 'yinColor';
const YIN_WIDTH_KEY = 'yinLineWidth';
const SOURCE_KEY = 'source';
const UP_COLOR_KEY = 'upColor';
const DOWN_COLOR_KEY = 'downColor';

/**
 * What a style draws when its own settings hold nothing its fields can explain — the values the
 * settings dialog shows. A single unreadable value already falls back to its own field's default.
 */
const DEFAULT_COLORS: BarDirectionColors = { up: palette.up, down: palette.sell };
const BARS_DEFAULTS: Omit<BarsAppearance, 'style'> = {
  colorByPreviousClose: false,
  colors: DEFAULT_COLORS,
  thinBars: true,
  hlcBars: false,
};
const LINE_DEFAULTS: Omit<LineStyleAppearance, 'style'> = { priceSource: 'close', color: palette.info, lineWidth: 2 };
const AREA_DEFAULTS: Omit<AreaAppearance, 'style'> = {
  priceSource: 'close',
  lineColor: palette.info,
  lineWidth: 2,
  fillTop: palette.infoWash,
  fillBottom: palette.infoClear,
};
const COLUMNS_DEFAULTS: Omit<ColumnsAppearance, 'style'> = { colorByPreviousClose: false, colors: DEFAULT_COLORS };
/** The level a baseline turns around when its own setting holds nothing readable: the middle of the range. */
const DEFAULT_BASE_LEVEL = 50;
const BASELINE_DEFAULTS: Omit<BaselineAppearance, 'style'> = {
  priceSource: 'close',
  baseLevel: DEFAULT_BASE_LEVEL,
  topLine: palette.up,
  topFill: palette.upWash,
  bottomLine: palette.sell,
  bottomFill: palette.sellWashStrong,
  lineWidth: 2,
};
/** The colour each part of a high-low bar is drawn in until its own setting is saved otherwise. */
const HIGH_LOW_COLOR: ToggledColor = { visible: true, color: palette.info };
const HIGH_LOW_DEFAULTS: Omit<HighLowAppearance, 'style'> = {
  body: HIGH_LOW_COLOR,
  borders: HIGH_LOW_COLOR,
  labels: HIGH_LOW_COLOR,
};
/** The Heikin Ashi bars until their own settings say otherwise: the price scale labels the drawn close. */
const HEIKIN_ASHI_DEFAULTS: Omit<HeikinAshiAppearance, 'style' | 'candles'> = { realPrices: false };

/** The whole percent a stored share is written in, which the appearance keeps as a fraction of one. */
const WHOLE_PERCENT = 100;
/**
 * How far the quietest visible body narrows when its own setting holds nothing readable: the default of its
 * field, so the chart and its settings dialog cannot disagree on it.
 */
const DEFAULT_WIDTH_SENSITIVITY = WIDTH_SENSITIVITY_FIELD.defaultValue / WHOLE_PERCENT;

/** How a chart type sizes its bars until its own settings say otherwise: TradingView's own defaults. */
const RENKO_DEFAULTS: Omit<RenkoAppearance, 'style' | 'candles'> = {
  boxMethod: 'atr',
  atrLength: 14,
  boxSize: 10,
  percentage: 1,
  wicks: true,
};
const LINE_BREAK_DEFAULTS: Omit<LineBreakAppearance, 'style' | 'candles'> = { lines: 3 };
/** The Kagi line until its own settings say otherwise, its styles at the colours the series itself starts on. */
const KAGI_DEFAULTS: Omit<KagiAppearance, 'style'> = {
  reversalMethod: 'atr',
  atrLength: 14,
  reversal: 1,
  percentage: 1,
  yangColor: KAGI_DEFAULT_OPTIONS.yangColor,
  yangLineWidth: KAGI_DEFAULT_OPTIONS.yangLineWidth,
  yinColor: KAGI_DEFAULT_OPTIONS.yinColor,
  yinLineWidth: KAGI_DEFAULT_OPTIONS.yinLineWidth,
};
/** The columns until the Point & figure settings say otherwise, its marks at the series' own colours. */
const POINT_FIGURE_DEFAULTS: Omit<PointFigureAppearance, 'style'> = {
  source: 'highLow',
  boxMethod: 'atr',
  atrLength: 14,
  boxSize: 1,
  percentage: 1,
  reversal: 3,
  upColor: POINT_FIGURE_DEFAULT_OPTIONS.upColor,
  downColor: POINT_FIGURE_DEFAULT_OPTIONS.downColor,
};

/** The settings field a style declares under `key`; a style declares only the keys its own section holds. */
function fieldOf(style: BarStyle, key: string) {
  return BAR_STYLE_SETTINGS[style].fields.find((field) => field.key === key);
}

/** One stored value, or its field's own default when the store holds nothing that fits the field. */
function fieldValue(style: BarStyle, key: string, values: BarStyleSettingValues): unknown {
  const field = fieldOf(style, key);
  return field === undefined ? undefined : (readSettingValue(field, values[key]) ?? field.defaultValue);
}

function readBoolean(style: BarStyle, key: string, values: BarStyleSettingValues): boolean | undefined {
  const value = fieldValue(style, key, values);
  return typeof value === 'boolean' ? value : undefined;
}

function readNumber(style: BarStyle, key: string, values: BarStyleSettingValues): number | undefined {
  const value = fieldValue(style, key, values);
  return typeof value === 'number' ? value : undefined;
}

function readBoxMethod(style: BarStyle, key: string, values: BarStyleSettingValues): BoxMethod | undefined {
  const value = fieldValue(style, key, values);
  return isBoxMethod(value) ? value : undefined;
}

function readColor(style: BarStyle, key: string, values: BarStyleSettingValues): string | undefined {
  const value = fieldValue(style, key, values);
  return typeof value === 'string' ? value : undefined;
}

function readColorPair(style: BarStyle, key: string, values: BarStyleSettingValues): BarDirectionColors | undefined {
  const value = fieldValue(style, key, values);
  if (!isSettingRecord(value) || typeof value.up !== 'string' || typeof value.down !== 'string') {
    return undefined;
  }
  return { up: value.up, down: value.down };
}

function readToggledColor(style: BarStyle, key: string, values: BarStyleSettingValues): ToggledColor | undefined {
  const value = fieldValue(style, key, values);
  if (!isSettingRecord(value) || typeof value.visible !== 'boolean' || typeof value.color !== 'string') {
    return undefined;
  }
  return { visible: value.visible, color: value.color };
}

function readPriceSource(style: BarStyle, values: BarStyleSettingValues): PriceSource | undefined {
  const value = fieldValue(style, PRICE_SOURCE_KEY, values);
  return isPriceSource(value) ? value : undefined;
}

function readPointFigureSource(style: BarStyle, values: BarStyleSettingValues): PointFigureSource | undefined {
  const value = fieldValue(style, SOURCE_KEY, values);
  return isPointFigureSource(value) ? value : undefined;
}

function readLineWidth(style: BarStyle, key: string, values: BarStyleSettingValues): BarStyleLineWidth | undefined {
  const value = fieldValue(style, key, values);
  return isBarStyleLineWidth(value) ? value : undefined;
}

function readBaseLevel(values: BarStyleSettingValues): number | undefined {
  const value = fieldValue('baseline', BASE_LEVEL_KEY, values);
  return typeof value === 'number' ? value : undefined;
}

/** The stored percent as the fraction of the body width the appearance takes off the quietest visible bar. */
function readWidthSensitivity(values: BarStyleSettingValues): number | undefined {
  const value = fieldValue('volumeCandles', WIDTH_SENSITIVITY_KEY, values);
  return typeof value === 'number' ? value / WHOLE_PERCENT : undefined;
}

function barsAppearance(style: BarStyle, values: BarStyleSettingValues): BarsAppearance {
  return {
    style: 'bars',
    colorByPreviousClose: readBoolean(style, COLOR_BY_PREVIOUS_CLOSE_KEY, values) ?? BARS_DEFAULTS.colorByPreviousClose,
    colors: readColorPair(style, COLORS_KEY, values) ?? BARS_DEFAULTS.colors,
    thinBars: readBoolean(style, THIN_BARS_KEY, values) ?? BARS_DEFAULTS.thinBars,
    hlcBars: readBoolean(style, HLC_BARS_KEY, values) ?? BARS_DEFAULTS.hlcBars,
  };
}

function lineAppearance(
  style: 'line' | 'lineWithMarkers' | 'stepLine',
  values: BarStyleSettingValues,
): LineStyleAppearance {
  return {
    style,
    priceSource: readPriceSource(style, values) ?? LINE_DEFAULTS.priceSource,
    color: readColor(style, LINE_COLOR_KEY, values) ?? LINE_DEFAULTS.color,
    lineWidth: readLineWidth(style, LINE_WIDTH_KEY, values) ?? LINE_DEFAULTS.lineWidth,
  };
}

function areaAppearance(values: BarStyleSettingValues): AreaAppearance {
  return {
    style: 'area',
    priceSource: readPriceSource('area', values) ?? AREA_DEFAULTS.priceSource,
    lineColor: readColor('area', LINE_COLOR_KEY, values) ?? AREA_DEFAULTS.lineColor,
    lineWidth: readLineWidth('area', LINE_WIDTH_KEY, values) ?? AREA_DEFAULTS.lineWidth,
    fillTop: readColor('area', FILL_TOP_KEY, values) ?? AREA_DEFAULTS.fillTop,
    fillBottom: readColor('area', FILL_BOTTOM_KEY, values) ?? AREA_DEFAULTS.fillBottom,
  };
}

function columnsAppearance(style: BarStyle, values: BarStyleSettingValues): ColumnsAppearance {
  return {
    style: 'columns',
    colorByPreviousClose:
      readBoolean(style, COLOR_BY_PREVIOUS_CLOSE_KEY, values) ?? COLUMNS_DEFAULTS.colorByPreviousClose,
    colors: readColorPair(style, COLORS_KEY, values) ?? COLUMNS_DEFAULTS.colors,
  };
}

function baselineAppearance(values: BarStyleSettingValues): BaselineAppearance {
  return {
    style: 'baseline',
    priceSource: readPriceSource('baseline', values) ?? BASELINE_DEFAULTS.priceSource,
    baseLevel: readBaseLevel(values) ?? BASELINE_DEFAULTS.baseLevel,
    topLine: readColor('baseline', TOP_LINE_KEY, values) ?? BASELINE_DEFAULTS.topLine,
    topFill: readColor('baseline', TOP_FILL_KEY, values) ?? BASELINE_DEFAULTS.topFill,
    bottomLine: readColor('baseline', BOTTOM_LINE_KEY, values) ?? BASELINE_DEFAULTS.bottomLine,
    bottomFill: readColor('baseline', BOTTOM_FILL_KEY, values) ?? BASELINE_DEFAULTS.bottomFill,
    lineWidth: readLineWidth('baseline', LINE_WIDTH_KEY, values) ?? BASELINE_DEFAULTS.lineWidth,
  };
}

function highLowAppearance(values: BarStyleSettingValues): HighLowAppearance {
  return {
    style: 'highLow',
    body: readToggledColor('highLow', BODY_KEY, values) ?? HIGH_LOW_DEFAULTS.body,
    borders: readToggledColor('highLow', BORDERS_KEY, values) ?? HIGH_LOW_DEFAULTS.borders,
    labels: readToggledColor('highLow', LABELS_KEY, values) ?? HIGH_LOW_DEFAULTS.labels,
  };
}

function heikinAshiAppearance(values: BarStyleSettingValues): HeikinAshiAppearance {
  return {
    style: 'heikinAshi',
    candles: candleAppearanceOf(values),
    realPrices: readBoolean('heikinAshi', REAL_PRICES_ON_PRICE_SCALE_KEY, values) ?? HEIKIN_ASHI_DEFAULTS.realPrices,
  };
}

function volumeCandlesAppearance(values: BarStyleSettingValues): VolumeCandlesAppearance {
  return {
    style: 'volumeCandles',
    candles: candleAppearanceOf(values),
    widthSensitivity: readWidthSensitivity(values) ?? DEFAULT_WIDTH_SENSITIVITY,
  };
}

function renkoAppearance(values: BarStyleSettingValues): RenkoAppearance {
  return {
    style: 'renko',
    candles: candleAppearanceOf(values),
    boxMethod: readBoxMethod('renko', BOX_METHOD_KEY, values) ?? RENKO_DEFAULTS.boxMethod,
    atrLength: readNumber('renko', ATR_LENGTH_KEY, values) ?? RENKO_DEFAULTS.atrLength,
    boxSize: readNumber('renko', BOX_SIZE_KEY, values) ?? RENKO_DEFAULTS.boxSize,
    percentage: readNumber('renko', PERCENTAGE_KEY, values) ?? RENKO_DEFAULTS.percentage,
    wicks: readBoolean('renko', WICKS_KEY, values) ?? RENKO_DEFAULTS.wicks,
  };
}

function lineBreakAppearance(values: BarStyleSettingValues): LineBreakAppearance {
  return {
    style: 'lineBreak',
    candles: candleAppearanceOf(values),
    lines: readNumber('lineBreak', LINES_KEY, values) ?? LINE_BREAK_DEFAULTS.lines,
  };
}

function kagiAppearance(values: BarStyleSettingValues): KagiAppearance {
  return {
    style: 'kagi',
    reversalMethod: readBoxMethod('kagi', REVERSAL_METHOD_KEY, values) ?? KAGI_DEFAULTS.reversalMethod,
    atrLength: readNumber('kagi', ATR_LENGTH_KEY, values) ?? KAGI_DEFAULTS.atrLength,
    reversal: readNumber('kagi', REVERSAL_KEY, values) ?? KAGI_DEFAULTS.reversal,
    percentage: readNumber('kagi', PERCENTAGE_KEY, values) ?? KAGI_DEFAULTS.percentage,
    yangColor: readColor('kagi', YANG_COLOR_KEY, values) ?? KAGI_DEFAULTS.yangColor,
    yangLineWidth: readLineWidth('kagi', YANG_WIDTH_KEY, values) ?? KAGI_DEFAULTS.yangLineWidth,
    yinColor: readColor('kagi', YIN_COLOR_KEY, values) ?? KAGI_DEFAULTS.yinColor,
    yinLineWidth: readLineWidth('kagi', YIN_WIDTH_KEY, values) ?? KAGI_DEFAULTS.yinLineWidth,
  };
}

function pointFigureAppearance(values: BarStyleSettingValues): PointFigureAppearance {
  return {
    style: 'pointFigure',
    source: readPointFigureSource('pointFigure', values) ?? POINT_FIGURE_DEFAULTS.source,
    boxMethod: readBoxMethod('pointFigure', BOX_METHOD_KEY, values) ?? POINT_FIGURE_DEFAULTS.boxMethod,
    atrLength: readNumber('pointFigure', ATR_LENGTH_KEY, values) ?? POINT_FIGURE_DEFAULTS.atrLength,
    boxSize: readNumber('pointFigure', BOX_SIZE_KEY, values) ?? POINT_FIGURE_DEFAULTS.boxSize,
    percentage: readNumber('pointFigure', PERCENTAGE_KEY, values) ?? POINT_FIGURE_DEFAULTS.percentage,
    reversal: readNumber('pointFigure', REVERSAL_KEY, values) ?? POINT_FIGURE_DEFAULTS.reversal,
    upColor: readColor('pointFigure', UP_COLOR_KEY, values) ?? POINT_FIGURE_DEFAULTS.upColor,
    downColor: readColor('pointFigure', DOWN_COLOR_KEY, values) ?? POINT_FIGURE_DEFAULTS.downColor,
  };
}

/**
 * The chart's bar style as the engine draws it. Every value is read through the settings field of its
 * own key, so a store holding nothing readable leaves the chart on the defaults the dialog shows.
 *
 * A caller that names a style the bar style series draws itself gets that appearance back, so the
 * points it writes need no narrowing of their own.
 */
export function barStyleAppearanceOf(
  style: DrawnBarStyleAppearance['style'],
  values: BarStyleSettingValues,
): DrawnBarStyleAppearance;
export function barStyleAppearanceOf(style: BarStyle, values: BarStyleSettingValues): BarStyleAppearance;
export function barStyleAppearanceOf(style: BarStyle, values: BarStyleSettingValues): BarStyleAppearance {
  switch (style) {
    case 'bars':
      return barsAppearance(style, values);
    case 'line':
    case 'lineWithMarkers':
    case 'stepLine':
      return lineAppearance(style, values);
    case 'area':
      return areaAppearance(values);
    case 'columns':
      return columnsAppearance(style, values);
    case 'candles':
      return { style, candles: candleAppearanceOf(values) };
    case 'hollowCandles':
      return { style, candles: candleAppearanceOf(values) };
    case 'volumeCandles':
      return volumeCandlesAppearance(values);
    case 'volumeFootprint':
      return volumeFootprintAppearance(values);
    case 'heikinAshi':
      return heikinAshiAppearance(values);
    case 'renko':
      return renkoAppearance(values);
    case 'lineBreak':
      return lineBreakAppearance(values);
    case 'kagi':
      return kagiAppearance(values);
    case 'pointFigure':
      return pointFigureAppearance(values);
    case 'baseline':
      return baselineAppearance(values);
    case 'highLow':
      return highLowAppearance(values);
  }
}
