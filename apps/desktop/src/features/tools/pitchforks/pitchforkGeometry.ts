/**
 * The pitchfork's geometry on its own: where the median starts and heads, the segments the variant
 * draws on the way there, and the tine parallel to the median through any level. Everything is in the
 * pane's own units — a fractional bar slot along x and a price along y — so a painter only converts.
 */

/** The ways a pitchfork places its median from the three points A, B and C the user picked. */
export type PitchforkVariant = 'original' | 'schiff' | 'modifiedSchiff' | 'inside';

/** A point of the pane's drawing space: a fractional bar slot and a price. */
export interface SlotPricePoint {
  readonly slot: number;
  readonly price: number;
}

/** A ray from a point, its direction given in the same slot and price units. */
export interface PitchforkRay {
  readonly start: SlotPricePoint;
  readonly dir: { readonly dSlot: number; readonly dPrice: number };
}

/** One of the segments a variant draws between the picked points. */
export interface PitchforkSegment {
  readonly a: SlotPricePoint;
  readonly b: SlotPricePoint;
}

/** A pitchfork ready to draw: its median, the segments that place it, and a tine per level. */
export interface PitchforkGeometryResult {
  readonly origin: SlotPricePoint;
  readonly median: PitchforkRay;
  readonly auxiliarySegments: readonly PitchforkSegment[];
  tineAt: (level: number) => PitchforkRay;
}

/** What a variant decides: the median's start, the way it heads, and the segments drawn alongside it. */
interface PitchforkLayout {
  readonly origin: SlotPricePoint;
  readonly direction: PitchforkRay['dir'];
  readonly auxiliarySegments: readonly PitchforkSegment[];
}

/**
 * The geometry of the variant through the points A, B and C, or null while the points name none: a
 * coordinate that is not a number, or a median whose direction has no length and so names no line.
 * Every variant draws its tines parallel to the median through `level` of the way from the midpoint of
 * B and C towards B, so level 0 is that midpoint and level 1 is B.
 */
export function computePitchforkGeometry(
  variant: PitchforkVariant,
  a: SlotPricePoint,
  b: SlotPricePoint,
  c: SlotPricePoint,
): PitchforkGeometryResult | null {
  if (!isFinitePoint(a) || !isFinitePoint(b) || !isFinitePoint(c)) {
    return null;
  }
  return geometryOf(layoutOf(variant, a, b, c), b, c);
}

/** The layout the variant names: where its median starts, which way it heads and what it draws alongside. */
function layoutOf(variant: PitchforkVariant, a: SlotPricePoint, b: SlotPricePoint, c: SlotPricePoint): PitchforkLayout {
  switch (variant) {
    case 'original': {
      // The median runs from A through the midpoint of B and C, where the first tine crosses it.
      const mirror = midpoint(b, c);
      return { origin: a, direction: difference(mirror, a), auxiliarySegments: [segment(b, c)] };
    }
    case 'schiff': {
      // Schiff keeps A's slot but halves its price towards B, shifting the median without tilting it.
      const origin: SlotPricePoint = { slot: a.slot, price: (a.price + b.price) / 2 };
      const mirror = midpoint(b, c);
      return { origin, direction: difference(mirror, origin), auxiliarySegments: [segment(a, b), segment(b, c)] };
    }
    case 'modifiedSchiff': {
      // Modified Schiff moves the start halfway to B in both slot and price.
      const origin = midpoint(a, b);
      const mirror = midpoint(b, c);
      return { origin, direction: difference(mirror, origin), auxiliarySegments: [segment(a, b), segment(b, c)] };
    }
    case 'inside': {
      // Inside pivots the median's start onto B and C's midpoint and aims it from A and B's midpoint to C.
      const origin = midpoint(b, c);
      const aMirror = midpoint(a, b);
      return {
        origin,
        direction: difference(c, aMirror),
        auxiliarySegments: [segment(a, b), segment(aMirror, c), segment(b, c)],
      };
    }
  }
}

/** The drawable geometry of a layout, or null while its median names no line. */
function geometryOf(layout: PitchforkLayout, b: SlotPricePoint, c: SlotPricePoint): PitchforkGeometryResult | null {
  const { origin, direction, auxiliarySegments } = layout;
  if (!isMedianDirection(direction)) {
    return null;
  }
  const tineAnchor = midpoint(b, c);
  return {
    origin,
    median: { start: origin, dir: direction },
    auxiliarySegments,
    tineAt: (level) => ({ start: pointAlong(tineAnchor, b, level), dir: direction }),
  };
}

/** A direction a median can follow: a finite one that is not the zero vector, which names no line. */
function isMedianDirection(direction: PitchforkRay['dir']): boolean {
  const finite = Number.isFinite(direction.dSlot) && Number.isFinite(direction.dPrice);
  return finite && (direction.dSlot !== 0 || direction.dPrice !== 0);
}

/** Whether both coordinates are numbers the pane can place. */
function isFinitePoint(point: SlotPricePoint): boolean {
  return Number.isFinite(point.slot) && Number.isFinite(point.price);
}

/** The point halfway between two points. */
function midpoint(from: SlotPricePoint, to: SlotPricePoint): SlotPricePoint {
  return { slot: (from.slot + to.slot) / 2, price: (from.price + to.price) / 2 };
}

/** The direction that reaches `to` from `from`. */
function difference(to: SlotPricePoint, from: SlotPricePoint): PitchforkRay['dir'] {
  return { dSlot: to.slot - from.slot, dPrice: to.price - from.price };
}

/** The segment between two points. */
function segment(a: SlotPricePoint, b: SlotPricePoint): PitchforkSegment {
  return { a, b };
}

/** The point `fraction` of the way from `from` towards `toward`. */
function pointAlong(from: SlotPricePoint, toward: SlotPricePoint, fraction: number): SlotPricePoint {
  return {
    slot: from.slot + fraction * (toward.slot - from.slot),
    price: from.price + fraction * (toward.price - from.price),
  };
}
