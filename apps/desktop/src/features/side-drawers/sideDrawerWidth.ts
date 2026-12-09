/**
 * Pure width rules for the right-side drawers: the single width shared by every
 * drawer, its clamp against the window, and its persisted preference.
 */

/** Storage key holding the preferred drawer width. */
export const sideDrawerWidthKey = 'better-charts.side-drawer-width.v1';

export const SIDE_DRAWER_DEFAULT_WIDTH_PX = 340;
/**
 * TradingView lets its right panel shrink to 200px, but our trade panel's position values need
 * 230px of content width: at 200px a `.ticket-value` is clipped sideways, so the drawer stops at
 * 240px and keeps a little room for longer values.
 */
export const SIDE_DRAWER_MIN_WIDTH_PX = 240;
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
const DRAWER_TO_STRIP_GAP_PX = 8;
const SIDE_DRAWER_STRIP_WIDTH_PX = 52;

/** Horizontal space the workspace layout itself consumes beside the drawer. */
const LAYOUT_SPACE_BESIDE_DRAWER_PX =
  DASHBOARD_LEFT_PADDING_PX + CHART_TO_DRAWER_GAP_PX + DRAWER_TO_STRIP_GAP_PX + SIDE_DRAWER_STRIP_WIDTH_PX;

/**
 * Window width at and under which the open drawer overlays the chart instead of shrinking it:
 * side-drawers.css holds the same breakpoint in its `@media (max-width: 900px)` rule.
 */
const OVERLAY_BREAKPOINT_PX = 900;

/** Share of the window an overlaying drawer may take: side-drawers.css caps its width at 88vw. */
const OVERLAY_WIDTH_SHARE = 0.88;

/**
 * Widest the drawer may grow for this window: never past SIDE_DRAWER_MAX_WIDTH_PX, and pulled in
 * further when the window itself has less room. A window at or under the overlay breakpoint keeps
 * the drawer over the chart, so the chart reserves no space and only the stylesheet's share caps
 * it; a wider window leaves the chart its minimum width. Never narrower than the minimum.
 */
export function sideDrawerMaxWidth(windowWidth: number): number {
  const windowBound =
    windowWidth <= OVERLAY_BREAKPOINT_PX
      ? Math.floor(windowWidth * OVERLAY_WIDTH_SHARE)
      : windowWidth - LAYOUT_SPACE_BESIDE_DRAWER_PX - CHART_MIN_WIDTH_PX;
  return Math.max(SIDE_DRAWER_MIN_WIDTH_PX, Math.min(SIDE_DRAWER_MAX_WIDTH_PX, windowBound));
}

/** Whole-pixel drawer width kept inside the allowed range for this window. */
export function clampSideDrawerWidth(width: number, windowWidth: number): number {
  const maxWidth = sideDrawerMaxWidth(windowWidth);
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
 * Preferred width read from storage. A stored number is returned untouched so a
 * window that later grows regains the width its user chose; anything else falls
 * back to the default.
 */
export function loadSideDrawerWidth(storage?: Pick<Storage, 'getItem'>): number {
  try {
    const storedValue = (storage ?? localStorage).getItem(sideDrawerWidthKey);
    if (storedValue === null) {
      return SIDE_DRAWER_DEFAULT_WIDTH_PX;
    }
    const parsedValue: unknown = JSON.parse(storedValue);
    if (typeof parsedValue !== 'number' || !Number.isFinite(parsedValue)) {
      return SIDE_DRAWER_DEFAULT_WIDTH_PX;
    }
    return parsedValue;
  } catch {
    return SIDE_DRAWER_DEFAULT_WIDTH_PX;
  }
}

/** Persists the preferred width, tolerating unavailable storage. */
export function saveSideDrawerWidth(width: number, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? localStorage).setItem(sideDrawerWidthKey, JSON.stringify(width));
  } catch {
    /* storage is optional */
  }
}
