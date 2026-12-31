/**
 * The pane geometry the band builders of every Fib level drawing share: the levels that shade a band at the
 * background's opacity and the order those bands nest in. Everything is in pane CSS px.
 */

/** What every level that shades a band shares: the coefficient that places the band it shades. */
export interface FibBandLevel {
  readonly value: number;
}

/**
 * The levels that shade a band, innermost first: none while the background is off, so only a painted band is
 * ever built and only a painted band is ever hit. A level sits at its own size, so a negative coefficient
 * nests as far out as its size names.
 */
export function fibBandLevelsOf<Level extends FibBandLevel>(
  levels: readonly Level[],
  bandOpacityPercent: number,
): Level[] {
  if (bandOpacityPercent <= 0) {
    return [];
  }
  return [...levels].sort((left, right) => Math.abs(left.value) - Math.abs(right.value));
}
