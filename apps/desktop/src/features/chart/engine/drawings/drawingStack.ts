import { legacyZOrders } from '../surface/pricePaneOrder';

/** Which drawing one stack entry names: ids repeat across tools, so both halves identify it. */
export interface DrawingRef {
  readonly toolId: string;
  readonly drawingId: string;
}

/**
 * One drawing with the height it paints at in the price pane's shared order: a positive height paints it
 * over the bars, a negative one under them.
 */
export interface DrawingZOrder {
  readonly ref: DrawingRef;
  readonly zOrder: number;
}

/**
 * One layer of the chart's single stacking order: a drawing of one tool, or the price bars. The bars
 * are not a drawing but a marker inside the order: the drawings below it paint under the candles,
 * every drawing above it paints over them.
 */
export type DrawingStackEntry = { readonly kind: 'drawing'; readonly ref: DrawingRef } | { readonly kind: 'bars' };

/** The one bars marker, shared, so reading or clearing the order allocates nothing for it. */
const BARS_ENTRY: DrawingStackEntry = { kind: 'bars' };

/** Whether two references name that drawing: ids repeat across tools, so both halves must match. */
function isSameDrawing(left: DrawingRef, right: DrawingRef): boolean {
  return left.toolId === right.toolId && left.drawingId === right.drawingId;
}

/** Whether a reference list holds that drawing. */
function holdsRef(refs: readonly DrawingRef[], candidate: DrawingRef): boolean {
  return refs.some((ref) => isSameDrawing(ref, candidate));
}

/** The drawings of an entry list, in list order; the marker carries none. */
export function drawingRefs(entries: readonly DrawingStackEntry[]): DrawingRef[] {
  return entries.flatMap((entry) => (entry.kind === 'drawing' ? [entry.ref] : []));
}

/** The drawings on the two sides of the bars marker, each in list order. */
export function drawingsAroundBars(entries: readonly DrawingStackEntry[]): {
  readonly below: readonly DrawingRef[];
  readonly above: readonly DrawingRef[];
} {
  const markerIndex = entries.findIndex((entry) => entry.kind === 'bars');
  return { below: drawingRefs(entries.slice(0, markerIndex)), above: drawingRefs(entries.slice(markerIndex + 1)) };
}

