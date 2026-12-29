/** The mean of `measureOf` over a window the caller has already found non-empty. */
function windowMeanOf(values: readonly number[], measureOf: (value: number) => number): number {
  let sum = 0;
  for (const value of values) {
    sum += measureOf(value);
  }
  return sum / values.length;
}

/** The arithmetic mean of a non-empty window. */
export function windowMean(values: readonly number[]): number {
  return windowMeanOf(values, (value) => value);
}

/**
 * Pine's `ta.stdev`: the population deviation of the window from its mean, so the squared deviations divide
 * by how many values there are rather than by one fewer.
 */
export function windowPopulationStdev(values: readonly number[], mean: number): number {
  return Math.sqrt(windowMeanOf(values, (value) => (value - mean) ** 2));
}

/** How far the window's values sit from their mean on average, whichever way each one sits. */
export function windowMeanAbsDeviation(values: readonly number[], mean: number): number {
  return windowMeanOf(values, (value) => Math.abs(value - mean));
}
