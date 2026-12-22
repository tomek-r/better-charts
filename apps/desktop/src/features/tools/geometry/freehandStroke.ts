import type { GeometricAnchor } from './anchorPoint';
import type { PanePoint } from './lineGeometry';

/**
 * One freehand stroke as the pointer draws it: the press adds its first anchor, every move with the button
 * held adds the next one once the pointer has travelled far enough from the last, and the release ends the
 * stroke. A stroke longer than a record holds is thinned rather than cut off, so its first and last point and
 * the way it curves stay where the user drew them.
 */

/** How far, in pane px, the pointer travels from the last anchor drawn before the next one is added. */
export const FREEHAND_REACH_PX = 2;

/** The most anchors one record holds: a stroke reaching the bound drops every second anchor it drew. */
export const FREEHAND_POINT_BOUND = 2000;

/** The fewest anchors a stroke keeps: a single anchor draws no line, so such a stroke is dropped. */
export const MIN_FREEHAND_ANCHORS = 2;

/** How much further apart the anchors of a thinned stroke go: the reach doubles at every thinning. */
const THINNED_REACH_FACTOR = 2;

/** The anchors of one stroke being drawn, with the reach the next one must meet and the bound of a record. */
export class FreehandStroke {
  private readonly drawn: GeometricAnchor[] = [];
  /** The pane point of the anchor drawn last, which the reach is measured from; null before the first. */
  private lastAt: PanePoint | null = null;
  /** How far the next anchor must stand from the last: doubles whenever the stroke is thinned. */
  private reachPx = FREEHAND_REACH_PX;

  /**
   * Adds the anchor under a pointer at `at` once the pointer stands at least the reach from the anchor drawn
   * last, which a stroke's first anchor always does. Answers whether the stroke took it.
   */
  add(at: PanePoint, anchor: GeometricAnchor): boolean {
    if (!this.isFarEnough(at)) {
      return false;
    }
    this.drawn.push(anchor);
    this.lastAt = at;
    if (this.drawn.length >= FREEHAND_POINT_BOUND) {
      this.thin();
    }
    return true;
  }

  /**
   * The anchors the stroke has drawn, in the order the pointer drew them: the stroke's own list, which goes on
   * growing until the stroke ends, so a move never copies the points drawn before it.
   */
  anchors(): readonly GeometricAnchor[] {
    return this.drawn;
  }

  /** Whether the pointer stands far enough from the anchor drawn last; the first anchor always does. */
  private isFarEnough(at: PanePoint): boolean {
    const last = this.lastAt;
    if (last === null) {
      return true;
    }
    return Math.hypot(at.x - last.x, at.y - last.y) >= this.reachPx;
  }

  /**
   * Halves the stroke at the bound of a record instead of cutting it off: every second anchor drawn drops, the
   * first and the last stay, and the reach doubles so the anchors go on spreading over the same stroke.
   */
  private thin(): void {
    const lastIndex = this.drawn.length - 1;
    const kept: GeometricAnchor[] = [];
    for (let index = 0; index <= lastIndex; index += 1) {
      if (index % 2 === 0 || index === lastIndex) {
        kept.push(this.drawn[index]);
      }
    }
    this.drawn.splice(0, this.drawn.length, ...kept);
    this.reachPx *= THINNED_REACH_FACTOR;
  }
}
