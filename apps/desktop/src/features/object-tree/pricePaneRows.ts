/**
 * The price pane's rows: the drawings, the price pane's indicators and the bars, in one paint order.
 *
 * Every row carries the height (`zOrder`) the chart paints it at. The bars sit at zero, so a positive height paints
 * over the bars and a negative one paints under them, and a greater height paints over a smaller one. The tree
 * therefore lists one order, highest height first, so every row is painted over the rows listed under it: moving a
 * drawing past an indicator, or an indicator past the bars, moves it on the chart.
 *
 * Moving a row renumbers the whole list of heights; the caller writes the heights that changed to the drawings and to
 * the indicators, and the chart then paints the pane in exactly the order the tree lists.
 */
import type { SavedIndicator } from '../chart/chartSettings/savedIndicators';
import type { ChartLayerEntry } from '../chart/engine/drawings/chartDrawings';
import type { ChartDrawingRecord } from '../chart/engine/drawings/drawingRecord';
import type { DrawingZOrder } from '../chart/engine/drawings/drawingStack';
import {
  mergePricePane,
  movedZOrders,
  type PricePaneItem,
  type PricePaneRef,
  Z_ORDER_STEP,
} from '../chart/engine/surface/pricePaneOrder';
import { pricePaneIndicatorZOrders } from '../indicators/indicatorPaintOrder';
import { objectTreeIndicatorPanes } from './objectTreeIndicatorEntries';

/** The bars are the baseline: rows above them paint over them, rows below them paint under them. */
const BARS_Z_ORDER = 0;

/** One indicator the price pane draws: the saved entry and the plugin that draws it. */
type PricePaneIndicator = ReturnType<typeof objectTreeIndicatorPanes>['pricePane'][number];

/** One row of the tree's price-pane list: a layer of the drawing host (a drawing or the bars) or an indicator. */
export type PricePaneRow =
  | { readonly kind: 'layer'; readonly layer: ChartLayerEntry; readonly zOrder: number }
  | { readonly kind: 'indicator'; readonly indicator: PricePaneIndicator; readonly zOrder: number };

/** The heights a row move changed, split by the pane content they belong to; a key is left out when it has none. */
export interface PricePaneRowEdits {
  readonly drawings?: readonly DrawingZOrder[];
  readonly indicators?: ReadonlyMap<string, number>;
}

/**
 * The rows of the price pane, highest height first.
 *
 * The drawings and the price-pane indicators paint at the heights they were saved with; a drawing saved before
 * drawings had heights paints one legacy step from the bars, on the side it was saved on, so it does not jump when
 * heights arrive. The bars paint at zero.
 */
export function pricePaneRows(
  layers: readonly ChartLayerEntry[],
  saved: readonly SavedIndicator[],
): readonly PricePaneRow[] {
  const pricePaneIndicators = objectTreeIndicatorPanes(saved).pricePane;
  const heights = pricePaneIndicatorZOrders(pricePaneIndicators.map((indicator) => indicator.saved));
  const rows: readonly PricePaneRow[] = [
    ...layers.map(layerRow),
    ...pricePaneIndicators.map((indicator) => indicatorRow(indicator, heights)),
  ];
  return rowsInPaintOrder(rows);
}

/**
 * The heights to write after moving the row at `fromIndex` to `toIndex`: only the heights that move changed, so
 * moving a row onto itself or outside the rows writes nothing at all.
 */
export function pricePaneRowEdits(
  rows: readonly PricePaneRow[],
  fromIndex: number,
  toIndex: number,
): PricePaneRowEdits {
  const items = rows.map(pricePaneItem);
  const movedItems = movedZOrders(items, fromIndex, toIndex);
  if (movedItems === undefined) {
    return {};
  }
  const previousHeights = new Map(items.map((item) => [refKey(item.ref), item.zOrder]));
  const drawings: DrawingZOrder[] = [];
  const indicators = new Map<string, number>();
  for (const movedItem of movedItems) {
    if (previousHeights.get(refKey(movedItem.ref)) === movedItem.zOrder) {
      continue;
    }
    if (movedItem.ref.kind === 'drawing') {
      const { toolId, drawingId } = movedItem.ref;
      drawings.push({ ref: { toolId, drawingId }, zOrder: movedItem.zOrder });
    }
    if (movedItem.ref.kind === 'indicator') {
      indicators.set(movedItem.ref.instanceId, movedItem.zOrder);
    }
  }
  const edits: { drawings?: readonly DrawingZOrder[]; indicators?: ReadonlyMap<string, number> } = {};
  if (drawings.length > 0) {
    edits.drawings = drawings;
  }
  if (indicators.size > 0) {
    edits.indicators = indicators;
  }
  return edits;
}

/**
 * The rows in paint order, highest height first, as the shared order decides it: at one height a drawing paints over
 * the bars and the bars over an indicator, and rows of one height keep the order they arrive in. Each item is looked
 * up among the items the rows made, so the merged order hands back the rows themselves.
 */
function rowsInPaintOrder(rows: readonly PricePaneRow[]): readonly PricePaneRow[] {
  const items = rows.map(pricePaneItem);
  return mergePricePane(items).map((item) => rows[items.indexOf(item)]);
}

/** The row of one layer of the drawing host, at the height it paints at. */
function layerRow(layer: ChartLayerEntry): PricePaneRow {
  return { kind: 'layer', layer, zOrder: layerHeight(layer) };
}

/** The height of one layer: the bars paint at zero and a drawing at the height the engine gave it. */
function layerHeight(layer: ChartLayerEntry): number {
  return layer.kind === 'bars' ? BARS_Z_ORDER : drawingHeight(layer.record);
}

/**
 * The height of one drawing: the one the engine saved with it, or else one legacy step from the bars on the side the
 * drawing was saved on.
 */
function drawingHeight(record: ChartDrawingRecord): number {
  if (record.zOrder !== undefined) {
    return record.zOrder;
  }
  return record.belowBars === true ? -Z_ORDER_STEP : Z_ORDER_STEP;
}

/** The row of one price-pane indicator, at the height the price pane's order gives it. */
function indicatorRow(indicator: PricePaneIndicator, heights: ReadonlyMap<string, number>): PricePaneRow {
  return { kind: 'indicator', indicator, zOrder: indicatorHeight(heights, indicator.saved.instanceId) };
}

/** The height read for that instance id, which the price pane's order gives every price-pane entry it is passed. */
function indicatorHeight(heights: ReadonlyMap<string, number>, instanceId: string): number {
  return heights.get(instanceId) ?? BARS_Z_ORDER;
}

/** The item the shared order knows one row by: what the row holds and the height it paints at. */
function pricePaneItem(row: PricePaneRow): PricePaneItem {
  if (row.kind === 'indicator') {
    const instanceId = row.indicator.saved.instanceId;
    return { ref: { kind: 'indicator', instanceId }, zOrder: row.zOrder };
  }
  const { layer } = row;
  if (layer.kind === 'bars') {
    return { ref: { kind: 'bars' }, zOrder: row.zOrder };
  }
  const { toolId, id } = layer.record;
  return { ref: { kind: 'drawing', toolId, drawingId: id }, zOrder: row.zOrder };
}

/** What tells the rows' refs apart: ids repeat across kinds and tools, so the kind and the tool come along. */
function refKey(ref: PricePaneRef): string {
  switch (ref.kind) {
    case 'drawing':
      return `drawing:${ref.toolId}:${ref.drawingId}`;
    case 'indicator':
      return `indicator:${ref.instanceId}`;
    case 'bars':
      return 'bars';
  }
}
