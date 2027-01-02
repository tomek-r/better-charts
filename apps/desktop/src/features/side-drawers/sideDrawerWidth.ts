/**
 * Pure width rules for the right-side drawers: each place's own width preference, its
 * clamp against the window and against the panel of the other place, and its range.
 */

import { readStoredJson, writeStoredJson } from '../../shared/storedValue';
import type { SideDrawerPlace } from './sideDrawerCatalog';

/** Storage key per place: the trade place keeps the key its width was already stored under. */
const STORAGE_KEYS: Readonly<Record<SideDrawerPlace, string>> = {
  trade: 'better-charts.side-drawer-width.v1',
  companion: 'better-charts.side-drawer-companion-width.v1',
};

/** The storage key holding `place`'s preferred width. */
export function sideDrawerWidthKey(place: SideDrawerPlace): string {
  return STORAGE_KEYS[place];
}

export const SIDE_DRAWER_DEFAULT_WIDTH_PX = 340;
/**
 * A drawer never shrinks below the width its content is laid out for by default, the trade panel's,
 * so the edge only ever widens it.
 */
export const SIDE_DRAWER_MIN_WIDTH_PX = SIDE_DRAWER_DEFAULT_WIDTH_PX;
/**
 * A drawer only ever grows a little past its 340px default, however wide the window: without this
 * cap the window-based bound let a drag stretch it across most of a wide window, swallowing the chart.
 */
export const SIDE_DRAWER_MAX_WIDTH_PX = 480;
export const SIDE_DRAWER_KEYBOARD_STEP_PX = 10;

/**
 * A drag that would leave the drawer narrower than this closes it instead of
 * pinning it to the minimum, the way TradingView's right panel closes.
 */
export const SIDE_DRAWER_CLOSE_BELOW_PX = 50;

const CHART_MIN_WIDTH_PX = 400;

const DASHBOARD_LEFT_PADDING_PX = 60;
const CHART_TO_DRAWER_GAP_PX = 8;
const DRAWER_TO_DRAWER_GAP_PX = 8;
const DRAWER_TO_STRIP_GAP_PX = 8;
const SIDE_DRAWER_STRIP_WIDTH_PX = 52;

/** Horizontal space the workspace layout itself consumes beside one open drawer. */
const LAYOUT_SPACE_BESIDE_DRAWER_PX =
  DASHBOARD_LEFT_PADDING_PX + CHART_TO_DRAWER_GAP_PX + DRAWER_TO_STRIP_GAP_PX + SIDE_DRAWER_STRIP_WIDTH_PX;

/** The same space beside two open drawers, one of which brings its own handle and gap. */
const LAYOUT_SPACE_BESIDE_TWO_DRAWERS_PX = LAYOUT_SPACE_BESIDE_DRAWER_PX + DRAWER_TO_DRAWER_GAP_PX;

/**
 * Window width at and above which both panels stand beside the chart, which still keeps its minimum
 * width: the space the layout consumes beside two drawers, both panels at their minimum and the
 * chart's minimum. Under it the companion overlays the chart instead: side-drawers.css holds the
 * same breakpoint in its `@media (max-width: 1215px)` rule.
 */
export const TWO_PANEL_BREAKPOINT_PX =
  LAYOUT_SPACE_BESIDE_TWO_DRAWERS_PX + 2 * SIDE_DRAWER_MIN_WIDTH_PX + CHART_MIN_WIDTH_PX;

/**
 * Window width at and under which the open drawer overlays the chart instead of shrinking it:
 * side-drawers.css holds the same breakpoint in its `@media (max-width: 900px)` rule.
 */
const OVERLAY_BREAKPOINT_PX = 900;

/** Share of the window an overlaying drawer may take: side-drawers.css caps its width at 88vw. */
const OVERLAY_WIDTH_SHARE = 0.88;

/** Room the window keeps right of the companion beside the trade panel: the strip and its two gaps. */
const COMPANION_TO_WINDOW_EDGE_PX = SIDE_DRAWER_STRIP_WIDTH_PX + DRAWER_TO_STRIP_GAP_PX + DRAWER_TO_DRAWER_GAP_PX;

/**
 * The room `place`'s panel is clamped against: the window and the width the other place's panel
 * reserves inside it.
 */
