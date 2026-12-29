import { ClosedValueWindow } from './closedValueWindow';
import { emaAfter, emaValue, INITIAL_EMA_STATE, type EmaState } from './emaState';
import { windowMean } from './windowStats';

/**
 * A moving average over the values a bar carries: `valueWith` the value a forming bar would plot, and
 * `commit` the move a closed bar makes.
 *
 * The invariant every average keeps: the state stays as of the last closed bar, so a tick never moves it.
 */
export interface ClosedAverage {
  valueWith(value: number): number | null;
  commit(value: number): void;
}

/**
 * An average of the newest `length` values, read off a window of the `length - 1` closed ones before them: a
 * live tick never enters that window, so the average is measured only once the window is full, over the
 * values it holds with the bar's own on top. Subclasses say how to measure those values and how a closed
 * value moves their own state along.
 */
abstract class WindowedClosedAverage implements ClosedAverage {
  protected readonly window = new ClosedValueWindow();

  constructor(protected readonly length: number) {
    this.window.reset(length - 1);
  }

  valueWith(value: number): number | null {
    if (!this.window.isFull()) {
      return null;
    }
    return this.compute(value);
  }

  /** Moves the window on to a value that just closed, the value the next reading takes in. */
  abstract commit(value: number): void;

  /** The average the window makes once it holds its closed values and `value` is the newest of them. */
  protected abstract compute(value: number): number;
}

/**
 * The average of the newest `length` values, kept as a rolling sum over the newest `length - 1`
 * closed ones: a live tick never enters that window, so a new bar costs one addition and at most
 * one subtraction.
 */
export class SimpleClosedAverage extends WindowedClosedAverage {
  private windowSum = 0;

  commit(value: number): void {
    const dropped = this.window.push(value);
    this.windowSum += value;
    if (dropped !== undefined) {
      this.windowSum -= dropped;
    }
  }

  protected compute(value: number): number {
    return (this.windowSum + value) / this.length;
  }
}

/**
 * Pine's `ta.ema`: the first `length` values seed the average and the weight `2 / (length + 1)`
 * smooths from there. The state stays as of the last closed bar, so a moving tick never changes it.
 */
export class ExponentialClosedAverage implements ClosedAverage {
  private state: EmaState = INITIAL_EMA_STATE;

  constructor(private readonly length: number) {}

  valueWith(value: number): number | null {
    return emaValue(emaAfter(this.state, value, this.length));
  }

  commit(value: number): void {
    this.state = emaAfter(this.state, value, this.length);
  }
}

/** Pine's `ta.rma` step: the mean leans on itself with the weight `(length - 1) / length`. */
function wilderStep(previous: number, value: number, length: number): number {
  return (previous * (length - 1) + value) / length;
}

/**
 * Pine's `ta.rma`: the mean of the first `length` values seeds it, and every value after that leans on the
 * mean before it. The seed fills from the newest `length - 1` closed values, so a tick never enters it.
 */
export class WilderClosedAverage implements ClosedAverage {
  private readonly seedWindow = new ClosedValueWindow();
  private average: number | null = null;

  constructor(private readonly length: number) {
    this.seedWindow.reset(length - 1);
  }

  valueWith(value: number): number | null {
    return this.averageAfter(value);
  }

  commit(value: number): void {
    const average = this.averageAfter(value);
    if (average === null) {
      this.seedWindow.push(value);
      return;
    }
    this.average = average;
  }

  /** The average the state would take with `value` in, without taking it: the seed fills, then the mean leans. */
  private averageAfter(value: number): number | null {
    if (this.average !== null) {
      return wilderStep(this.average, value, this.length);
    }
    if (!this.seedWindow.isFull()) {
      return null;
    }
    return windowMean([...this.seedWindow.values(), value]);
  }
}

/** The mean of `values` weighting each by its place in the window: the oldest by 1, the newest by the count. */
function weightedMeanOf(values: readonly number[]): number {
  let weighted = 0;
  values.forEach((value, index) => {
    weighted += (index + 1) * value;
  });
  const count = values.length;
  return weighted / ((count * (count + 1)) / 2);
}

/**
 * Pine's `ta.wma`: the newest `length` values weighted by their place, over the sum of those weights. The
 * window holds the closed values, so a tick never enters it.
 */
export class WeightedClosedAverage extends WindowedClosedAverage {
  commit(value: number): void {
    this.window.push(value);
  }

  protected compute(value: number): number {
    return weightedMeanOf([...this.window.values(), value]);
  }
}

/** The lengths of the three weighted averages a Hull average is built from. */
interface HullLengths {
  readonly half: number;
  readonly full: number;
  readonly outer: number;
}

/** How many values the outer weighted average of a Hull average spans: the square root of the length. */
export function hullOuterLength(length: number): number {
  return Math.max(1, Math.round(Math.sqrt(length)));
}

function hullLengthsOf(length: number): HullLengths {
  return { half: Math.max(1, Math.floor(length / 2)), full: length, outer: hullOuterLength(length) };
}

/**
 * Pine's Hull moving average: the gap between a half-length and a full-length weighted average is itself
 * averaged by a weighted average of the square root of the length. The outer average takes in a value only
 * once both inner ones have one, so it never averages a half-formed gap.
 */
export class HullClosedAverage implements ClosedAverage {
  private readonly half: WeightedClosedAverage;
  private readonly full: WeightedClosedAverage;
  private readonly outer: WeightedClosedAverage;

  constructor(length: number) {
    const lengths = hullLengthsOf(length);
    this.half = new WeightedClosedAverage(lengths.half);
    this.full = new WeightedClosedAverage(lengths.full);
    this.outer = new WeightedClosedAverage(lengths.outer);
  }

  valueWith(value: number): number | null {
    const gap = this.gapWith(value);
    return gap === null ? null : this.outer.valueWith(gap);
  }

  commit(value: number): void {
    // The gap reads the inner averages as the last closed bar left them, so it is taken before they move.
    const gap = this.gapWith(value);
    this.half.commit(value);
    this.full.commit(value);
    if (gap !== null) {
      this.outer.commit(gap);
    }
  }

  /** Twice the half-length average less the full-length one, or nothing until both have a value. */
  private gapWith(value: number): number | null {
    const half = this.half.valueWith(value);
    const full = this.full.valueWith(value);
    if (half === null || full === null) {
      return null;
    }
    return 2 * half - full;
  }
}

/** The averages a `Smoothing` input chooses between. */
export type MovingAverageKind = 'SMA' | 'EMA' | 'RMA' | 'WMA';

/** Every average `closedAverageOf` builds, in the order a drop-down lists them. */
export const MOVING_AVERAGE_KINDS: readonly MovingAverageKind[] = ['SMA', 'EMA', 'RMA', 'WMA'];

/** Whether `value` names an average `closedAverageOf` builds. */
export function isMovingAverageKind(value: string): value is MovingAverageKind {
  return (MOVING_AVERAGE_KINDS as readonly string[]).includes(value);
}

/** The average one smoothing kind builds at a given length. */
type AverageFactory = (length: number) => ClosedAverage;

const AVERAGES: Readonly<Record<MovingAverageKind, AverageFactory>> = {
  SMA: (length) => new SimpleClosedAverage(length),
  EMA: (length) => new ExponentialClosedAverage(length),
  RMA: (length) => new WilderClosedAverage(length),
  WMA: (length) => new WeightedClosedAverage(length),
};

/** The average `kind` names, of the given `length`. */
export function closedAverageOf(kind: MovingAverageKind, length: number): ClosedAverage {
  return AVERAGES[kind](length);
}
