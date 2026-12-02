/**
 * The price pane's z-order: one height per row — a drawing, an indicator or the price bars. A greater height paints
 * over a smaller one, the bars hold 0 and a negative height paints under them, so a row's side of the bars is the sign
 * of its height and no longer a saved flag beside a second order in the settings document.
 *
 * Everything here is pure: the functions read and return rows, and the caller owns what the chart and the saved
 * settings make of them. The heights are the same numbers the pane's two orders imply today, which is why a switch to
 * this model leaves every row where it paints now.
 */

/** One thing a price pane paints, as the object tree's rows list it. */
export type PricePaneRef =
  | { readonly kind: 'drawing'; readonly toolId: string; readonly drawingId: string }
  | { readonly kind: 'indicator'; readonly instanceId: string }
  | { readonly kind: 'bars' };

/** One price-pane row with the height it paints at; a greater height paints over a smaller one. */
export interface PricePaneItem {
  readonly ref: PricePaneRef;
  readonly zOrder: number;
}

/** A drawing as the chart's layer list names it: the tool that draws it and the drawing's own id. */
export interface LegacyDrawingRef {
  readonly toolId: string;
  readonly drawingId: string;
}

/** The price pane as the app orders it today, before the heights take over. */
export interface LegacyPricePaneOrder {
  /** The drawings over the bars, bottom first, as the chart's layer list holds them. */
  readonly drawingsOverBars: readonly LegacyDrawingRef[];
  /** The drawings under the bars, bottom first. */
  readonly drawingsUnderBars: readonly LegacyDrawingRef[];
  /** The price-pane indicators over the bars, top first, as the settings document holds them. */
  readonly indicatorsOverBars: readonly string[];
  /** The price-pane indicators under the bars, top first. */
  readonly indicatorsUnderBars: readonly string[];
}

/** The bars' height, which every other height is measured from and which only the bars hold. */
const BARS_Z_ORDER = 0;

/** The narrowest gap a moved row may take a height in; under it the midpoint is too small to halve again. */
const MIN_Z_ORDER_GAP = 2 ** -20;

/** How rows of one height stand, so a merge is total: the drawing keeps the top, the bars the middle. */
const KIND_TIE_ORDER: Readonly<Record<PricePaneRef['kind'], number>> = { drawing: 0, bars: 1, indicator: 2 };

/** The bars' row, which every price pane holds. */
const BARS_ROW: PricePaneItem = { ref: { kind: 'bars' }, zOrder: BARS_Z_ORDER };

function drawingRow({ toolId, drawingId }: LegacyDrawingRef, zOrder: number): PricePaneItem {
  return { ref: { kind: 'drawing', toolId, drawingId }, zOrder };
}

function indicatorRow(instanceId: string, zOrder: number): PricePaneItem {
  return { ref: { kind: 'indicator', instanceId }, zOrder };
}

/** The height of the `rowIndex`th indicator over the bars, top first: the topmost sits just under the drawings. */
function overBarsZOrder(rowIndex: number, rowCount: number): number {
  return (rowCount - rowIndex) / (rowCount + 1);
}

/** The height of the `rowIndex`th indicator under the bars, top first: the topmost sits just under the bars. */
function underBarsZOrder(rowIndex: number, rowCount: number): number {
  return -(rowIndex + 1) / (rowCount + 1);
}

/**
 * The heights the rows stand at under the two orders the app keeps today: the chart's layer list, whose drawings
 * count away from the bars in whole steps, and the indicators' saved order, which fills the room between the bars and
 * the nearest drawing so that no indicator jumps over a drawing when the pane moves to one order.
 *
 * The heights are not returned in row order; merge them with `mergePricePane` to read the rows as the tree lists them.
 */
export function legacyZOrders(legacy: LegacyPricePaneOrder): readonly PricePaneItem[] {
  const { drawingsOverBars, drawingsUnderBars, indicatorsOverBars, indicatorsUnderBars } = legacy;
  return [
    ...drawingsOverBars.map((drawing, rowIndex) => drawingRow(drawing, rowIndex + 1)),
    ...indicatorsOverBars.map((instanceId, rowIndex) =>
      indicatorRow(instanceId, overBarsZOrder(rowIndex, indicatorsOverBars.length)),
    ),
    BARS_ROW,
    ...indicatorsUnderBars.map((instanceId, rowIndex) =>
      indicatorRow(instanceId, underBarsZOrder(rowIndex, indicatorsUnderBars.length)),
    ),
    ...drawingsUnderBars.map((drawing, rowIndex) => drawingRow(drawing, -(drawingsUnderBars.length - rowIndex))),
  ];
}

/** The merge order: the highest first, and of one height the drawing, then the bars, then the indicator. */
function byHeightThenKind(left: PricePaneItem, right: PricePaneItem): number {
  return right.zOrder - left.zOrder || KIND_TIE_ORDER[left.ref.kind] - KIND_TIE_ORDER[right.ref.kind];
}

/**
 * The price pane's rows, highest first: the one list a paint order, a save and a renumber all read. Rows of one
 * height keep the order they arrive in, so a merge never reshuffles rows the caller has already placed.
 */
export function mergePricePane(rows: readonly PricePaneItem[]): readonly PricePaneItem[] {
  return [...rows].sort(byHeightThenKind);
}

/** Whether `index` addresses one of `rows`. */
function isRowIndex(rows: readonly PricePaneItem[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < rows.length;
}

/**
 * The height the row at `fromIndex` takes once it moves to `toIndex`: the middle of the gap it lands in, or one step
 * past the row at the end of the list, so a drag writes one row instead of renumbering the pane. `undefined` means the
 * move has no usable gap — too narrow, or no row beside it — and the caller renumbers.
 */
export function zOrderAfterMove(
  sorted: readonly PricePaneItem[],
  fromIndex: number,
  toIndex: number,
): number | undefined {
  if (!isRowIndex(sorted, fromIndex) || !isRowIndex(sorted, toIndex)) {
    return undefined;
  }
  const remaining = sorted.filter((_, rowIndex) => rowIndex !== fromIndex);
  const above = remaining[toIndex - 1];
  const below = remaining[toIndex];
  if (above === undefined) {
    return below === undefined ? undefined : below.zOrder + 1;
  }
  if (below === undefined) {
    return above.zOrder - 1;
  }
  const gap = above.zOrder - below.zOrder;
  return gap < MIN_Z_ORDER_GAP ? undefined : below.zOrder + gap / 2;
}

/**
 * The rows at whole heights again — counting down to 1 over the bars, 0 for the bars, then -1 downwards under them —
 * for when moves have squeezed a gap too narrow to halve. The rows keep their order; only their heights change.
 */
export function renumberZOrders(sorted: readonly PricePaneItem[]): readonly PricePaneItem[] {
  // The bars stand at the index equal to the count of rows over them, so one count numbers both sides.
  const overBars = sorted.filter((row) => row.zOrder > 0).length;
  return sorted.map((row, rowIndex) => ({ ref: row.ref, zOrder: overBars - rowIndex }));
}
