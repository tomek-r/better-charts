import type { AutoscaleInfoProvider, IChartApi, ISeriesApi } from 'lightweight-charts';
import type { ChartSeriesPrimitive } from '../surface/chartSeriesPrimitive';
import type { IndicatorLevel, IndicatorPlot } from './indicatorFrame';
import { visibleLevelPrices } from './indicatorLevels';
import { priceFormatOf } from './indicatorPanes';
import { IndicatorPlotHandles } from './indicatorPlotHandles';
import { IndicatorPlotMarkers, type IndicatorMarkerShape } from './indicatorPlotMarkers';
import { PLOT_STYLE_RULES, type IndicatorPlotSeries, type PlotStyleRule } from './indicatorPlotStyles';
import { closedBarsFloor, levelsRange } from './indicatorScaleFit';

/** The library's own names for its column and area series, which `seriesType()` reports back. */
const HISTOGRAM_SERIES_TYPE = 'Histogram';
const AREA_SERIES_TYPE = 'Area';

/** Each plot's marker primitive, keyed by its series so the primitive goes away with the series. */
const markerPrimitives = new WeakMap<IndicatorPlotSeries, IndicatorPlotMarkers>();

/** Each plot's selection handles, keyed the same way. */
const handlePrimitives = new WeakMap<IndicatorPlotSeries, IndicatorPlotHandles>();

/** Each plot's style rule, keyed by its series so the rule goes away with the series. */
const plotStyleRules = new WeakMap<IndicatorPlotSeries, PlotStyleRule>();

/**
 * Each plot's own scale base: the autoscale provider its series was created with, or the closed-bars
 * floor that replaced it, keyed by its series so it goes away with the series. A level range composes
 * over this one rather than over the last range it installed.
 */
const plotScaleBases = new WeakMap<IndicatorPlotSeries, AutoscaleInfoProvider>();

/**
 * Adds one plot's series at `paneIndex`, writing its values with `precision` decimals when the frame
 * states them. `priceLabelsVisible` writes each visible plot's last value on the price scale.
 */
export function addPlotSeries(
  chart: IChartApi,
  plot: IndicatorPlot,
  paneIndex: number | undefined,
  precision: number | null,
  priceLabelsVisible: boolean,
): IndicatorPlotSeries {
  const rule = PLOT_STYLE_RULES[plot.style];
  const series = rule.addSeries(chart, plot, paneIndex, priceLabelsVisible);
  recordScaleBase(series);
  applyPriceFormat(series, precision);
  applyClosedBarsFloor(series, plot, rule, chart);
  attachMarkers(series, rule.markerShape, plot.color);
  attachHandles(series);
  plotStyleRules.set(series, rule);
  return series;
}

/** Whether `series` draws columns from zero rather than a line. */
export function isHistogramPlotSeries(series: IndicatorPlotSeries): series is ISeriesApi<'Histogram'> {
  return series.seriesType() === HISTOGRAM_SERIES_TYPE;
}

/** Whether `series` shades the region under its line rather than drawing the line alone. */
function isAreaPlotSeries(series: IndicatorPlotSeries): series is ISeriesApi<'Area'> {
  return series.seriesType() === AREA_SERIES_TYPE;
}

/** Takes one plot off the chart, detaching its markers and handles first so no repaint reads a removed series. */
export function removePlotSeries(chart: IChartApi, series: IndicatorPlotSeries): void {
  detachRecordedPrimitive(series, markerPrimitives);
  detachRecordedPrimitive(series, handlePrimitives);
  chart.removeSeries(series);
}

/** Shows or hides the handles a plot draws while its indicator is the chart's selection. */
export function setPlotSeriesHandles(series: IndicatorPlotSeries, selected: boolean): void {
  handlePrimitives.get(series)?.setSelected(selected);
}

/**
 * Shows or hides one plot's series. A plot drawn without a line hides its whole series, while a line
 * keeps its series and hides only the line, so the levels and the fill it carries stay on the chart.
 */
export function setPlotSeriesHidden(series: IndicatorPlotSeries, hidden: boolean, plotVisible: boolean): void {
  if (plotStyleRuleOf(series).hidesWholeSeries) {
    series.applyOptions({ visible: !hidden && plotVisible });
    return;
  }
  series.applyOptions({ visible: !hidden });
}

