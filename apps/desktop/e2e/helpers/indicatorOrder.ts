import { expect, type Page } from '@playwright/test';
import { readSavedIndicators, type SavedIndicator } from '../../src/features/chart/chartSettings/savedIndicators';
import { pricePaneIndicatorZOrders } from '../../src/features/indicators/indicatorPaintOrder';
import { findChartIndicatorPlugin } from '../../src/features/indicators/registry';
import { drawnIndicators } from './indicatorFrames';
import { indicatorRows } from './indicatorObjectTree';
import { storedIndicators } from './savedIndicators';

/** The names of the price-pane indicator rows of the object tree, top to bottom. */
export function indicatorRowNames(page: Page): Promise<Array<string | null>> {
  return indicatorRows(page)
    .locator('.object-tree-row-label')
    .evaluateAll((labels) => labels.map((label) => label.textContent));
}

/**
 * The saved indicators' instance ids, in the order the chart's settings document stores them. The list order is no
 * longer the paint order, which the heights store: `savedPaintOrder` reads that one. The order is read from the
 * document the backend holds, so it reads the same before and after a reload, whatever this page load has saved so
 * far.
 */
export async function savedIndicatorOrder(page: Page): Promise<string[]> {
  const saved = readSavedIndicators(await storedIndicators(page)) ?? [];
  return saved.map((indicator: SavedIndicator) => indicator.instanceId);
}

/**
 * The instance ids of the stored price-pane indicators, highest saved height first: the order of the object tree's
 * rows once a move has saved their heights, which the chart paints top first.
 */
export async function savedPaintOrder(page: Page): Promise<string[]> {
  const saved = readSavedIndicators(await storedIndicators(page)) ?? [];
  const pricePane = saved.filter((indicator) => findChartIndicatorPlugin(indicator.definitionId)?.pane === 'overlay');
  const heights = pricePaneIndicatorZOrders(pricePane);
  return pricePane
    .map((indicator) => indicator.instanceId)
    .sort((left, right) => heightOf(heights, right) - heightOf(heights, left));
}

/** The height one price-pane indicator paints at, which the order holds for every entry it was given. */
function heightOf(heights: ReadonlyMap<string, number>, instanceId: string): number {
  return heights.get(instanceId) ?? 0;
}

/** The index one indicator's plots hold among its pane's series: the greater it is, the higher it paints. */
export async function seriesOrderOf(page: Page, instanceId: string): Promise<number | null> {
  const drawn = await drawnIndicators(page);
  return drawn.find((indicator) => indicator.id === instanceId)?.seriesOrder ?? null;
}

/** The series type the anchor candle series draws with, which the price pane's paint order is read against. */
const CANDLE_SERIES_TYPE = 'Candlestick';

/**
 * The index the price bars hold among the price pane's series: the same order `seriesOrderOf` reads, so a series
 * with a greater index paints over the candles and one with a smaller index under them.
 */
export async function barsSeriesOrder(page: Page): Promise<number> {
  return pricePaneSeriesIndex(page, CANDLE_SERIES_TYPE);
}

/**
 * The index the price pane draws `seriesType` at, which is the series order a bar style's own series holds there;
 * -1 while the pane draws no such series.
 */
export async function pricePaneSeriesIndex(page: Page, seriesType: string): Promise<number> {
  const types = await page.evaluate(() => window.__chartTest!.priceSeriesTypes());
  return types.indexOf(seriesType);
}

/** Whether the chart paints the plots of `instanceId` over the price bars; false while it draws no plot there. */
export async function paintsOverBars(page: Page, instanceId: string): Promise<boolean> {
  const order = await seriesOrderOf(page, instanceId);
  return order !== null && order > (await barsSeriesOrder(page));
}

/**
 * Whether the chart paints the plot of `instanceId` over the series `seriesType` names, which is the one the chosen
 * bar style draws in the price bars' place; false while either series is missing from the price pane.
 */
export async function paintsOverBarStyle(page: Page, instanceId: string, seriesType: string): Promise<boolean> {
  const barsIndex = await pricePaneSeriesIndex(page, seriesType);
  const order = await seriesOrderOf(page, instanceId);
  return barsIndex !== -1 && order !== null && order > barsIndex;
}

/** Whether the chart paints `top` over `under`: the saved order's first is the higher series order. */
export async function paintsOver(page: Page, top: string, under: string): Promise<boolean> {
  const [topOrder, underOrder] = [await seriesOrderOf(page, top), await seriesOrderOf(page, under)];
  return topOrder !== null && underOrder !== null && topOrder > underOrder;
}

/**
 * Waits for the chart to save the heights that put `top` over `under` (the only two indicators) and to paint it over
 * it, which a greater height does.
 */
export async function expectPaintedOnTop(page: Page, top: string, under: string): Promise<void> {
  await expect.poll(() => savedPaintOrder(page)).toEqual([top, under]);
  await expect.poll(() => paintsOver(page, top, under)).toBe(true);
}
