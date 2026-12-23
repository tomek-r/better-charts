import type { ChartDrawingPoint } from '../../../chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../../../chart/engine/settings/settingInputs';
import type { ChartDrawingShape } from '../../../chart/engine/drawings/toolDrawings';
import type { ChartToolHost } from '../../../chart/engine/tools/toolContract';
import type { RenderViewport } from '../../../chart/engine/surface/overlayRenderer';
import { outsidePane } from '../../geometry/paneBounds';
import { currentQuoteTimeMs } from '../currentQuoteTimeMs';
import { drawFixedRangeProfile } from '../fixedRangeProfileOverlay';
import { drawFixedRangeProfileLoadingWash, drawFixedRangeProfileSpinner } from '../loadingIndicator';
import type { FixedRangeProfileState } from '../profileState';
import type { ProfileRangeKind } from '../profileRangeKind';
import {
  isRangeOpen,
  type FixedRangeProfileRange,
  type PlacedFixedRangeProfile,
  type RangeBoundary,
} from '../fixedRangeProfileRange';
import { FixedRangeProfileRequester } from '../requests/fixedRangeProfileRequester';
import {
  DEFAULT_FIXED_RANGE_PROFILE_SETTINGS,
  readFixedRangeProfileSettings,
  sameProfileRequestParams,
  type FixedRangeProfileSettings,
} from '../fixedRangeProfileSettings';
import type { TickProfileRequestQueue } from '../requests/tickProfileRequestQueue';
import { boundaryAtX, drawHandles, handleXsFor, type HandleEdges } from './handles';
import { MS_PER_SECOND } from '../../../../shared/time/units';

/** How far above or below a painted level line a press still selects the profile. */
const LEVEL_LINE_HIT_PX = 4;

/** Whether the point lies in a rectangle the last paint reported; an unreported edge means nothing was painted. */
function isInsideReportedArea(
  x: number,
  y: number,
  [left, right, top, bottom]: ReadonlyArray<number | undefined>,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    top !== undefined &&
    bottom !== undefined &&
    x >= left &&
    x <= right &&
    y >= top &&
    y <= bottom
  );
}

/** Whether the point is on or beside a painted level line (POC/VAH/VAL), within the span the lines cover. */
function nearPaintedLevelLine(hit: FixedRangeProfileState['hit'], x: number, y: number): boolean {
  const { levelLeft, levelRight } = hit;
  if (levelLeft === undefined || levelRight === undefined || x < levelLeft || x > levelRight) {
    return false;
  }
  const lineYs = [hit.pocY, hit.vahY, hit.valY];
  return lineYs.some((lineY) => lineY !== undefined && Math.abs(y - lineY) <= LEVEL_LINE_HIT_PX);
}

/**
 * Whether the point is on the painted bars, the painted value labels, the painted histogram box or a painted
 * level line, wherever Extend Right takes them.
 */
function paintedAreaContains(hit: FixedRangeProfileState['hit'], x: number, y: number): boolean {
  return (
    isInsideReportedArea(x, y, [hit.profileLeft, hit.profileRight, hit.profileTop, hit.profileBottom]) ||
    isInsideReportedArea(x, y, [
      hit.valuesColumnLeft,
      hit.valuesColumnRight,
      hit.valuesColumnTop,
      hit.valuesColumnBottom,
    ]) ||
    isInsideReportedArea(x, y, [hit.boxLeft, hit.boxRight, hit.boxTop, hit.boxBottom]) ||
    nearPaintedLevelLine(hit, x, y)
  );
}

/** How one drawing paints itself: the selection highlight, and the range a boundary drag previews. */
export interface FixedRangeProfilePaintOptions {
  selected: boolean;
  preview?: PlacedFixedRangeProfile;
}

/** What one tool hands every drawing it builds: its chart, the queue of the port and the kind of range to draw. */
export interface FixedRangeProfileDrawingContext {
  readonly host: ChartToolHost;
  readonly queue: TickProfileRequestQueue;
  readonly kind: ProfileRangeKind;
}

/** What one drawing reports about itself: its window and whether its computed profile is painted. */
export interface FixedRangeProfileDrawingSummary {
  range: { fromMs: number; endMs: number };
  hasProfile: boolean;
}

/**
 * One placed volume profile range: its window, the slot its right-hand handle sits on, its overlay state
 * and the request behind it. The tool's collection owns its id, lock, visibility and settings; a drawing
 * owns everything about what it shows, so two drawings never share a request, a result or a paint.
 *
 * The two factories are the only ways in: `placed` for a range the user just committed, `restored`
 * for one the app read back from storage. A restored window the loaded bars cannot place yet (they
 * had none, or started after it) stays a drawing without a slot: it exports unchanged, paints
 * nothing and asks for nothing until the bars that hold it arrive.
 */
export class FixedRangeProfileDrawing implements ChartDrawingShape {
  /** The overlay's state: this drawing's range, its profile and the flags the requester writes. */
  readonly state: FixedRangeProfileState = { range: null, hit: {} };