/** A plot's colour: an area keeps it on its line, every other series reports it as `color`. */
export function plotColorOf(series: IndicatorPlotSeries): string {
  return isAreaPlotSeries(series) ? series.options().lineColor : series.options().color;
}

/**
 * Widens the pane's scale over `levelPrices`: the level lines `series` hosts then sit inside the pane
 * instead of running past its edge. Whatever provider the plot itself runs keeps deciding its own range,
 * so a plot whose values grow during its bar keeps the floor that holds its forming bar out.
 */
export function applyLevelsRange(series: IndicatorPlotSeries, levelPrices: readonly number[]): void {
  series.applyOptions({ autoscaleInfoProvider: levelsRange(plotScaleBases.get(series), levelPrices) });
}

/**
 * Widens the pane's scale over the levels `hostSeries` draws as visible lines, so a band as wide as the RSI's
 * stays inside the pane instead of running past its foot. The plots' own range still decides the rest,
 * and a level switched off, or an indicator hidden, holds nothing open.
 */
export function fitScaleToLevels(
  hostSeries: IndicatorPlotSeries | undefined,
  levels: readonly IndicatorLevel[],
  hidden: boolean,
): void {
  if (hostSeries === undefined || levels.length === 0) {
    return;
  }
  applyLevelsRange(hostSeries, visibleLevelPrices(levels, hidden));
}

/** The style rule `series` was created with; every series comes from `addPlotSeries`. */
export function plotStyleRuleOf(series: IndicatorPlotSeries): PlotStyleRule {
  const rule = plotStyleRules.get(series);
  if (rule === undefined) {
    throw new Error('A plot series was not created by addPlotSeries.');
  }
  return rule;
}

/** Gives `series` the markers its style draws, recording them so removal can detach them. */
function attachMarkers(series: IndicatorPlotSeries, shape: IndicatorMarkerShape | null, color: string): void {
  if (shape === null) {
    return;
  }
  const markers = new IndicatorPlotMarkers(shape, color);
  series.attachPrimitive(markers);
  markerPrimitives.set(series, markers);
}

/** Gives `series` the handles its indicator shows while selected, recorded so removal can detach them. */
function attachHandles(series: IndicatorPlotSeries): void {
  const handles = new IndicatorPlotHandles();
  series.attachPrimitive(handles);
  handlePrimitives.set(series, handles);
}

/** Detaches the primitive one record holds for `series`, if it holds one. */
function detachRecordedPrimitive<Primitive extends ChartSeriesPrimitive>(
  series: IndicatorPlotSeries,
  primitives: WeakMap<IndicatorPlotSeries, Primitive>,
): void {
  const primitive = primitives.get(series);
  if (primitive === undefined) {
    return;
  }
  series.detachPrimitive(primitive);
  primitives.delete(series);
}

/**
 * Records the autoscale provider `series` was created with as its scale base, so a level range composes
 * over it: a style whose provider keeps a base price on the scale, as stems does, keeps it that way.
 */
function recordScaleBase(series: IndicatorPlotSeries): void {
  const provider = series.options().autoscaleInfoProvider;
  if (provider !== undefined && provider !== null) {
    plotScaleBases.set(series, provider);
  }
}

/**
 * Raises the plot's scale floor over the low value of its forming bar: a plot that only grows while its
 * bar forms would otherwise squash the pane on the bar's first ticks. A plot drawn from zero already
 * stands on the pane's foot, so its columns and stems keep their own anchor.
 */
function applyClosedBarsFloor(
  series: IndicatorPlotSeries,
  plot: IndicatorPlot,
  rule: PlotStyleRule,
  chart: IChartApi,
): void {
  if (plot.growsDuringBar !== true || rule.drawsFromZero) {
    return;
  }
  const floor = closedBarsFloor(series, chart);
  plotScaleBases.set(series, floor);
  series.applyOptions({ autoscaleInfoProvider: floor });
}

/** `series` writing its values with `precision` decimals when the frame states them. */
function applyPriceFormat(series: IndicatorPlotSeries, precision: number | null): void {
  const priceFormat = priceFormatOf(precision);
  if (priceFormat !== undefined) {
    series.applyOptions({ priceFormat });
  }
}
