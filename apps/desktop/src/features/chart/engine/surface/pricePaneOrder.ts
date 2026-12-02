/**
 * The price pane paints the bars, the indicator series and the drawings in one shared order: every row has a
 * height, called a z-order, that grows away from the bars. The bars sit at height 0, so a row above them (a
 * positive height) paints over the bars and a row under them (a negative height) paints under them.
 *
 * Heights are whole numbers, because the store keeps a drawing's height as an optional integer and refuses to
 * save a set that breaks that shape. The order from before drawings had heights of their own puts neighbouring
 * drawings one Z_ORDER_STEP apart, which is room for a whole height for whatever that order places beside the
 * bars. A move renumbers the whole pane, since the app saves whole sets anyway.
 */

/** The room the legacy order leaves between neighbouring drawings, so the indicators the old order puts beside
 * the bars get whole heights in between. */
export const Z_ORDER_STEP = 1024;

/** The furthest height from the bars the store accepts, in either direction. */
export const MAX_Z_ORDER = 1_000_000;

/** What a row of the pane's paint order is: one drawing, one indicator series or the price bars. */
export type PricePaneRef =
  | { readonly kind: 'drawing'; readonly toolId: string; readonly drawingId: string }
  | { readonly kind: 'indicator'; readonly instanceId: string }
  | { readonly kind: 'bars' };

/** One row of the pane's paint order: what it is, and the height it paints at. */
export interface PricePaneItem {
  readonly ref: PricePaneRef;
  readonly zOrder: number;
}

/** A drawing as the order from before drawings had heights knew it: only that it sits, not how high. */
export interface LegacyDrawingRef {
  readonly toolId: string;
  readonly drawingId: string;
}

/** The order the price pane used before drawings had heights of their own. */
export interface LegacyPricePaneOrder {
  /** The drawings over the bars, bottom first, so the last one given is the topmost. */
  readonly drawingsOverBars: readonly LegacyDrawingRef[];
  /** The instance ids of the indicators over the bars, top first. */
  readonly indicatorsOverBars: readonly string[];
  /** The instance ids of the indicators under the bars, top first. */
  readonly indicatorsUnderBars: readonly string[];
  /** The drawings under the bars, bottom first. */
  readonly drawingsUnderBars: readonly LegacyDrawingRef[];
}

/** The bars row, which every price pane holds and every other height is measured from. */
const BARS_ROW: PricePaneItem = { ref: { kind: 'bars' }, zOrder: 0 };

/** Which row paints upper at one shared height: a drawing over the bars, and the bars over an indicator. */
const REF_RANK: Readonly<Record<PricePaneRef['kind'], number>> = { drawing: 0, bars: 1, indicator: 2 };

/** One row with the place it arrived in, so rows of one height keep the order they came in. */
interface ArrivedRow {
  readonly row: PricePaneItem;
  readonly arrival: number;
}

/** Whether a value is a height the store accepts: a whole number, away from 0, no further than MAX_Z_ORDER. */
export function isStoredZOrder(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= MAX_Z_ORDER;
}

/**
 * Merges the given rows into one paint order, top first: the highest height paints over the lower ones, a drawing
 * paints over the bars and the bars over an indicator at one shared height, and rows of one height keep the order
 * they arrived in. The rows given are left alone.
 */
export function mergePricePane(rows: readonly PricePaneItem[]): readonly PricePaneItem[] {
  return rows
    .map((row, arrival): ArrivedRow => ({ row, arrival }))
    .sort(compareByPaintOrder)
    .map(({ row }) => row);
}

function compareByPaintOrder(left: ArrivedRow, right: ArrivedRow): number {
  if (left.row.zOrder !== right.row.zOrder) {
    return right.row.zOrder - left.row.zOrder;
  }
  if (left.row.ref.kind !== right.row.ref.kind) {
    return REF_RANK[left.row.ref.kind] - REF_RANK[right.row.ref.kind];
  }
  return left.arrival - right.arrival;
}