  private window: FixedRangeProfileRange;
  /** Open time of the slot kept at placement; the kind answers the right edge for the present bars. */
  private keptSlotOpenMs: number | undefined;
  /** Whether the loaded bars held the window's right edge at the last bar change. */
  private placedOnBars = false;
  private readonly host: ChartToolHost;
  private readonly queue: TickProfileRequestQueue;
  private readonly kind: ProfileRangeKind;
  private readonly requester: FixedRangeProfileRequester;
  /** The shared queue tells drawings apart by a key of their own; the stored id belongs to the collection. */
  private readonly queueKey = crypto.randomUUID();
  /** Whether the newest bar opened before the window end at the last bar change: its last bar may gain ticks. */
  private wasOpenAtLastBarsChange = false;
  /** The timeframe of the bars `wasOpenAtLastBarsChange` was judged on. */
  private lastTimeframe: string | undefined;
  /** The resolved settings the collection last gave this drawing; the defaults until it does. */
  private settings: FixedRangeProfileSettings = DEFAULT_FIXED_RANGE_PROFILE_SETTINGS;
  /** Whether the collection shows this drawing; a hidden one asks for nothing, so a settings change waits. */
  private shown = false;
  /** Whether the last paint drew the boundary lines and circles; the e2e suite reads it instead of sampling pixels. */
  private handlesPainted = false;

  private constructor(
    context: FixedRangeProfileDrawingContext,
    window: FixedRangeProfileRange,
    keptSlotOpenMs: number | undefined,
  ) {
    this.host = context.host;
    this.queue = context.queue;
    this.kind = context.kind;
    this.window = { fromMs: window.fromMs, endMs: window.endMs };
    this.keptSlotOpenMs = keptSlotOpenMs;
    this.requester = new FixedRangeProfileRequester(
      this.host,
      this.queue.portFor(this.queueKey),
      this.state,
      () => this.window,
      () => this.settings.requestParams,
    );
    this.markPlaced();
  }

  /** A drawing the user just placed: its handle sits on the slot the gesture anchored to. */
  static placed(context: FixedRangeProfileDrawingContext, range: PlacedFixedRangeProfile): FixedRangeProfileDrawing {
    return new FixedRangeProfileDrawing(context, range, range.lastSlotOpenMs);
  }

  /** A drawing read back from the app's storage, already validated by the collection and the factory. */
  static restored(
    context: FixedRangeProfileDrawingContext,
    window: FixedRangeProfileRange,
    keptSlotOpenMs: number | undefined,
  ): FixedRangeProfileDrawing {
    return new FixedRangeProfileDrawing(context, window, keptSlotOpenMs);
  }

  /** The anchors the app stores for this drawing's window. */
  points(): ChartDrawingPoint[] {
    return this.kind.windowPoints(this.window);
  }

  /** The committed window and where its right-hand handle sits; null until the loaded bars place it. */
  placedRange(): PlacedFixedRangeProfile | null {
    const lastSlotOpenMs = this.rightEdgeSlotOpenMs();
    return lastSlotOpenMs === undefined ? null : { ...this.window, lastSlotOpenMs };
  }

  /** Commits a new range: it becomes this drawing's window and its profile is requested again. */
  commitRange(range: PlacedFixedRangeProfile): void {
    this.window = { fromMs: range.fromMs, endMs: range.endMs };
    this.keptSlotOpenMs = range.lastSlotOpenMs;
    this.markPlaced();
    this.requestProfile();
  }

  /** The pane x of both handles of `range`. */
  handleXs(range: PlacedFixedRangeProfile): HandleEdges {
    return handleXsFor(this.host.geometry, range);
  }

  /** Which boundary a press at pane x would drag, null when x is not on a handle or the window is unplaced. */
  handleAt(x: number): RangeBoundary | null {
    const placed = this.placedRange();
    return placed === null ? null : boundaryAtX(this.handleXs(placed), x, this.kind.handledBoundaries);
  }

  /**
   * Whether the pane point selects this profile: on a handle, between the handles, on the painted bars (which
   * may leave the band), on the painted value labels, in the painted histogram box or beside a painted level
   * line, wherever Extend Right takes the box and the lines.
   */
  contains(x: number, y: number): boolean {
    const placed = this.placedRange();
    if (placed === null || outsidePane(this.host.geometry.viewport().chartRect, x, y)) {
      return false;
    }
    const { fromX, toX } = this.handleXs(placed);
    return (
      this.handleAt(x) !== null ||
      (x >= Math.min(fromX, toX) && x <= Math.max(fromX, toX)) ||
      paintedAreaContains(this.state.hit, x, y)
    );
  }

  /** A boundary preview hides the result until the drag is released or cancelled. */
  setPreviewing(previewing: boolean): void {
    this.state.previewing = previewing;
  }

  /** Whether the painted profile answers the committed range rather than a preview. */
  hasProfile(): boolean {
    return this.state.profile !== undefined && !this.state.previewing;
  }

  /** Whether the last paint showed the boundary lines and circles. */
  wereHandlesPainted(): boolean {
    return this.handlesPainted;
  }

  /** This drawing as the e2e suite names it: its window and its result. */
  summary(): FixedRangeProfileDrawingSummary {
    return { range: { fromMs: this.window.fromMs, endMs: this.window.endMs }, hasProfile: this.hasProfile() };
  }