export interface SideDrawerSpace {
  readonly place: SideDrawerPlace;
  readonly windowWidth: number;
  /**
   * Width the other place's panel takes, or null while that place shows no panel: the companion's
   * minimum for the trade place, the width the trade panel is really drawn at for the companion place.
   */
  readonly otherPlaceWidth: number | null;
}

/**
 * Widest the panel may grow while the window keeps the chart beside it: the chart keeps
 * CHART_MIN_WIDTH_PX, the layout keeps its gaps, and the other place's panel keeps its width.
 */
function chartBound(windowWidth: number, otherPlaceWidth: number | null): number {
  if (otherPlaceWidth === null) {
    return windowWidth - LAYOUT_SPACE_BESIDE_DRAWER_PX - CHART_MIN_WIDTH_PX;
  }
  return windowWidth - LAYOUT_SPACE_BESIDE_TWO_DRAWERS_PX - otherPlaceWidth - CHART_MIN_WIDTH_PX;
}

/** Widest a panel may grow over the chart: the share of the window the stylesheet lets it take. */
function overlayBound(windowWidth: number): number {
  return Math.floor(windowWidth * OVERLAY_WIDTH_SHARE);
}

/** Widest the companion may grow beside the trade panel before its left edge leaves the window. */
function roomLeftOfTradePanelBound(windowWidth: number, tradePanelWidth: number): number {
  return windowWidth - COMPANION_TO_WINDOW_EDGE_PX - tradePanelWidth;
}

/** Room the window leaves `place`'s panel, before the fixed limits of a panel are applied. */
function sideDrawerRoom({ place, windowWidth, otherPlaceWidth }: SideDrawerSpace): number {
  if (windowWidth <= OVERLAY_BREAKPOINT_PX) {
    return overlayBound(windowWidth);
  }
  if (otherPlaceWidth === null || windowWidth >= TWO_PANEL_BREAKPOINT_PX) {
    return chartBound(windowWidth, otherPlaceWidth);
  }
  // Under the two-panel threshold the companion stands beside the trade panel over the chart, which
  // keeps its room as if alone, so the companion takes only the room left of it.
  if (place === 'companion') {
    return roomLeftOfTradePanelBound(windowWidth, otherPlaceWidth);
  }
  return chartBound(windowWidth, null);
}

/**
 * Widest `place`'s panel may grow: never past SIDE_DRAWER_MAX_WIDTH_PX, and pulled in further when the
 * window leaves less room. A window at or under the overlay breakpoint keeps the panels over the
 * chart, so the chart reserves no space and only the stylesheet's share caps them; a wider window
 * leaves the chart its minimum width, or lets the companion overlay it under
 * TWO_PANEL_BREAKPOINT_PX. Never narrower than the minimum.
 */
export function sideDrawerMaxWidth(space: SideDrawerSpace): number {
  const room = sideDrawerRoom(space);
  return Math.max(SIDE_DRAWER_MIN_WIDTH_PX, Math.min(SIDE_DRAWER_MAX_WIDTH_PX, room));
}

/** Whole-pixel panel width kept inside the range its window and the panel beside it allow. */
export function clampSideDrawerWidth(width: number, space: SideDrawerSpace): number {
  const maxWidth = sideDrawerMaxWidth(space);
  return Math.min(Math.max(Math.round(width), SIDE_DRAWER_MIN_WIDTH_PX), maxWidth);
}

/**
 * True when a drag released at `draggedWidth` would leave the drawer too narrow to
 * keep open, so the release closes it instead.
 */
export function closesSideDrawer(draggedWidth: number): boolean {
  return draggedWidth < SIDE_DRAWER_CLOSE_BELOW_PX;
}

/**
 * `place`'s preferred width read from storage. A stored number is returned untouched so a window that
 * later grows regains the width its user chose; anything else, a place with nothing stored included,
 * falls back to the default.
 */
export function loadSideDrawerWidth(place: SideDrawerPlace, storage?: Pick<Storage, 'getItem'>): number {
  const value = readStoredJson(sideDrawerWidthKey(place), storage);
  return typeof value === 'number' && Number.isFinite(value) ? value : SIDE_DRAWER_DEFAULT_WIDTH_PX;
}

/** Persists `place`'s preferred width, tolerating unavailable storage. */
export function saveSideDrawerWidth(place: SideDrawerPlace, width: number, storage?: Pick<Storage, 'setItem'>): void {
  writeStoredJson(sideDrawerWidthKey(place), width, storage);
}
