import type { CompanionDock } from './companionDock';
import { TWO_PANEL_BREAKPOINT_PX } from './sideDrawerWidth';

/** The left edge of the chart area: the tool rail and the gap beside it. */
const PANELS_LEFT_INSET_PX = 60;

/** The gap a panel keeps from the chart and from the panel beside it. */
const PANEL_GAP_PX = 8;

/** Half the gap: where a drop line runs to sit in the middle of the gap. */
const GAP_CENTER_OFFSET_PX = PANEL_GAP_PX / 2;

/** The chart's left gap: left of the chart area, in the middle of the gap. */
const CHART_LEFT_DROP_LINE_PX = PANELS_LEFT_INSET_PX - GAP_CENTER_OFFSET_PX;

/** Where a drop lands: the dock the companion takes and the line that marks it. */
export interface CompanionDrop {
  readonly dock: CompanionDock;
  readonly lineX: number;
}

/** The layout a drop is measured against: the window, both open panels' widths, and the current dock. */
export interface CompanionDropSpace {
  readonly windowWidth: number;
  /** The trade panel's width, or null while that panel is closed. */
  readonly tradeWidth: number | null;
  readonly companionWidth: number;
  readonly dock: CompanionDock;
}

/** The trade panel's right edge: at the strip, or one companion and its gap left of it. */
function tradeRightEdge(windowWidth: number, companionWidth: number, dock: CompanionDock): number {
  const panelsRight = windowWidth - PANELS_LEFT_INSET_PX;
  if (dock !== 'tradeRight') {
    return panelsRight;
  }
  // A companion docked tradeRight keeps the strip, so the trade panel stands left of the companion.
  return panelsRight - companionWidth - PANEL_GAP_PX;
}

/** The drop beside the open trade panel: the side nearer the pointer, marked in that side's gap. */
function tradeSideDrop(pointerX: number, tradeWidth: number, tradeRight: number): CompanionDrop {
  const tradeLeft = tradeRight - tradeWidth;
  if (pointerX < tradeLeft + tradeWidth / 2) {
    return { dock: 'tradeLeft', lineX: tradeLeft - GAP_CENTER_OFFSET_PX };
  }
  return { dock: 'tradeRight', lineX: tradeRight + GAP_CENTER_OFFSET_PX };
}

/** The drop that keeps the panel in the right-hand layout, marked at the panels' right edge. */
function keptDockDrop(dock: CompanionDock, windowWidth: number): CompanionDrop {
  return {
    dock: dock === 'chartLeft' ? 'tradeLeft' : dock,
    lineX: windowWidth - PANELS_LEFT_INSET_PX,
  };
}

/**
 * Where releasing the companion at `pointerX` docks it and the line marking that spot. The left half
 * of the window always takes the chart's left gap; the right half splits around the trade panel while
 * both panels fit beside the chart, and otherwise keeps the dock the companion already has.
 */
export function companionDropAt(pointerX: number, space: CompanionDropSpace): CompanionDrop {
  const { windowWidth, tradeWidth, companionWidth, dock } = space;
  if (pointerX < windowWidth / 2) {
    return { dock: 'chartLeft', lineX: CHART_LEFT_DROP_LINE_PX };
  }
  if (tradeWidth !== null && windowWidth >= TWO_PANEL_BREAKPOINT_PX) {
    return tradeSideDrop(pointerX, tradeWidth, tradeRightEdge(windowWidth, companionWidth, dock));
  }
  return keptDockDrop(dock, windowWidth);
}
