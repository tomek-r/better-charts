/**
 * The pure box the tools share in pane CSS px: the rectangle a text, a label or a drawn mark covers, and the
 * press test on it, which counts a point on the box's edge as inside.
 */

/** A box in pane CSS px. */
export interface PaneBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Whether a pane point lies inside a box, the box's edges included. */
export function paneBoxHolds(box: PaneBox, x: number, y: number): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}
