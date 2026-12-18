/**
 * The rows of a pane: the drawings, the pane's indicators and its baseline row — the price pane's bars, or the
 * indicator of a pane of its own — in one paint order.
 *
 * Every row carries the height (`zOrder`) the chart paints it at. The baseline row sits at zero, so a positive height
 * paints over it and a negative one paints under it, and a greater height paints over a smaller one. The tree
 * therefore lists one order, highest height first, so every row is painted over the rows listed under it: moving a
 * drawing past an indicator, or an indicator past the baseline, moves it on the chart.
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

/** A pane's baseline paints at zero: rows above it paint over it, rows below it paint under it. */
const BASELINE_Z_ORDER = 0;

/** One indicator the price pane draws: the saved entry and the plugin that draws it. */
type PricePaneIndicator = ReturnType<typeof objectTreeIndicatorPanes>['pricePane'][number];

/** One indicator that draws in a pane of its own: the saved entry and the plugin that draws it. */
export type OwnPaneIndicator = ReturnType<typeof objectTreeIndicatorPanes>['ownPanes'][number];

/**
 * One row of the tree's pane list: a layer of the drawing host (a drawing or the bars), an indicator the price pane
 * draws, or the indicator of an own pane, the baseline its pane's drawings stand around as the price pane's do
 * around the bars.
 */
export type PricePaneRow =
  | { readonly kind: 'layer'; readonly layer: ChartLayerEntry; readonly zOrder: number }
  | { readonly kind: 'indicator'; readonly indicator: PricePaneIndicator; readonly zOrder: number }
  | { readonly kind: 'paneIndicator'; readonly indicator: OwnPaneIndicator; readonly zOrder: number };

/** The heights a row move changed, split by the pane content they belong to; a key is left out when it has none. */
export interface PricePaneRowEdits {
  readonly drawings?: readonly DrawingZOrder[];
  readonly indicators?: ReadonlyMap<string, number>;
}

/**
 * Where a paint-order command moves a row: front and back are the ends of the row's own side of the pane's baseline,
 * and forward and backward are one row toward them, so no command ever crosses the baseline.
 */
export type PricePaneVisualOrderDirection = 'front' | 'forward' | 'backward' | 'back';

/** The first and last index of one side of a pane's baseline: every row while no baseline row is listed. */
interface RowSide {
  readonly first: number;
  readonly last: number;
}

/**
 * The rows of the price pane, highest height first: the drawings the price pane paints, which are the layers no own
 * pane holds, and the price pane's indicators.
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
    ...layers.filter((layer) => paneOfLayer(layer) === undefined).map(layerRow),
    ...pricePaneIndicators.map((indicator) => indicatorRow(indicator, heights)),
  ];
  return rowsInPaintOrder(rows);
}

/**
 * The rows of one indicator's own pane, highest height first: the drawings saved on that pane around the indicator
 * itself, which is the pane's baseline as the bars are the price pane's. Empty while the saved indicators hold no
 * own-pane indicator with that instance id.
 */
export function indicatorPaneRows(
  layers: readonly ChartLayerEntry[],
  saved: readonly SavedIndicator[],
  instanceId: string,
): readonly PricePaneRow[] {
  const indicator = ownPaneIndicator(saved, instanceId);
  if (indicator === undefined) {
    return [];
  }
  const rows: readonly PricePaneRow[] = [
    ...layers.filter((layer) => paneOfLayer(layer) === instanceId).map(layerRow),
    { kind: 'paneIndicator', indicator, zOrder: BASELINE_Z_ORDER },
  ];
  return rowsInPaintOrder(rows);
}