/** Whether an index addresses an entry of the list. */
function isIndexIn(entries: readonly DrawingStackEntry[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < entries.length;
}

/** The entry of one drawing, as the order holds it. */
function drawingEntryOf(ref: DrawingRef): DrawingStackEntry {
  return { kind: 'drawing', ref };
}

/**
 * The order bottom to top: the drawings sorted by height, with the bars marker between the last height under the
 * bars and the first height over them. Equal heights keep the order they are stacked in.
 */
function paintOrder(stacked: readonly DrawingZOrder[]): readonly DrawingStackEntry[] {
  const sorted = [...stacked].sort((left, right) => left.zOrder - right.zOrder);
  // A height of exactly 0 is not one the store keeps, so such a drawing lands under the bars, never nowhere.
  const firstOverBars = sorted.findIndex(({ zOrder }) => zOrder > 0);
  const underCount = firstOverBars < 0 ? sorted.length : firstOverBars;
  const underBars = sorted.slice(0, underCount).map(({ ref }) => drawingEntryOf(ref));
  const overBars = sorted.slice(underCount).map(({ ref }) => drawingEntryOf(ref));
  return [...underBars, BARS_ENTRY, ...overBars];
}

/**
 * The drawings of one bottom-first entry list, each at a whole height: 1 and up over the bars, counting away
 * from them, and -1 and down under them.
 */
function heightsAroundBars(entries: readonly DrawingStackEntry[]): DrawingZOrder[] {
  const foundBars = entries.findIndex((entry) => entry.kind === 'bars');
  const barsIndex = foundBars < 0 ? entries.length : foundBars;
  return entries.flatMap((entry, index) =>
    entry.kind === 'bars' ? [] : [{ ref: entry.ref, zOrder: index - barsIndex }],
  );
}

/**
 * The chart's one stacking order, bottom to top, shared by every drawing of every tool. The price
 * bars are a marker inside the order rather than a layer of their own: a drawing with a negative
 * height paints under the candles, a drawing with a positive height over them.
 *
 * The heights are exactly what the app saves: the order a drawing paints in is its height, and a set
 * stored before drawings had heights keeps the place each record's `belowBars` flag and list position
 * gave it.
 */
export class DrawingStack {
  /** The heights of the drawings that really exist, in the order they were stacked. */
  private stacked: DrawingZOrder[] = [];

  /**
   * The order, healed against the drawings that really exist: a stacked drawing that went away is
   * dropped, and a drawing not stacked yet takes a height one above the highest height stacked so far —
   * or just above the bars, when no drawing is — so the drawing the user just placed sits above every
   * other. The healed order is kept.
   */
  entries(existing: readonly DrawingRef[]): readonly DrawingStackEntry[] {
    this.stacked = this.stacked.filter(({ ref }) => holdsRef(existing, ref));
    for (const ref of existing) {
      if (this.zOrderOf(ref) === undefined) {
        this.stacked.push({ ref, zOrder: this.highestZOrder() + 1 });
      }
    }
    return paintOrder(this.stacked);
  }

  /**
   * Rebuilds the order from a stored list: a record that names a height keeps it, and one stored before heights
   * existed takes the height the legacy order gives its place beside the bars, so a stored set keeps painting in
   * the order it was saved in.
   */
  replace(
    records: readonly { readonly ref: DrawingRef; readonly belowBars: boolean; readonly zOrder?: number | undefined }[],
  ): void {
    const overBars = records.filter(({ belowBars }) => !belowBars);
    const underBars = records.filter(({ belowBars }) => belowBars);
    const placements = [...overBars, ...underBars];
    const legacy = legacyZOrders({
      drawingsOverBars: overBars.map(({ ref }) => ref),
      drawingsUnderBars: underBars.map(({ ref }) => ref),
      indicatorsOverBars: [],
      indicatorsUnderBars: [],
    }).filter(({ ref }) => ref.kind === 'drawing');
    this.stacked = placements.map(({ ref, zOrder }, place) => ({ ref, zOrder: zOrder ?? legacy[place].zOrder }));
  }

  /** The height one drawing paints at; undefined when the order does not hold it. */
  zOrderOf(ref: DrawingRef): number | undefined {
    return this.stacked.find((entry) => isSameDrawing(entry.ref, ref))?.zOrder;
  }

  /**
   * Sets the height of the drawings the order holds and ignores the heights of drawings it does not know;
   * answers whether any height changed.
   */
  setZOrders(heights: readonly DrawingZOrder[]): boolean {
    const before = this.stacked;
    this.stacked = before.map((entry) => {
      const height = heights.find(({ ref }) => isSameDrawing(ref, entry.ref));
      return height === undefined ? entry : { ref: entry.ref, zOrder: height.zOrder };
    });
    return this.stacked.some((entry, index) => entry.zOrder !== before[index].zOrder);
  }

  /**
   * Moves the entry at `fromIndex` to `toIndex`, both bottom-first indexes into `entries()`; moving a
   * drawing across the marker is what puts it under the candles or back over them. An index out of
   * range, or a move onto itself, changes nothing and answers false. The drawings are renumbered from
   * the moved list, each a whole height away from the bars on its side of them.
   */
  move(fromIndex: number, toIndex: number): boolean {
    const entries = paintOrder(this.stacked);
    if (fromIndex === toIndex || !isIndexIn(entries, fromIndex) || !isIndexIn(entries, toIndex)) {
      return false;
    }
    const moved = [...entries];
    const [movedEntry] = moved.splice(fromIndex, 1);
    moved.splice(toIndex, 0, movedEntry);
    this.stacked = heightsAroundBars(moved);
    return true;
  }

  /** Drops every drawing and leaves the bars alone, so the next drawing placed takes a height just over them. */
  clear(): void {
    this.stacked = [];
  }

  /** The highest height the order holds, or 0 while it holds none, so a new drawing lands above the bars. */
  private highestZOrder(): number {
    return this.stacked.reduce((highest, { zOrder }) => Math.max(highest, zOrder), 0);
  }
}
