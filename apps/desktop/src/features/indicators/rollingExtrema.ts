import type { RenderBar } from '../chart/engine/bars/renderBar';
import { ClosedValueWindow } from './closedValueWindow';

type ExtremePicker = (left: number, right: number) => number;

/**
 * The highest and the lowest of the newest closed values together with the one a forming bar carries.
 *
 * The window holds `length - 1` closed values, so `highestWith` and `lowestWith` span the whole of
 * `length` without ever moving the window on: a tick reads its own bar and nothing else.
 */
export class ClosedExtremaWindow {
  private readonly window = new ClosedValueWindow();

  /** Sets how many leading values the span may hold: one less than the length the bar is measured over. */
  reset(length: number): void {
    this.window.reset(length - 1);
  }

  /** Moves a value of a bar that closed into the window. */
  push(value: number): void {
    this.window.push(value);
  }

  /** The highest value of the window and `value`, or nothing while the window is still filling. */
  highestWith(value: number): number | null {
    return this.extremeWith(value, Math.max);
  }

  /** The lowest value of the window and `value`, or nothing while the window is still filling. */
  lowestWith(value: number): number | null {
    return this.extremeWith(value, Math.min);
  }

  private extremeWith(value: number, pick: ExtremePicker): number | null {
    if (!this.window.isFull()) {
      return null;
    }
    return this.window.values().reduce((extreme, held) => pick(extreme, held), value);
  }
}

/** The highest high and the lowest low a closed span and the bar being framed together reach. */
export interface ClosedHighLowRange {
  readonly high: number;
  readonly low: number;
}

/**
 * The highest high and the lowest low of the newest closed bars together with the one a forming bar carries.
 *
 * Each extremum sits in a window of the `length - 1` closed bars before the one being framed, so a tick reads
 * its own bar and leaves both windows alone.
 */
export class ClosedHighLowWindow {
  private readonly highs = new ClosedExtremaWindow();
  private readonly lows = new ClosedExtremaWindow();

  /** Sets the length a bar's range is measured over: one less closed bar than the span the length names. */
  reset(length: number): void {
    this.highs.reset(length);
    this.lows.reset(length);
  }

  /** Moves the high and the low of a bar that closed into their windows. */
  push(bar: RenderBar): void {
    this.highs.push(bar.high);
    this.lows.push(bar.low);
  }

  /** The range the window and `bar` span, or nothing while the closed bars are still filling it. */
  rangeWith(bar: RenderBar): ClosedHighLowRange | null {
    const high = this.highs.highestWith(bar.high);
    const low = this.lows.lowestWith(bar.low);
    if (high === null || low === null) {
      return null;
    }
    return { high, low };
  }
}
