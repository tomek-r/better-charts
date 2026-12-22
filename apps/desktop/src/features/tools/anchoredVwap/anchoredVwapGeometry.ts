import { MS_PER_SECOND } from '../../../shared/time/units';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { VwapValue } from './vwapSums';

/**
 * The geometry an anchored VWAP reads off the bars: the bar an anchor counts from, where a band stands
 * either side of the VWAP, and the bars a paint walks. The running sums and the pane mapping stay with
 * the caller, so everything here is a pure read of the bars and the settings.
 */

/** How the bands are placed against the VWAP: a number of its deviations, or a percent of the VWAP. */
export const BANDS_MODES = ['standardDeviation', 'percentage'] as const;

/** One of the two ways the bands are placed against the VWAP. */
export type BandsMode = (typeof BANDS_MODES)[number];

/** The way the bands stand unless the drawing asks for the other one. */
export const DEFAULT_BANDS_MODE: BandsMode = 'standardDeviation';

/** A percent is a hundredth of what it is taken of. */
const PERCENT_PER_UNIT = 100;

/** A band's two edges at one bar. */
export interface BandEdges {
  readonly upper: number;
  readonly lower: number;
}

/** The bars a paint walks, both ends included. */
export interface BarWindow {
  readonly from: number;
  readonly to: number;
}

/**
 * The bar an anchor counts from: the newest bar whose open is not after the anchor's instant, which is
 * the bar holding that instant. -1 while the anchor predates the oldest loaded bar, which no sum covers.
 */
export function barIndexHoldingTime(bars: readonly RenderBar[], timeMs: number): number {
  const [oldest] = bars;
  if (oldest === undefined || timeMs < oldest.time * MS_PER_SECOND) {
    return -1;
  }
  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (bars[middle].time * MS_PER_SECOND <= timeMs) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** The band mode a stored value names, or the standard deviation while it names none the tool offers. */
export function bandsModeOf(value: unknown): BandsMode {
  return BANDS_MODES.find((mode) => mode === value) ?? DEFAULT_BANDS_MODE;
}

/** The two edges of a band at one bar: the VWAP plus and minus what the mode and multiplier place them by. */
export function bandEdgesOf(value: VwapValue, mode: BandsMode, multiplier: number): BandEdges {
  const offset = mode === 'percentage' ? (value.vwap * multiplier) / PERCENT_PER_UNIT : value.deviation * multiplier;
  return { upper: value.vwap + offset, lower: value.vwap - offset };
}

/** The bars a paint walks: the ones on the pane, plus one on each side, inside the bars it counts. */
export function visibleBarWindow(host: ChartToolHost, first: number, last: number): BarWindow {
  const slots = visibleSlots(host);
  if (slots === undefined) {
    return { from: first, to: last };
  }
  return {
    from: Math.max(first, Math.floor(slots.from) - 1),
    to: Math.min(last, Math.ceil(slots.to) + 1),
  };
}

/**
 * The fractional slots at the pane's two edges, or undefined while the chart cannot name them: a host with
 * no slot mapping of its own walks every counted bar, as one whose slots it cannot place does.
 */
function visibleSlots(host: ChartToolHost): { readonly from: number; readonly to: number } | undefined {
  const rect = host.geometry.viewport().chartRect;
  if (host.geometry.fractionalSlotAt === undefined) {
    return undefined;
  }
  const from = host.geometry.fractionalSlotAt(rect.x);
  const to = host.geometry.fractionalSlotAt(rect.x + rect.width);
  if (from === null || to === null || !Number.isFinite(from) || !Number.isFinite(to)) {
    return undefined;
  }
  return { from, to };
}