  /**
   * Asks for the profile of the committed window. A drawing the loaded bars do not place yet asks
   * once they do, because a request needs the slot its window ends in.
   */
  requestProfile(): void {
    if (this.rightEdgeSlotOpenMs() === undefined) {
      return;
    }
    this.requester.requestProfile(this.window);
  }

  /**
   * Reported on every change, not only on a new bar, because ticks inside the forming bar belong to
   * the profile too; the requester throttles the refresh. The change in which a bar opens at or
   * after the window end is reported once more, as the final refresh, and later changes are not. The
   * end itself never moves, so the range is re-evaluated against whatever the newest bar is, e.g.
   * after a timeframe switch.
   */
  barsChanged(): void {
    if (this.host.barSeries.bars.length === 0) {
      return;
    }
    if (this.placedRange() === null) {
      return;
    }
    if (!this.placedOnBars) {
      // The bars that place a stored drawing are also the ones it was waiting for.
      this.markPlaced();
      this.requestProfile();
      return;
    }
    const wasOpen = this.wasOpenAtLastBarsChange;
    this.wasOpenAtLastBarsChange = this.isOpen();
    const timeframe = this.host.barSeries.timeframe;
    if (timeframe !== this.lastTimeframe) {
      // The profile is timeframe-independent, so "was open" on the previous timeframe's bars is no reason for a
      // final refresh. A request still unsettled is renewed rather than waited for; a loaded profile stays.
      this.lastTimeframe = timeframe;
      this.requester.renewUnsettledRequest(this.window);
      if (this.wasOpenAtLastBarsChange) {
        this.requester.requestThrottledRefresh(this.window);
      }
      return;
    }
    if (wasOpen || this.wasOpenAtLastBarsChange) {
      this.requester.requestThrottledRefresh(this.window);
    }
  }

  draw(ctx: CanvasRenderingContext2D, viewport: RenderViewport, options: FixedRangeProfilePaintOptions): void {
    const placed = options.preview ?? this.placedRange();
    if (placed === null) {
      return;
    }
    // The histogram first, isolated so its style does not leak, then the handles.
    const handles = this.handleXs(placed);
    ctx.save();
    drawFixedRangeProfile(ctx, viewport, this.state, this.settings.appearance, handles, this.newestBarX());
    ctx.restore();
    // Veil the histogram but not the handles, which stay crisp; the loader goes on top of both.
    drawFixedRangeProfileLoadingWash(ctx, viewport, this.state, handles);
    this.handlesPainted = options.selected;
    if (options.selected) {
      drawHandles(ctx, viewport, handles, this.kind.handledBoundaries);
    }
    drawFixedRangeProfileSpinner(ctx, viewport, this.state, Date.now(), handles);
  }

  /** Hidden: the drawing stops refreshing and leaves the queue; shown again: it asks for its profile again. */
  visibilityChanged(visible: boolean): void {
    this.shown = visible;
    if (visible) {
      this.requestProfile();
      return;
    }
    this.requester.suspendRequests();
    this.queue.release(this.queueKey);
  }

  /**
   * New resolved settings. Only the ones that shape the computation (rows, value area) ask for a new profile; the
   * request replaces the awaited one and, for this drawing, the load in flight. The rest repaint with the
   * collection's own repaint.
   */
  settingsChanged(settings: SettingValues): void {
    const previous = this.settings.requestParams;
    this.settings = readFixedRangeProfileSettings(settings);
    if (this.shown && !sameProfileRequestParams(previous, this.settings.requestParams)) {
      this.requestProfile();
    }
  }

  /** The tool goes away: this drawing gives up its place in the shared queue without a backend cancel. */
  abandonQueuedWork(): void {
    this.queue.abandon(this.queueKey);
  }

  /** The drawing goes away: abandon its request, stop the backend load behind it and stop listening. */
  dispose(): void {
    this.requester.cancelRequest();
    this.requester.dispose();
  }

  /** The pane x of the newest loaded bar, where Extend Right reaches; undefined while no bars are loaded. */
  private newestBarX(): number | undefined {
    const newestBar = this.host.barSeries.bars.at(-1);
    return newestBar === undefined ? undefined : this.host.geometry.timeToX(newestBar.time * MS_PER_SECOND);
  }

  /** Records the window's placement on the loaded bars and the timeframe whose bars judge its open state. */
  private markPlaced(): void {
    this.placedOnBars = this.placedRange() !== null;
    this.lastTimeframe = this.host.barSeries.timeframe;
    this.wasOpenAtLastBarsChange = this.isOpen();
  }

  /** Asks the kind where the right edge sits for the bars loaded now, from the window and the kept slot. */
  private rightEdgeSlotOpenMs(): number | undefined {
    return this.kind.rightEdgeSlotOpenMs(this.host.barSeries, this.window, this.keptSlotOpenMs);
  }

  /** Whether the window may still gain ticks, judged by the newest bar and by the feed's newest quote. */
  private isOpen(): boolean {
    return isRangeOpen(this.host.barSeries, this.window, currentQuoteTimeMs(this.host));
  }
}
