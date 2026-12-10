/**
 * The chart library refuses equal times, so two bars whose times only order them are drawn a second apart.
 * A seconds bar needs none of that, because its block start already is its own.
 */
const MINIMUM_BAR_GAP_SECONDS = 1;

/** When a bar whose own second is `timeSeconds` is drawn: then, unless the bar before it already has that second. */
export function barTimeAfter(previousTime: number | undefined, timeSeconds: number): number {
  return previousTime === undefined ? timeSeconds : Math.max(timeSeconds, previousTime + MINIMUM_BAR_GAP_SECONDS);
}
