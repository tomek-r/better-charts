import { MismatchDirection } from 'lightweight-charts';
import type { IndicatorFill, IndicatorFillEdge, IndicatorLevel } from './indicatorFrame';
import type { IndicatorPlotState } from './indicatorPlotState';
import { plotColorOf } from './indicatorPlotSeries';
import type { IndicatorPlotSeries } from './indicatorPlotStyles';
import { isValuePoint, pointColorOf } from './indicatorPoints';

/** One horizontal level as the dev hook shows it. */
export interface IndicatorLevelState {
  readonly title: string;
  readonly price: number;
  readonly color: string;
  readonly visible: boolean;
}

/** One filled band as the dev hook shows it: the two edges it spans, and the colour it is painted in. */
export interface IndicatorFillState {
  readonly from: IndicatorFillEdge;
  readonly to: IndicatorFillEdge;
  readonly color: string;
}

/** Every indicator the layer draws, in the order it was shown, as plain copies of its lines. */
export interface IndicatorLayerState {
  readonly id: string;
  readonly hidden: boolean;
  readonly plots: readonly IndicatorPlotState[];
  readonly levels: readonly IndicatorLevelState[];
  readonly fills: readonly IndicatorFillState[];
  /** The pane its first plot series is in: the price pane for an overlay, its own pane otherwise. */
  readonly paneIndex: number;
  /** Its own pane's height relative to the price pane; null for an overlay. */
  readonly paneHeight: number | null;
  /** Decimals its values are written with; null when the frame states none. */
  readonly precision: number | null;
  /** Whether its plots paint the selection handles of the selected indicator. */
  readonly selectionHandles: boolean;
  /**
   * The index its plots hold among the pane's series, which the library reports: the greater it is, the higher
   * it paints. Null while it draws no series.
   */
  readonly seriesOrder: number | null;
}

/** How tall one indicator's own pane is: its stretch factor over the price pane's, so the price pane's stays 1. */
export interface IndicatorPaneHeight {
  readonly instanceId: string;
  readonly paneHeight: number;
}

/** One plot's value at one bar and the colour it is drawn in. */
export interface IndicatorLegendValue {
  readonly value: number | null;
  readonly color: string;
}

/**
 * The legend's value for one plot at the bar with `logicalIndex`: the colour its point carries, and no
 * value where the plot has no point (a whitespace bar or a bar before it).
 */
export function legendValueOf(series: IndicatorPlotSeries, logicalIndex: number): IndicatorLegendValue {
  const color = plotColorOf(series);
  if (logicalIndex < 0) {
    return { value: null, color };
  }
  const point = series.dataByIndex(logicalIndex, MismatchDirection.None);
  if (point === null || !isValuePoint(point)) {
    return { value: null, color };
  }
  return { value: point.value, color: pointColorOf(point) ?? color };
}

export function levelStateOf(level: IndicatorLevel): IndicatorLevelState {
  return { title: level.title, price: level.price, color: level.color, visible: level.visible !== false };
}

export function fillStateOf(fill: IndicatorFill): IndicatorFillState {
  return { from: fill.from, to: fill.to, color: fill.color };
}
