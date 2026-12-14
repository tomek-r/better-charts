import { MismatchDirection, type IChartApi, type Logical } from 'lightweight-charts';

/** The one series read a value lookup needs: the point a series holds at one logical index. */
interface SeriesPointSource {
  dataByIndex(index: number, mismatchDirection: MismatchDirection): unknown;
}

/** A point that carries a number: its value, and the colour the frame gave it when it gave one. */
export interface NumericSeriesPoint {
  readonly value: number;
  readonly color: string | undefined;
}

/**
 * The point a series holds at one bar, reduced to the number it carries; null where the bar has no
 * point, or its point is whitespace or otherwise without a number.
 */
export function numericPointAt(series: SeriesPointSource, index: number): NumericSeriesPoint | null {
  const point = series.dataByIndex(index, MismatchDirection.None);
  if (point === null || typeof point !== 'object') {
    return null;
  }
  const value = 'value' in point ? point.value : undefined;
  if (typeof value !== 'number') {
    return null;
  }
  return { value, color: colorOf(point) };
}

/** The colour the frame gave one point, when it gave one. */
function colorOf(point: object): string | undefined {
  if ('color' in point && typeof point.color === 'string') {
    return point.color;
  }
  return undefined;
}

/** One plotted point in pane CSS px: where it sits, and the colour its frame gave the point, when it gave one. */
export interface ChartPoint {
  readonly x: number;
  readonly y: number;
  readonly color: string | undefined;
}

/** The series a chart point needs: one bar's point, and the price its pane draws that point at. */
interface PricedSeriesSource extends SeriesPointSource {
  priceToCoordinate(price: number): number | null;
}

/**
 * The point series draws at bar index, in its pane CSS pixels; null where it draws none or the
 * chart has no coordinate for it. One numericPointAt read serves both the value and its colour.
 */
export function chartPointAt(
  chart: IChartApi | null,
  series: PricedSeriesSource | null,
  index: number,
): ChartPoint | null {
  const x = chart === null ? null : chart.timeScale().logicalToCoordinate(index as Logical);
  const point = series === null ? null : numericPointAt(series, index);
  const y = point === null || series === null ? null : series.priceToCoordinate(point.value);
  return x === null || y === null ? null : { x, y, color: point?.color };
}
