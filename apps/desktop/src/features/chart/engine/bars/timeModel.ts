import type { RenderBar } from './renderBar';

/** The bar facts the time scale is derived from; written by BarSeriesController. */
export interface TimeModel {
  readonly bars: readonly RenderBar[];
  readonly timeframe: string;
  readonly intervalSeconds: number;
  /** The digits the chart's price format uses; omitted while the chart has not named one. */
  readonly pricePrecision?: number;
  lastBar(): RenderBar | undefined;
}
