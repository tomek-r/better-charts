import type { IChartApi, MouseEventParams, Time } from 'lightweight-charts';
import type { RenderBar } from '../bars/renderBar';

/** The index reported while the chart holds no bar. */
const NO_BAR = -1;

/**
 * The time the crosshair points at, in the UTC seconds the bars hold. A text time belongs to a
 * business-day scale, which this chart never uses, so it reads as no bar at all.
 */
function hoveredSecondsOf(time: Time | undefined): number | null {
  return typeof time === 'number' ? time : null;
}

/** The index of the last bar whose time is at or before `time`, or -1 when every bar is later. */
function lastBarAtOrBefore(bars: readonly RenderBar[], time: number): number {
  let first = 0;
  let last = bars.length - 1;
  let found = NO_BAR;
  while (first <= last) {
    const middle = Math.floor((first + last) / 2);
    const bar = bars[middle];
    if (bar === undefined) {
      return NO_BAR;
    }
    if (bar.time <= time) {
      found = middle;
      first = middle + 1;
    } else {
      last = middle - 1;
    }
  }
  return found;
}

/** The index of the bar at `time`, or -1 when no bar has that time; the bars are in ascending time order. */
function barIndexAt(bars: readonly RenderBar[], time: number): number {
  const index = lastBarAtOrBefore(bars, time);
  const bar = index === NO_BAR ? undefined : bars[index];
  return bar?.time === time ? index : NO_BAR;
}

/**
 * The bar the pointer is over, which the OHLC line and the indicator legend follow, or the bar a synced
 * time names while the own pointer names none.
 *
 * It holds the times rather than indices: a page of older bars prepended, or a replaced history, moves every
 * index, while the bar at a time stays the bar at that time. Listeners hear only a move to another time or
 * another bar, so a pointer resting inside one bar redraws nothing.
 */
export class HoveredBar {
  private ownTime: number | null = null;
  private syncedTime: number | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly crosshairMoved = (param: MouseEventParams<Time>): void => {
    const time = hoveredSecondsOf(param.time);
    if (time === this.ownTime) {
      return;
    }
    this.ownTime = time;
    this.notify();
  };

  constructor(
    private readonly chart: IChartApi,
    private readonly bars: () => readonly RenderBar[],
  ) {
    this.chart.subscribeCrosshairMove(this.crosshairMoved);
  }

  /**
   * The index of the bar the own pointer is over, or of the last bar at or before the synced time while
   * the own pointer names no bar; the last bar while neither names one, and -1 while the chart holds none.
   */
  index(): number {
    const bars = this.bars();
    if (bars.length === 0) {
      return NO_BAR;
    }
    const ownBar = this.ownTime === null ? NO_BAR : barIndexAt(bars, this.ownTime);
    if (ownBar !== NO_BAR) {
      return ownBar;
    }
    const syncedBar = this.syncedTime === null ? NO_BAR : lastBarAtOrBefore(bars, this.syncedTime);
    return syncedBar === NO_BAR ? bars.length - 1 : syncedBar;
  }

  /**
   * Follows the time another chart reported while the own pointer names no bar, or clears it with null.
   * Listeners hear only when the bar index() answers changes.
   */
  showSyncedTime(timeSeconds: number | null): void {
    if (timeSeconds === this.syncedTime) {
      return;
    }
    const before = this.index();
    this.syncedTime = timeSeconds;
    if (this.index() !== before) {
      this.notify();
    }
  }

  /** Calls `listener` when the pointer reaches another time; the returned function stops the calls. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    this.chart.unsubscribeCrosshairMove(this.crosshairMoved);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
