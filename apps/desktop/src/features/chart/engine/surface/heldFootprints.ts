import type { BarFootprint } from '../barStyle/volumeFootprint/footprintData';

/** What a held footprint draws onto: the whole set of footprints, and one forming bar's own. */
export interface FootprintDraws {
  footprints(footprints: readonly BarFootprint[]): void;
  formingFootprint(footprint: BarFootprint): void;
}

/**
 * The footprints a chart draws: at once while the chart is visible, and held while it is hidden, so a chart behind
 * another tab paints none of them. A whole set replaces everything held before it, a forming footprint is kept
 * beside the held set and replaces the held footprint of its own bar, and an empty set draws at once because it
 * clears another symbol's or another style's rows.
 * Invariant: while hidden this holds at most one whole set and one footprint per bar beside it, so the set and the
 * forming footprints that came after it draw on return as the one set a chart visible throughout would hold.
 */
export class HeldFootprints {
  private readonly draws: FootprintDraws;
  private visible = true;
  /** The whole set the host last published while hidden, which every later forming read refines. */
  private heldSet: readonly BarFootprint[] | null = null;
  /** The forming footprints that came after the held set, in the order their bars first arrived. */
  private readonly heldForming = new Map<number, BarFootprint>();

  constructor(draws: FootprintDraws) {
    this.draws = draws;
  }

  /** Draws what was held once the chart is on screen again, and holds nothing afterwards. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      return;
    }
    this.drawHeld();
  }

  /** Draws a whole set at once, or holds it in place of everything held before it. */
  footprints(footprints: readonly BarFootprint[]): void {
    // An empty set clears another symbol's or another style's rows, so it never waits for the tab to return.
    if (this.visible || footprints.length === 0) {
      this.dropHeld();
      this.draws.footprints(footprints);
      return;
    }
    this.heldSet = footprints;
    this.heldForming.clear();
  }

  /** Draws one forming bar at once, or holds it beside the footprints already held. */
  formingFootprint(footprint: BarFootprint): void {
    if (this.visible) {
      this.draws.formingFootprint(footprint);
      return;
    }
    // Keyed by its bar, so a later read of that bar replaces it where it stands and the bars keep the order in
    // which they first arrived.
    this.heldForming.set(footprint.openMs, footprint);
  }

  /** Draws the held set with the forming footprints written over it, or the forming footprints one by one. */
  private drawHeld(): void {
    const set = this.heldSet;
    const forming = [...this.heldForming.values()];
    this.dropHeld();
    if (set === null) {
      for (const footprint of forming) {
        this.draws.formingFootprint(footprint);
      }
      return;
    }
    this.draws.footprints(withForming(set, forming));
  }

  /** Holds nothing more: the next set or forming read starts over. */
  private dropHeld(): void {
    this.heldSet = null;
    this.heldForming.clear();
  }
}

/** `set` with `forming` written over the bars it holds, as the host's own map of them would hold them. */
function withForming(set: readonly BarFootprint[], forming: readonly BarFootprint[]): readonly BarFootprint[] {
  if (forming.length === 0) {
    return set;
  }
  const byBar = new Map<number, BarFootprint>();
  for (const footprint of set) {
    byBar.set(footprint.openMs, footprint);
  }
  for (const footprint of forming) {
    byBar.set(footprint.openMs, footprint);
  }
  return [...byBar.values()];
}
