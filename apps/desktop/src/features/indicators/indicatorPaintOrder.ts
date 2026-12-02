import type { IndicatorPaintOrder } from '../chart/engine/indicators/indicatorLayer';
import { paintsUnderBars, type SavedIndicator } from '../chart/chartSettings/savedIndicators';
import { legacyZOrders } from '../chart/engine/surface/pricePaneOrder';
import { findChartIndicatorPlugin } from './registry';

/** Whether the indicator draws in the price pane, the one pane its prices share with the price bars. */
function drawsInPricePane(saved: SavedIndicator): boolean {
  return findChartIndicatorPlugin(saved.definitionId)?.pane === 'overlay';
}

/**
 * The heights the price-pane indicators paint at, by instance id: the height each entry stores, or else the height
 * the order from before indicators had heights gives its list position and its side of the bars. The caller passes
 * the price-pane entries only, because an indicator of a pane of its own takes no place in this order.
 */
export function pricePaneIndicatorZOrders(pricePane: readonly SavedIndicator[]): ReadonlyMap<string, number> {
  const legacyHeights = legacyIndicatorZOrders(pricePane);
  const heights = new Map<string, number>();
  for (const saved of pricePane) {
    heights.set(saved.instanceId, saved.zOrder ?? heightOf(legacyHeights, saved.instanceId));
  }
  return heights;
}

/** The heights the legacy order gives those entries' list positions and sides of the bars, by instance id. */
function legacyIndicatorZOrders(pricePane: readonly SavedIndicator[]): ReadonlyMap<string, number> {
  const rows = legacyZOrders({
    drawingsOverBars: [],
    indicatorsOverBars: pricePane.filter((saved) => !paintsUnderBars(saved)).map((saved) => saved.instanceId),
    indicatorsUnderBars: pricePane.filter(paintsUnderBars).map((saved) => saved.instanceId),
    drawingsUnderBars: [],
  });
  const heights = new Map<string, number>();
  for (const row of rows) {
    if (row.ref.kind === 'indicator') {
      heights.set(row.ref.instanceId, row.zOrder);
    }
  }
  return heights;
}

/** The height read for that instance id, which the order it was read from gives every entry it holds. */
function heightOf(heights: ReadonlyMap<string, number>, instanceId: string): number {
  return heights.get(instanceId) ?? 0;
}

/**
 * The price pane's paint order for the indicators the chart shows: their heights decide it, the highest painting
 * over the lower ones, and entries of one height keep the saved order the object tree lists their rows in. The
 * count over the bars says how many of them paint over the candles. An indicator of a pane of its own is left out,
 * because nothing in the price pane paints over or under it.
 */
export function indicatorPaintOrder(shown: readonly SavedIndicator[]): IndicatorPaintOrder {
  const pricePane = shown.filter(drawsInPricePane);
  const heights = pricePaneIndicatorZOrders(pricePane);
  const topFirst = pricePane
    .map((saved) => saved.instanceId)
    .sort((left, right) => heightOf(heights, right) - heightOf(heights, left));
  return {
    topFirst,
    aboveBars: topFirst.filter((instanceId) => heightOf(heights, instanceId) > 0).length,
  };
}
