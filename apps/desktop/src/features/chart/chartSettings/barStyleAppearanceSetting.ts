import { PERCENT } from '../../../shared/percent';
import type { BarStyle } from '../engine/barStyle/barStyles';
import {
  isBarStyleLineWidth,
  type AreaAppearance,
  type BarStyleAppearance,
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
  type VolumeCandlesAppearance,
} from '../engine/barStyle/barStyleAppearance';
import { isBoxMethod } from '../engine/barStyle/boxMethod';
import { isPointFigureSource } from '../engine/barStyle/pointFigureSource';
import { isPriceSource } from '../engine/barStyle/priceSource';
import { barStyleSettingsByStyle } from './barStyleSettings';
import { candleAppearanceOf } from './candleAppearanceSetting';
import type { BarStyleSettingValues } from './chartSettings';
import { readSettingValue } from './settingFields';
import {
  isBooleanValue,
  isColorPairValue,
  isNumberValue,
  isStringValue,
  isToggledColorValue,
} from './valueTypeCheckers';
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

/** The settings field a style declares under `key`; a style declares only the keys its own section holds. */
function fieldOf(style: BarStyle, key: string) {
  return barStyleSettingsByStyle()[style].fields.find((field) => field.key === key);
}

/** One stored value, or its field's own default when the store holds nothing that fits the field. */
function fieldValue(style: BarStyle, key: string, values: BarStyleSettingValues): unknown {
  const field = fieldOf(style, key);
  return field === undefined ? undefined : (readSettingValue(field, values[key]) ?? field.defaultValue);
}

/**
 * The value a style's field holds under `key`, read through `guard`. fieldValue has already fallen back to
 * the field's own default, so a failing guard means the style table itself is wrong: a missing key, or a
 * default of the wrong type. It throws rather than handing back an unchecked value.
 */
function readAs<T>(
  style: BarStyle,
  key: string,
  values: BarStyleSettingValues,
  guard: (value: unknown) => value is T,
): T {
  const value = fieldValue(style, key, values);
  if (!guard(value)) {
    throw new Error(`The ${style} bar style declares no readable ${key} setting`);
  }
  return value;
}

/** The stored percent as the fraction of the body width the appearance takes off the quietest visible bar. */
function readWidthSensitivity(values: BarStyleSettingValues): number {
  return readAs('volumeCandles', WIDTH_SENSITIVITY_KEY, values, isNumberValue) / PERCENT;
}

function barsAppearance(style: BarStyle, values: BarStyleSettingValues): BarsAppearance {
  return {
    style: 'bars',
    colorByPreviousClose: readAs(style, COLOR_BY_PREVIOUS_CLOSE_KEY, values, isBooleanValue),
    colors: readAs(style, COLORS_KEY, values, isColorPairValue),
    thinBars: readAs(style, THIN_BARS_KEY, values, isBooleanValue),
    hlcBars: readAs(style, HLC_BARS_KEY, values, isBooleanValue),
  };
}

function lineAppearance(
  style: 'line' | 'lineWithMarkers' | 'stepLine',
  values: BarStyleSettingValues,
): LineStyleAppearance {
  return {
    style,
    priceSource: readAs(style, PRICE_SOURCE_KEY, values, isPriceSource),
    color: readAs(style, LINE_COLOR_KEY, values, isStringValue),
    lineWidth: readAs(style, LINE_WIDTH_KEY, values, isBarStyleLineWidth),
  };
}

function areaAppearance(values: BarStyleSettingValues): AreaAppearance {
  return {
    style: 'area',
    priceSource: readAs('area', PRICE_SOURCE_KEY, values, isPriceSource),
    lineColor: readAs('area', LINE_COLOR_KEY, values, isStringValue),
    lineWidth: readAs('area', LINE_WIDTH_KEY, values, isBarStyleLineWidth),
    fillTop: readAs('area', FILL_TOP_KEY, values, isStringValue),
    fillBottom: readAs('area', FILL_BOTTOM_KEY, values, isStringValue),
  };
}

function columnsAppearance(style: BarStyle, values: BarStyleSettingValues): ColumnsAppearance {
  return {
    style: 'columns',
    colorByPreviousClose: readAs(style, COLOR_BY_PREVIOUS_CLOSE_KEY, values, isBooleanValue),
    colors: readAs(style, COLORS_KEY, values, isColorPairValue),
  };
}

