import type { ISeriesApi, PriceFormat, SeriesType } from 'lightweight-charts';

/**
 * One layer of the price pane's paint order: an indicator, which paints its plots, or a series the pane places
 * directly, such as an empty series the drawings paint from.
 */
export type PricePaneLayer =
  | { readonly kind: 'indicator'; readonly instanceId: string }
  | { readonly kind: 'series'; readonly series: ISeriesApi<SeriesType> };

/**
 * The price pane's paint order: the layers topmost first, and how many of the leading ones paint over the price bars.
 * The rest paint under the candles, which is the side the object tree's bars row gives them.
 */
export interface PricePaneLayerOrder {
  readonly topFirst: readonly PricePaneLayer[];
  readonly aboveBars: number;
}

/** What the order reads of one shown indicator: the plots it paints. */
export interface PlaceableIndicator {
  readonly series: readonly ISeriesApi<SeriesType>[];
}

/**
 * The order that puts a series over every other one in its pane. The library clamps an order past the end of
 * the pane's series, so a plot never has to know how many series its pane holds.
 */
const TOP_PAINT_ORDER = Number.MAX_SAFE_INTEGER;

/** The order that puts a series under every other one in its pane, which draws it under the candles. */
const BOTTOM_PAINT_ORDER = 0;

/** The layer order the layer starts on: no layer listed, so the pane keeps the order the chart gave it. */
export const EMPTY_LAYER_ORDER: PricePaneLayerOrder = { topFirst: [], aboveBars: 0 };

/** The series a layer places: the plots of an indicator, or the one series the layer names. */
function seriesOf(
  layer: PricePaneLayer,
  shownById: ReadonlyMap<string, PlaceableIndicator>,
): readonly ISeriesApi<SeriesType>[] {
  if (layer.kind === 'series') {
    return [layer.series];
  }
  return shownById.get(layer.instanceId)?.series ?? [];
}

/**
 * Places every series of `layer` at `order`, at the pane's foot or at its top, and a series told a price format takes
 * it first. The library writes the pane's price axis with the format of the series the pane lists first, so a series
 * that goes under the candles carries their format and the axis keeps labelling prices for the candles.
 */
function placeLayer(
  layer: PricePaneLayer,
  order: number,
  shownById: ReadonlyMap<string, PlaceableIndicator>,
  priceFormat?: PriceFormat,
): void {
  for (const series of seriesOf(layer, shownById)) {
    if (priceFormat !== undefined) {
      series.applyOptions({ priceFormat });
    }
    series.setSeriesOrder(order);
  }
}

/**
 * Puts the layers around the price bars: the ones under the bars drop to the pane's foot, each over the one listed
 * after it, and then the ones over the bars rise to its top in the same way. Both passes work bottom row first, so
 * each step leaves the series placed before it where it belongs.
 */
export function applyPricePaneLayerOrder(
  order: PricePaneLayerOrder,
  shownById: ReadonlyMap<string, PlaceableIndicator>,
  priceFormat: PriceFormat,
): void {
  const { topFirst, aboveBars } = order;
  for (const layer of topFirst.slice(aboveBars)) {
    placeLayer(layer, BOTTOM_PAINT_ORDER, shownById, priceFormat);
  }
  for (const layer of topFirst.slice(0, aboveBars).reverse()) {
    placeLayer(layer, TOP_PAINT_ORDER, shownById);
  }
}
