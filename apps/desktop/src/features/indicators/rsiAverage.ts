import { WilderClosedAverage, type ClosedAverage } from './closedAverage';

/** Pine's `ta.rsi` of its two averages: no fall reads 100 and no rise reads 0. */
export function rsiFrom(gainAverage: number, lossAverage: number): number {
  if (lossAverage === 0) {
    return 100;
  }
  if (gainAverage === 0) {
    return 0;
  }
  return 100 - 100 / (1 + gainAverage / lossAverage);
}

/**
 * The Wilder averages of a source's rises and its falls: the two means an RSI is read off. The state stays as
 * of the last closed bar, so a tick measures its own change without moving either mean on.
 */
export class RsiAverage {
  private readonly gains: ClosedAverage;
  private readonly losses: ClosedAverage;

  constructor(length: number) {
    this.gains = new WilderClosedAverage(length);
    this.losses = new WilderClosedAverage(length);
  }

  /** The RSI a change gives, or nothing while the two means are still filling. */
  valueWith(change: number): number | null {
    const gains = this.gains.valueWith(Math.max(change, 0));
    const losses = this.losses.valueWith(Math.max(-change, 0));
    if (gains === null || losses === null) {
      return null;
    }
    return rsiFrom(gains, losses);
  }

  /** Moves both means on to a change that closed. */
  commit(change: number): void {
    this.gains.commit(Math.max(change, 0));
    this.losses.commit(Math.max(-change, 0));
  }
}