function baselineAppearance(values: BarStyleSettingValues): BaselineAppearance {
  return {
    style: 'baseline',
    priceSource: readAs('baseline', PRICE_SOURCE_KEY, values, isPriceSource),
    baseLevel: readAs('baseline', BASE_LEVEL_KEY, values, isNumberValue),
    topLine: readAs('baseline', TOP_LINE_KEY, values, isStringValue),
    topFill: readAs('baseline', TOP_FILL_KEY, values, isStringValue),
    bottomLine: readAs('baseline', BOTTOM_LINE_KEY, values, isStringValue),
    bottomFill: readAs('baseline', BOTTOM_FILL_KEY, values, isStringValue),
    lineWidth: readAs('baseline', LINE_WIDTH_KEY, values, isBarStyleLineWidth),
  };
}

function highLowAppearance(values: BarStyleSettingValues): HighLowAppearance {
  return {
    style: 'highLow',
    body: readAs('highLow', BODY_KEY, values, isToggledColorValue),
    borders: readAs('highLow', BORDERS_KEY, values, isToggledColorValue),
    labels: readAs('highLow', LABELS_KEY, values, isToggledColorValue),
  };
}

function heikinAshiAppearance(values: BarStyleSettingValues): HeikinAshiAppearance {
  return {
    style: 'heikinAshi',
    candles: candleAppearanceOf(values),
    realPrices: readAs('heikinAshi', REAL_PRICES_ON_PRICE_SCALE_KEY, values, isBooleanValue),
  };
}

function volumeCandlesAppearance(values: BarStyleSettingValues): VolumeCandlesAppearance {
  return {
    style: 'volumeCandles',
    candles: candleAppearanceOf(values),
    widthSensitivity: readWidthSensitivity(values),
  };
}

function renkoAppearance(values: BarStyleSettingValues): RenkoAppearance {
  return {
    style: 'renko',
    candles: candleAppearanceOf(values),
    boxMethod: readAs('renko', BOX_METHOD_KEY, values, isBoxMethod),
    atrLength: readAs('renko', ATR_LENGTH_KEY, values, isNumberValue),
    boxSize: readAs('renko', BOX_SIZE_KEY, values, isNumberValue),
    percentage: readAs('renko', PERCENTAGE_KEY, values, isNumberValue),
    wicks: readAs('renko', WICKS_KEY, values, isBooleanValue),
  };
}

function lineBreakAppearance(values: BarStyleSettingValues): LineBreakAppearance {
  return {
    style: 'lineBreak',
    candles: candleAppearanceOf(values),
    lines: readAs('lineBreak', LINES_KEY, values, isNumberValue),
  };
}

function kagiAppearance(values: BarStyleSettingValues): KagiAppearance {
  return {
    style: 'kagi',
    reversalMethod: readAs('kagi', REVERSAL_METHOD_KEY, values, isBoxMethod),
    atrLength: readAs('kagi', ATR_LENGTH_KEY, values, isNumberValue),
    reversal: readAs('kagi', REVERSAL_KEY, values, isNumberValue),
    percentage: readAs('kagi', PERCENTAGE_KEY, values, isNumberValue),
    yangColor: readAs('kagi', YANG_COLOR_KEY, values, isStringValue),
    yangLineWidth: readAs('kagi', YANG_WIDTH_KEY, values, isBarStyleLineWidth),
    yinColor: readAs('kagi', YIN_COLOR_KEY, values, isStringValue),
    yinLineWidth: readAs('kagi', YIN_WIDTH_KEY, values, isBarStyleLineWidth),
  };
}

function pointFigureAppearance(values: BarStyleSettingValues): PointFigureAppearance {
  return {
    style: 'pointFigure',
    source: readAs('pointFigure', SOURCE_KEY, values, isPointFigureSource),
    boxMethod: readAs('pointFigure', BOX_METHOD_KEY, values, isBoxMethod),
    atrLength: readAs('pointFigure', ATR_LENGTH_KEY, values, isNumberValue),
    boxSize: readAs('pointFigure', BOX_SIZE_KEY, values, isNumberValue),
    percentage: readAs('pointFigure', PERCENTAGE_KEY, values, isNumberValue),
    reversal: readAs('pointFigure', REVERSAL_KEY, values, isNumberValue),
    upColor: readAs('pointFigure', UP_COLOR_KEY, values, isStringValue),
    downColor: readAs('pointFigure', DOWN_COLOR_KEY, values, isStringValue),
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
