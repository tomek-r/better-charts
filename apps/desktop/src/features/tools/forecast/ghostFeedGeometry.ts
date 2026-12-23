import type { TimeModel } from '../../chart/engine/bars/timeModel';
import { slotOrZeroOf, timePriceOf, type GeometricAnchor, type TimePriceAnchor } from '../geometry/anchorPoint';

/**
 * The ghost feed's geometry: the whole slots its presses round to, the middle line between them, the
 * candles each of those slots carries and the seeded numbers those candles are read from. Nothing here
 * reads a pane, a chart or a clock, so the same anchors, bars and settings always give the same candles.
 */

/** The fewest anchors a ghost feed holds: a single point has no line to run candles along. */
export const GHOST_FEED_MIN_ANCHORS = 2;
/** The most anchors a ghost feed holds: the press that places the last one ends the drawing. */
export const GHOST_FEED_MAX_ANCHORS = 2000;

/** The Average high-low a drawing starts at, in points, and the least it may be. */
export const DEFAULT_AVERAGE_HIGH_LOW = 20;
export const MIN_AVERAGE_HIGH_LOW = 1;

/** The Variance a drawing starts at, in whole percent, and the span it may take. */
export const DEFAULT_VARIANCE_PERCENT = 50;
export const MIN_VARIANCE_PERCENT = 1;
export const MAX_VARIANCE_PERCENT = 100;

/** The least Variation a drawing takes, and the one it starts at until a placement picks its own. */
export const MIN_VARIATION = 0;
export const DEFAULT_VARIATION = MIN_VARIATION;

/** The whole percent a Variance is written in. */
const WHOLE_PERCENT = 100;
/** The two sides an offset's draw reaches between: one average out on either hand. */
const OFFSET_SIDES = 2;
/** How far a size's draw tilts the size either way, as a share of the average high-low. */
const SIZE_TILT = 0.5;

/** The hash a drawn number starts from, and the prime each of its words is folded in with. */
const HASH_SEED = 0x811c9dc5;
const HASH_PRIME = 0x01000193;
/** The two shifts and the two multipliers the finisher spreads a folded word's bits over all 32 with. */
const MIX_SHIFT_WIDE = 16;
const MIX_SHIFT_NARROW = 13;
const MIX_MULTIPLIER_WIDE = 0x85ebca6b;
const MIX_MULTIPLIER_NARROW = 0xc2b2ae35;
/** How many low bits of a hash a drawn number drops, and the span the bits above them cover. */
const HASH_DROPPED_BITS = 8;
const HASH_SPAN = 0x1000000;

/** How many variations a first point picks from, so a placed drawing's Variation stays a small number. */
const VARIATION_SPAN = 1000;

/** The place each of a candle's four numbers is drawn at, in the order the formula reads them. */
const OFFSET_DRAW = 0;
const SIZE_DRAW = 1;
const OPEN_DRAW = 2;
const CLOSE_DRAW = 3;

/** The slots a paint walks, both ends included: the pane shows these and no other. */
export interface SlotWindow {
  readonly from: number;
  readonly to: number;
}

/** The straight stretch of middle line between two neighbouring points, and the slots it fills. */
export interface GhostSegment {
  /** The segment's place in the drawing, which is one of the numbers its candles are drawn from. */
  readonly index: number;
  readonly start: TimePriceAnchor;
  readonly end: TimePriceAnchor;
  /** The smaller of its two rounded slots: the first slot a candle stands on. */
  readonly firstSlot: number;
  /** The larger of its two rounded slots: the slot its candles stop short of, but end on when it is last. */
  readonly endSlot: number;
  /** The last slot it fills, both ends included: `endSlot` on the drawing's last segment, one short before. */
  readonly lastSlot: number;
}

/** The four numbers one candle is drawn from, each in [0, 1), in the order the formula reads them. */
export type GhostNoise = readonly [offsetDraw: number, sizeDraw: number, openDraw: number, closeDraw: number];

/** How the drawing shapes its candles: the average high-low in points and the variance in whole percent. */
export interface GhostShape {
  readonly averageHighLow: number;
  readonly variancePercent: number;
}

/** One candle's four prices and the way its body reads. */
export interface GhostCandle {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** Whether the candle is painted as an up candle: its close is not below its open. */
  readonly rising: boolean;
}

/** The two points of one segment and the whole slots they round to. */
interface SlotSpan {
  readonly start: TimePriceAnchor;
  readonly end: TimePriceAnchor;
  readonly firstSlot: number;
  readonly endSlot: number;
}

/** The whole slot an instant rounds to, which is the slot a ghost feed's presses and candles are read on. */
export function ghostSlotOf(barSeries: TimeModel, timeMs: number): number {
  return Math.round(slotOrZeroOf(barSeries, timeMs));
}

/**
 * The segments of a ghost feed, one between each pair of neighbouring points. A press rounds to a whole
 * slot; a segment fills the slots from the smaller of its two up to, not including, the larger one, and
 * the drawing's last segment fills its end slot too, so the drawing reaches the point it ends on.
 */
export function ghostSegmentsOf(anchors: readonly GeometricAnchor[], barSeries: TimeModel): GhostSegment[] {
  const points = anchors.map((anchor) => timePriceOf(anchor));
  const spans: SlotSpan[] = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start !== undefined && end !== undefined) {
      spans.push(slotSpanOf(start, end, barSeries));
    }
  }
  return spans.map((span, index) => ({ ...span, index, lastSlot: lastSlotOf(span, index, spans.length) }));
}