/** The rows of one pane: the price pane's while no pane id is given, else the own pane that id names. */
export function paneRows(
  layers: readonly ChartLayerEntry[],
  saved: readonly SavedIndicator[],
  paneId?: string,
): readonly PricePaneRow[] {
  return paneId === undefined ? pricePaneRows(layers, saved) : indicatorPaneRows(layers, saved, paneId);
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
 * The row index a paint-order command moves the row at `index` to, kept on its own side of the pane's baseline: the
 * rows over it are the ones listed before the baseline row and the rows under it the ones listed after it. A command
 * that would leave the order as it is names no row — the row already holds that end, or the baseline row is next —
 * and so do the baseline row itself and an index outside the rows.
 */
export function visualOrderTargetIndex(
  rows: readonly PricePaneRow[],
  index: number,
  direction: PricePaneVisualOrderDirection,
): number | undefined {
  if (!isRowIndex(rows, index) || isBaselineRow(rows[index])) {
    return undefined;
  }
  const targetIndex = targetIndexOnSide(index, sideOf(rows, index), direction);
  return targetIndex === index ? undefined : targetIndex;
}

/**
 * The greatest height the rows paint at, which is the height of the pane's topmost row. The baseline row holds it at
 * least at zero, so an item added over the pane's rows lands on a positive height.
 */
export function highestPricePaneZOrder(rows: readonly PricePaneRow[]): number {
  return rows.reduce((highest, row) => Math.max(highest, row.zOrder), BASELINE_Z_ORDER);
}

/** Whether an index addresses one of the rows, which a command of an index outside them does not. */
function isRowIndex(rows: readonly PricePaneRow[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < rows.length;
}

/** Whether a row is its pane's baseline, which lists between the rows painted over it and the ones under it. */
function isBaselineRow(row: PricePaneRow): boolean {
  return row.kind === 'paneIndicator' || (row.kind === 'layer' && row.layer.kind === 'bars');
}

/** The side of the baseline the row at `index` is on, as the first and last index of that side. */
function sideOf(rows: readonly PricePaneRow[], index: number): RowSide {
  const baselineIndex = rows.findIndex(isBaselineRow);
  if (baselineIndex < 0) {
    return { first: 0, last: rows.length - 1 };
  }
  if (index < baselineIndex) {
    return { first: 0, last: baselineIndex - 1 };
  }
  return { first: baselineIndex + 1, last: rows.length - 1 };
}

/** Where the command lands from `index` on its side: one of its ends, or one row toward one of them. */
function targetIndexOnSide(index: number, side: RowSide, direction: PricePaneVisualOrderDirection): number {
  switch (direction) {
    case 'front':
      return side.first;
    case 'back':
      return side.last;
    case 'forward':
      return Math.max(index - 1, side.first);
    case 'backward':
      return Math.min(index + 1, side.last);
  }
}

/**
 * The rows in paint order, highest height first, as the shared order decides it: at one height a drawing paints over
 * the baseline and the baseline over an indicator, and rows of one height keep the order they arrive in. Each item
 * is looked up among the items the rows made, so the merged order hands back the rows themselves.
 */
function rowsInPaintOrder(rows: readonly PricePaneRow[]): readonly PricePaneRow[] {
  const items = rows.map(pricePaneItem);
  return mergePricePane(items).map((item) => rows[items.indexOf(item)]);
}

/** The own pane a layer paints in: the bars belong to the price pane, so they name none. */
function paneOfLayer(layer: ChartLayerEntry): string | undefined {
  return layer.kind === 'bars' ? undefined : layer.record.paneId;
}

/** The indicator of one own pane, which the price pane's rows leave out; undefined while no own pane has that id. */
function ownPaneIndicator(saved: readonly SavedIndicator[], instanceId: string): OwnPaneIndicator | undefined {
  return objectTreeIndicatorPanes(saved).ownPanes.find((indicator) => indicator.saved.instanceId === instanceId);
}

/** The row of one layer of the drawing host, at the height it paints at. */
function layerRow(layer: ChartLayerEntry): PricePaneRow {
  return { kind: 'layer', layer, zOrder: layerHeight(layer) };
}

/** The height of one layer: the bars paint at zero and a drawing at the height the engine gave it. */
function layerHeight(layer: ChartLayerEntry): number {
  return layer.kind === 'bars' ? BASELINE_Z_ORDER : drawingHeight(layer.record);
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
  return heights.get(instanceId) ?? BASELINE_Z_ORDER;
}

/** The item the shared order knows one row by: what the row holds and the height it paints at. */
function pricePaneItem(row: PricePaneRow): PricePaneItem {
  if (row.kind === 'indicator') {
    const instanceId = row.indicator.saved.instanceId;
    return { ref: { kind: 'indicator', instanceId }, zOrder: row.zOrder };
  }
  if (row.kind === 'paneIndicator') {
    // An own pane's indicator is that pane's baseline, whose height never changes, so the shared order holds it in
    // place as it holds the price pane's bars.
    return { ref: { kind: 'bars' }, zOrder: row.zOrder };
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
