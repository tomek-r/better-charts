/**
 * The pure height rules of the Signpost tool, both ways: the pane y the outer edge of a label stands at for
 * a position, and the position a spot on the pane names. A signpost stands on the high of the bar under its
 * time while its position is at or above zero and on the low of that bar below it, and on the middle of the
 * pane where no bar lies under its time or the pane reads no bars of its own; its label stands with that
 * outer edge, the edge it faces away from the bar with, as far from that price as the position names of the
 * room between that price and the pane's edge on its side, the label reaching from there toward its bar.
 */

/** The two prices of one bar a signpost's pole can stand on. */
export interface SignpostBar {
  readonly high: number;
  readonly low: number;
}

/** Where a signpost measures its height: the bar it stands on, the height of its pane and its price scale. */
export interface SignpostFrame {
  /** The bar under the signpost's time, or null where none lies there or the pane reads no bars. */
  readonly bar: SignpostBar | null;
  /** The height of the pane the signpost stands on, in pane CSS px. */
  readonly paneHeight: number;
  /** The pane y a price stands at on the scale the signpost draws on. */
  readonly priceToY: (price: number) => number;
}

/** A spot on the pane a signpost is set from: where the pointer stands and the price the scale reads there. */
export interface SignpostSpot {
  readonly y: number;
  readonly price: number;
}

/** Where a signpost's label stands for the position its settings name. */
export interface SignpostHeight {
  /** The pane y of the label's outer edge, the one it faces away from its bar with. */
  readonly outerEdgeY: number;
  /** The pane y of the price the pole stands on: the bar's high, its low, or the middle of the pane. */
  readonly standingY: number;
  /** The pixel direction the label stands from that price in: 1 downwards, -1 upwards. */
  readonly direction: number;
}

/** The highest and lowest position a signpost offers, in per cent of the room to the pane's edge. */
export const SIGNPOST_POSITION_LIMIT = 100;

/** Where the outer edge of a signpost's label stands for a position, in per cent of the room its side has. */
export function signpostHeightOf(frame: SignpostFrame, position: number): SignpostHeight {
  const side = sideOf(frame, position >= 0);
  const travel = Math.abs((side.room * position) / SIGNPOST_POSITION_LIMIT);
  return {
    outerEdgeY: side.standingY + side.direction * travel,
    standingY: side.standingY,
    direction: side.direction,
  };
}

/**
 * The position a spot on the pane names for a signpost: above the bar while the spot's price stands at or over
 * the bar's high and below it otherwise, as many per cent of that side's room away from the bar's price as the
 * spot stands, kept inside the range the position row offers. A spot's y is the y the label's outer edge
 * stands at, the edge whose middle the signpost's handle holds.
 */
export function signpostPositionAt(frame: SignpostFrame, spot: SignpostSpot): number {
  const above = spotStandsAbove(frame, spot);
  const side = sideOf(frame, above);
  if (side.room <= 0) {
    return 0;
  }
  const travel = Math.abs(spot.y - side.standingY);
  const percent = Math.round((SIGNPOST_POSITION_LIMIT * travel) / side.room);
  // A position of no distance below the bar is a plain zero: 0 - percent keeps it, -percent would make -0.
  return bounded(above ? percent : 0 - percent, -SIGNPOST_POSITION_LIMIT, SIGNPOST_POSITION_LIMIT);
}

/** A value kept between two bounds, which a pair of crossed bounds keeps at its lower one. */
export function bounded(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(value, high));
}

/** Whether a spot stands above the bar: at or over its high, or over the middle of a pane without one. */
function spotStandsAbove(frame: SignpostFrame, spot: SignpostSpot): boolean {
  if (frame.bar === null) {
    return spot.y <= frame.paneHeight / 2;
  }
  return spot.price >= frame.bar.high;
}

/** One end of the height rule: the price the pole stands on, the direction the label goes in and its room. */
interface SignpostSide {
  readonly standingY: number;
  readonly direction: number;
  readonly room: number;
}

/** One end of the height rule laid out: the room runs from the pole's price to the pane's edge on its side. */
function sideOf(frame: SignpostFrame, above: boolean): SignpostSide {
  const standingY = standingYOf(frame, above);
  const direction = directionOf(frame, above);
  return { standingY, direction, room: direction > 0 ? frame.paneHeight - standingY : standingY };
}

/** The pane y of the price the pole stands on: the bar's high above it or its low below it, or the pane's middle. */
function standingYOf(frame: SignpostFrame, above: boolean): number {
  const middle = frame.paneHeight / 2;
  if (frame.bar === null) {
    return middle;
  }
  const y = frame.priceToY(above ? frame.bar.high : frame.bar.low);
  return Number.isFinite(y) ? y : middle;
}

/**
 * The pixel direction the label stands from its bar's price in: upwards above the bar, downwards below it,
 * both flipped while the price scale runs inverted.
 */
function directionOf(frame: SignpostFrame, above: boolean): number {
  const upwards = invertedScale(frame) ? 1 : -1;
  return above ? upwards : -upwards;
}

/** Whether the price scale runs downwards as prices rise, which flips the side a position names. */
function invertedScale(frame: SignpostFrame): boolean {
  const { bar } = frame;
  return bar !== null && frame.priceToY(bar.high) > frame.priceToY(bar.low);
}