/**
 * Renumbers a paint order as whole steps of 1 counting down from the top: 1 and up over the bars, 0 for the bars
 * themselves, -1 and down under them. A list without a bars row is read as all over the bars.
 */
export function renumberZOrders(sorted: readonly PricePaneItem[]): readonly PricePaneItem[] {
  const foundBars = sorted.findIndex((row) => row.ref.kind === 'bars');
  const barsIndex = foundBars < 0 ? sorted.length : foundBars;
  return sorted.map((row, index) => ({ ref: row.ref, zOrder: barsIndex - index }));
}

/** The paint order after moving one row, renumbered; undefined when that move changes nothing. */
export function movedZOrders(
  sorted: readonly PricePaneItem[],
  fromIndex: number,
  toIndex: number,
): readonly PricePaneItem[] | undefined {
  if (fromIndex === toIndex) {
    return undefined;
  }
  const rows = [...sorted];
  if (!isRowIndex(rows, fromIndex) || !isRowIndex(rows, toIndex)) {
    return undefined;
  }
  const [movedRow] = rows.splice(fromIndex, 1);
  rows.splice(toIndex, 0, movedRow);
  return renumberZOrders(rows);
}

function isRowIndex(rows: readonly PricePaneItem[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < rows.length;
}

/**
 * The heights the legacy order gives its rows, as whole numbers: the drawings one Z_ORDER_STEP apart from the
 * bars outwards, and the indicators spread over the room one step leaves beside the bars. The bars row comes
 * along at 0, so these rows can be merged with any other order as they are. The drawings come back in the order
 * given, the ones over the bars first.
 */
export function legacyZOrders(order: LegacyPricePaneOrder): readonly PricePaneItem[] {
  const underCount = order.drawingsUnderBars.length;
  return [
    ...order.drawingsOverBars.map((ref, rowIndex) => drawingRow(ref, (rowIndex + 1) * Z_ORDER_STEP)),
    ...order.drawingsUnderBars.map((ref, rowIndex) => drawingRow(ref, (rowIndex - underCount) * Z_ORDER_STEP)),
    BARS_ROW,
    ...indicatorRows(order.indicatorsOverBars, indicatorHeightOverBars),
    ...indicatorRows(order.indicatorsUnderBars, indicatorHeightUnderBars),
  ];
}

/** The height of the indicator at `rowIndex` of `rowCount` given top first, over the bars and just above them. */
function indicatorHeightOverBars(rowIndex: number, rowCount: number): number {
  return Math.max(1, Math.round(((rowCount - rowIndex) / (rowCount + 1)) * Z_ORDER_STEP));
}

/** The height of the indicator at `rowIndex` of `rowCount` given top first, under the bars and just below them. */
function indicatorHeightUnderBars(rowIndex: number, rowCount: number): number {
  return Math.min(-1, Math.round((-(rowIndex + 1) / (rowCount + 1)) * Z_ORDER_STEP));
}

function indicatorRows(
  indicators: readonly string[],
  heightOf: (rowIndex: number, rowCount: number) => number,
): readonly PricePaneItem[] {
  return indicators.map((instanceId, rowIndex) => ({
    ref: { kind: 'indicator', instanceId },
    zOrder: clampZOrder(heightOf(rowIndex, indicators.length)),
  }));
}

function drawingRow(ref: LegacyDrawingRef, zOrder: number): PricePaneItem {
  const { toolId, drawingId } = ref;
  return { ref: { kind: 'drawing', toolId, drawingId }, zOrder: clampZOrder(zOrder) };
}

/** Keeps an exported height inside the furthest one the store accepts, so the store keeps every set. */
function clampZOrder(zOrder: number): number {
  return Math.max(-MAX_Z_ORDER, Math.min(MAX_Z_ORDER, zOrder));
}
