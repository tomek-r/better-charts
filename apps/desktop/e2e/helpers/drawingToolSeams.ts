/**
 * The seams the point drawing tool's checks drive it through: its private placement and body-drag entry
 * points, which the checks reach by casting the tool to these shapes.
 */

/** The tool's private placement entry point, driven directly so a press needs no routed pane event. */
export interface PlacementStartSeam {
  beginPlacement(x: number, y: number): boolean;
}

/** The tool's private drag entry point, driven directly with the placed drawing. */
export interface BodyDragStartSeam {
  startDrag(entry: unknown, handle: null, x: number, y: number): boolean;
}
