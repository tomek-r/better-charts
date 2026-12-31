import type { ChartPointerDownPurpose, ChartToolHost } from '../../chart/engine/tools/toolContract';

/**
 * Where a drawing tool's gestures may start: the plot area's own box in pane CSS px. A press on the price
 * or time axis, or on the frame around the pane, belongs to that axis, so no tool starts a drawing or hits
 * one there. The geometric drawings and the profile tools both read it through here.
 */

/** Whether a pane point lies outside the plot area, where no gesture starts and no drawing is hit. */
export function outsidePane(chartRect: { width: number; height: number }, x: number, y: number): boolean {
  return x < 0 || x > chartRect.width || y < 0 || y > chartRect.height;
}

/** Whether a press at a pane point lands outside the plot area, read from the host the tool is handed. */
export function pressOutsidePane(host: ChartToolHost, x: number, y: number): boolean {
  return outsidePane(host.geometry.viewport().chartRect, x, y);
}

/** What a tool does with the press the chart offers it: place an anchor, or edit the committed drawing. */
export interface PressBranches {
  /** The press starts a new drawing at the pointer's pane point. */
  readonly place: (x: number, y: number) => boolean;
  /** The press edits the committed drawing at the pointer's pane point. */
  readonly edit: (x: number, y: number) => boolean;
}

/**
 * Routes a press to the branch it belongs to and answers the way that branch did. A press outside the plot
 * area is no tool's — the axis it landed on owns it — and one inside places an anchor while the chart offers
 * the press as `startNewDrawing`, editing the selected drawing otherwise. Both the geometric drawings and
 * the range profile tool route every press through here, so the pane check and the purpose branch exist once.
 */
export function routePress(
  host: ChartToolHost,
  x: number,
  y: number,
  purpose: ChartPointerDownPurpose,
  branches: PressBranches,
): boolean {
  if (pressOutsidePane(host, x, y)) {
    return false;
  }
  return purpose === 'startNewDrawing' ? branches.place(x, y) : branches.edit(x, y);
}
