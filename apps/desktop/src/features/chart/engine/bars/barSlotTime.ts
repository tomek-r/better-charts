import { timeframeBarOffset, timeframeBarTime } from '../../../../shared/bridge/timeframes';
import type { RenderBar } from './renderBar';
import type { TimeModel } from './timeModel';
import { MS_PER_SECOND } from '../../../../shared/time/units';

/**
 * A slot is the pane's own unit of x: the bars are whole slots, an instant between two bars falls
 * between their slots, and the slots past the newest bar or before the oldest one keep the
 * timeframe's step. These are the two conversions between a clock and that unit, which the pane, the
 * drawings and the settings dialog all read a time through.
 */

/**
 * The fractional slot of an instant among the bars: a whole number on a bar, a fraction between the
 * two bars that hold an instant between them, and timeframe steps past the newest bar (a future time)
 * or before the oldest one. NaN while there are no bars or the time is not finite.
 *
 * A slot is the pane's own unit of x, so the fraction between two bars interpolates their open times,
 * the way the pane places a time between them: a session gap spreads over its empty slots instead of
 * collapsing them.
 */
export function fractionalSlotOf(barSeries: TimeModel, timeMs: number): number {
  const { bars, timeframe } = barSeries;
  if (bars.length === 0 || !Number.isFinite(timeMs)) {
    return Number.NaN;
  }
  const time = timeMs / MS_PER_SECOND;
  const pastNewest = slotPastNewestBar(bars, timeframe, time);
  if (pastNewest !== null) {
    return pastNewest;
  }
  const oldest = bars[0];
  if (time < oldest.time) {
    return timeframeBarOffset(timeframe, oldest.time, time);
  }
  return slotWithinBars(barSeries, time);
}

/**
 * The slot of a clock time at or after the newest bar: the newest bar's slot plus the timeframe steps
 * from its open. A minute selection can lie inside the current hourly candle, and keeping the fraction
 * holds its sub-bar time rather than collapsing both boundaries to that candle's open.
 *
 * Null while there are no bars or the time lies before the newest bar, which the caller places among
 * the bars instead.
 */
export function slotPastNewestBar(bars: readonly RenderBar[], timeframe: string, timeSeconds: number): number | null {
  if (bars.length === 0) {
    return null;
  }
  const newest = bars[bars.length - 1];
  if (timeSeconds < newest.time) {
    return null;
  }
  return bars.length - 1 + timeframeBarOffset(timeframe, newest.time, timeSeconds);
}

/**
 * The instant a fractional slot names: the slot's open, plus that fraction of the next slot's span, so
 * the inverse of `fractionalSlotOf` places a slot the way the pane does. NaN while no bars are loaded
 * or the slot is not a number, because a slot has no clock without the bars it counts.
 */
export function slotToTimeMs(barSeries: TimeModel, slot: number): number {
  if (barSeries.bars.length === 0 || !Number.isFinite(slot)) {
    return Number.NaN;
  }
  return timeMsOfSlot(barSeries, slot);
}

/** The slot of an instant between the oldest and the newest bar, found by bisection. */
function slotWithinBars(barSeries: TimeModel, time: number): number {
  const { bars } = barSeries;
  let low = 0;
  let high = bars.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (bars[middle].time === time) {
      return middle;
    }
    if (bars[middle].time < time) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  // The search leaves `high` on the last bar before the instant and `low` on the first one after it.
  const before = bars[high];
  const after = bars[low];
  return high + (time - before.time) / (after.time - before.time);
}

/** The instant a fractional slot names: the slot's open, plus that fraction of the next slot's span. */
function timeMsOfSlot(barSeries: TimeModel, slot: number): number {
  const whole = Math.floor(slot);
  const openMs = slotOpenMs(barSeries, whole);
  const fraction = slot - whole;
  if (fraction === 0) {
    return openMs;
  }
  const nextMs = slotOpenMs(barSeries, whole + 1);
  return openMs + fraction * (nextMs - openMs);
}

/**
 * The open instant of a whole slot: a bar's own time while the bars hold the slot, and otherwise the
 * timeframe's step from the newest bar (a future slot) or from the oldest one (a slot before the
 * loaded history).
 */
function slotOpenMs(barSeries: TimeModel, slot: number): number {
  const { bars, timeframe } = barSeries;
  const newestSlot = bars.length - 1;
  if (slot >= newestSlot) {
    return timeframeBarTime(timeframe, bars[newestSlot].time, slot - newestSlot) * MS_PER_SECOND;
  }
  if (slot < 0) {
    return timeframeBarTime(timeframe, bars[0].time, slot) * MS_PER_SECOND;
  }
  return bars[slot].time * MS_PER_SECOND;
}