/** The slots a segment fills with a candle, inside `window`: its first slot up to its last one, both included. */
export function ghostSegmentSlots(segment: GhostSegment, window: SlotWindow): number[] {
  const slots: number[] = [];
  const from = Math.max(segment.firstSlot, window.from);
  const to = Math.min(segment.lastSlot, window.to);
  for (let slot = from; slot <= to; slot += 1) {
    slots.push(slot);
  }
  return slots;
}

/** The four numbers one slot draws its candle from: the same words always draw the same numbers. */
export function ghostNoiseOf(variation: number, segmentIndex: number, slotOffset: number): GhostNoise {
  return [
    ghostDrawOf(variation, segmentIndex, slotOffset, OFFSET_DRAW),
    ghostDrawOf(variation, segmentIndex, slotOffset, SIZE_DRAW),
    ghostDrawOf(variation, segmentIndex, slotOffset, OPEN_DRAW),
    ghostDrawOf(variation, segmentIndex, slotOffset, CLOSE_DRAW),
  ];
}

/**
 * The candle one slot draws, in prices: the formula's offset, size, open and close in points from the
 * middle line's price at that slot, read as prices through the size of one point.
 */
export function ghostCandleOf(
  middlePrice: number,
  pointSize: number,
  shape: GhostShape,
  noise: GhostNoise,
): GhostCandle {
  const variance = shape.variancePercent / WHOLE_PERCENT;
  const offsetPoints = shape.averageHighLow * (1 - OFFSET_SIDES * noise[0]) * variance;
  const sizePoints = shape.averageHighLow * (1 + (SIZE_TILT - noise[1]) * variance);
  const lowPoints = offsetPoints - sizePoints / 2;
  const open = middlePrice + (lowPoints + noise[2] * sizePoints) * pointSize;
  const close = middlePrice + (lowPoints + noise[3] * sizePoints) * pointSize;
  const low = middlePrice + lowPoints * pointSize;
  return { open, high: low + sizePoints * pointSize, low, close, rising: close >= open };
}

/** One point: how far a price moves in the last decimal place the pane writes. */
export function ghostPointSizeOf(priceDigits: number): number {
  return 10 ** -priceDigits;
}

/** The Average high-low a placement starts at: the loaded bars' mean high-low in points, at least one. */
export function ghostAverageHighLowOf(barSeries: TimeModel, priceDigits: number): number {
  const bars = barSeries.bars;
  if (bars.length === 0) {
    return DEFAULT_AVERAGE_HIGH_LOW;
  }
  const meanHighLow = bars.reduce((total, bar) => total + (bar.high - bar.low), 0) / bars.length;
  return Math.max(MIN_AVERAGE_HIGH_LOW, Math.round(meanHighLow / ghostPointSizeOf(priceDigits)));
}

/**
 * The Variation a placement starts at: a whole number its first point picks out of the span, so one first
 * point always draws the same candles and another first point draws other ones.
 */
export function ghostVariationOf(first: TimePriceAnchor, barSeries: TimeModel, priceDigits: number): number {
  const slot = ghostSlotOf(barSeries, first.timeMs);
  const pricePoints = Math.round(first.price / ghostPointSizeOf(priceDigits));
  return [slot, pricePoints].reduce(foldWord, HASH_SEED) % VARIATION_SPAN;
}

/** One number in [0, 1) that the variation, the segment, a slot's offset in it and the draw's place pick. */
function ghostDrawOf(variation: number, segmentIndex: number, slotOffset: number, draw: number): number {
  const hash = [variation, segmentIndex, slotOffset, draw].reduce(foldWord, HASH_SEED);
  return (hash >>> HASH_DROPPED_BITS) / HASH_SPAN;
}

/**
 * One word folded into a hash and then spread over all 32 bits, so two words a hair apart draw numbers
 * that stand as far from each other as independent ones do.
 */
function foldWord(hash: number, word: number): number {
  return mixWord(Math.imul(hash ^ word, HASH_PRIME) >>> 0);
}

/**
 * Spreads every bit of a folded word over the whole 32-bit word: a word that differs in one bit leaves
 * a hash that differs in about half of its bits, which is what keeps neighbouring draws unrelated.
 */
function mixWord(word: number): number {
  const wide = word ^ (word >>> MIX_SHIFT_WIDE);
  const multiplied = Math.imul(wide, MIX_MULTIPLIER_WIDE);
  const narrow = multiplied ^ (multiplied >>> MIX_SHIFT_NARROW);
  const spread = Math.imul(narrow, MIX_MULTIPLIER_NARROW);
  return (spread ^ (spread >>> MIX_SHIFT_WIDE)) >>> 0;
}

/** The two points of one segment and the whole slots they round to. */
function slotSpanOf(start: TimePriceAnchor, end: TimePriceAnchor, barSeries: TimeModel): SlotSpan {
  const startSlot = ghostSlotOf(barSeries, start.timeMs);
  const endSlot = ghostSlotOf(barSeries, end.timeMs);
  return { start, end, firstSlot: Math.min(startSlot, endSlot), endSlot: Math.max(startSlot, endSlot) };
}

/** The last slot a segment fills: its larger rounded slot on the drawing's last segment, one short before it. */
function lastSlotOf(span: SlotSpan, index: number, count: number): number {
  return index === count - 1 ? span.endSlot : span.endSlot - 1;
}
