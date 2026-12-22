import type { BarStyleAppearance } from '../barStyle/barStyleAppearance';
import { priceAt } from '../barStyle/priceSource';
import type { RenderBar } from '../bars/renderBar';

/** The two strengths of the drawing magnet: 'weak' reaches a short way, 'strong' reaches the whole pane. */
export type MagnetMode = 'weak' | 'strong';

/** What the drawing magnet remembers: whether it snaps, how far it reaches and whether indicators offer prices. */
export interface MagnetSettings {
  readonly enabled: boolean;
  readonly mode: MagnetMode;
  readonly snapToIndicators: boolean;
}

/** The furthest a weak magnet snaps, in pane pixels; a candidate exactly this far away does not snap. */
export const MAGNET_REACH_PX = 50;

/** What the magnet reads to choose the price to snap to: the price under the pointer, the prices a bar
 * offers, the strength in force and the pane scale that turns a price into a y. */
export interface MagnetQuery {
  /** The price the pointer is at. */
  readonly price: number;
  /** The prices the bar offers, in the order a tie is decided by. */
  readonly candidates: readonly number[];
  readonly mode: MagnetMode;
  /** The pane's price to y, which answers NaN while a price lies off the scale. */
  readonly priceToY: (price: number) => number;
}

/** The candidate the magnet picks: the price to snap to and how far it lies from the pointer, in pane pixels. */
interface NearestCandidate {
  readonly price: number;
  readonly distancePx: number;
}

/**
 * The prices a bar offers the magnet: the whole bar for the styles that draw every price, the two ends of
 * a high-low bar, the high, low and close of bars that draw no open, the one price a line, area or
 * baseline plots, and the close a column stands on.
 */
export function barMagnetPrices(bar: RenderBar, appearance: BarStyleAppearance): number[] {
  switch (appearance.style) {
    case 'highLow':
      return [bar.high, bar.low];
    case 'line':
    case 'lineWithMarkers':
    case 'stepLine':
    case 'area':
    case 'baseline':
      return [priceAt(bar, appearance.priceSource)];
    case 'columns':
      return [bar.close];
    case 'bars':
      return appearance.hlcBars ? [bar.high, bar.low, bar.close] : wholeBarPrices(bar);
    default:
      return wholeBarPrices(bar);
  }
}

/** The whole bar, the open first, which every style that draws all four prices offers the magnet. */
function wholeBarPrices(bar: RenderBar): number[] {
  return [bar.open, bar.high, bar.low, bar.close];
}

/**
 * The price the magnet snaps `price` to: the candidate nearest the pointer in pane y, which a weak magnet
 * takes only while it lies less than MAGNET_REACH_PX away and a strong one always takes. A price the pane
 * cannot place, or a bar with no candidate the pane can place, stays unchanged.
 */
export function magnetPrice({ price, candidates, mode, priceToY }: MagnetQuery): number {
  const pointerY = priceToY(price);
  if (!Number.isFinite(pointerY)) {
    return price;
  }
  const nearest = nearestCandidate(pointerY, candidates, priceToY);
  if (nearest === undefined) {
    return price;
  }
  if (mode === 'weak' && nearest.distancePx >= MAGNET_REACH_PX) {
    return price;
  }
  return nearest.price;
}

/** The candidate nearest `pointerY`: one the pane cannot place is skipped, and a tie keeps the earlier one. */
function nearestCandidate(
  pointerY: number,
  candidates: readonly number[],
  priceToY: (price: number) => number,
): NearestCandidate | undefined {
  let nearest: NearestCandidate | undefined;
  for (const candidate of candidates) {
    const candidateY = priceToY(candidate);
    if (!Number.isFinite(candidateY)) {
      continue;
    }
    const distancePx = Math.abs(candidateY - pointerY);
    if (nearest === undefined || distancePx < nearest.distancePx) {
      nearest = { price: candidate, distancePx };
    }
  }
  return nearest;
}
