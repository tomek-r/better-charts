import { ChartDrawingCollection, type ChartDrawingEntry } from '../../chart/engine/drawings/chartDrawingCollection';
import type { ChartDrawingPoint } from '../../chart/engine/drawings/drawingRecord';
import type { ChartDrawingFactory } from '../../chart/engine/drawings/toolDrawings';
import { anchorAtX, type BarAnchor } from '../../chart/engine/tools/barAnchor';
import {
  type ChartDrawingPaintTarget,
  type ChartDrawTarget,
  type ChartPointerDownPurpose,
  type ChartPointerUpOutcome,
  type ChartTool,
  type ChartToolHost,
  type ChartToolResetReason,
} from '../../chart/engine/tools/toolContract';
import { routePress, type PressBranches } from '../geometry/paneBounds';
import { finishBoundaryDrag, moveBoundary, startBoundaryDrag, type BoundaryDrag } from './boundaryDrag';
import { FixedRangeProfileDrawing, type FixedRangeProfileDrawingContext } from './drawing/fixedRangeProfileDrawing';
import { drawHandles, handleXsFor } from './drawing/handles';
import type { PlacedFixedRangeProfile } from './fixedRangeProfileRange';
import { SINGLE_PRESS, type ProfileRangeKind } from './profileRangeKind';
import { holdSharedTickProfileQueue, type TickProfileQueueHold } from './requests/sharedTickProfileQueue';
import { FIXED_RANGE_PROFILE_INPUTS, FIXED_RANGE_PROFILE_STYLES } from './settingsSchema';
import { createFixedRangeProfileTestApi, type FixedRangeProfileTestApi } from './testApi';

/**
 * Turns the anchors the app stored back into drawings of the tool's kind. A window the loaded bars cannot
 * place yet stays a drawing without a slot: it exports unchanged, and gets its profile once the bars that
 * hold it arrive. Only a window the loaded history will never reach is dropped.
 */
class FixedRangeProfileFactory implements ChartDrawingFactory<FixedRangeProfileDrawing> {
  constructor(private readonly context: FixedRangeProfileDrawingContext) {}

  restore(points: readonly ChartDrawingPoint[]): FixedRangeProfileDrawing | undefined {
    const { host, kind } = this.context;
    const window = kind.readWindow(points);
    if (window === undefined) {
      return undefined;
    }
    const lastSlotOpenMs = kind.rightEdgeSlotOpenMs(host.barSeries, window, undefined);
    const barsLoaded = host.barSeries.bars.length > 0;
    if (lastSlotOpenMs === undefined && barsLoaded) {
      // These bars start after the window: no slot of theirs can carry its handle.
      return undefined;
    }
    return FixedRangeProfileDrawing.restored(this.context, window, lastSlotOpenMs);
  }
}

/**
 * One volume profile range tool: the gesture that places a range, the boundary drag and the drawings it
 * routes them to. The kind decides how a range is placed, stored and read back and which of its edges the
 * user drags; everything else is shared by every profile tool. The shared collection owns the drawings' ids,
 * paint order, selection, lock, visibility and settings; this class decides which drawing a press addresses,
 * how a range is committed and how a drawing paints, and reports every committed change to the host. The
 * start of a range is always a real bar, the end may sit in the empty area right of the newest bar.
 *
 * The drawings ask through the queue of their market data port, which every tool of that port shares,
 * because the backend computes a single tick profile at a time.
 */
export class FixedRangeProfileTool implements ChartTool {
  private first: BarAnchor | null = null;
  private hover: BarAnchor | null = null;
  private pressed: BarAnchor | null = null;
  private drag: BoundaryDrag | null = null;
  readonly drawings: ChartDrawingCollection<FixedRangeProfileDrawing>;
  private readonly queueHold: TickProfileQueueHold;
  private readonly drawingContext: FixedRangeProfileDrawingContext;
  /** The tool's two press branches: place a range at the pointer, or drag a selected boundary there. */
  private readonly profileBranches: PressBranches = {
    place: (x) => this.beginPlacement(x),
    edit: (x) => this.beginBoundaryDrag(x),
  };

  constructor(
    private readonly host: ChartToolHost,
    private readonly kind: ProfileRangeKind,
  ) {
    this.queueHold = holdSharedTickProfileQueue(host.marketDataPort);
    this.drawingContext = { host, queue: this.queueHold.queue, kind };
    this.drawings = new ChartDrawingCollection<FixedRangeProfileDrawing>(
      { inputs: FIXED_RANGE_PROFILE_INPUTS, styles: FIXED_RANGE_PROFILE_STYLES, points: kind.points },
      new FixedRangeProfileFactory(this.drawingContext),
      () => host.requestRepaint(),
    );
  }

  /** Whether a click-drag is mid-gesture, which the owner must cancel on a tool switch. */
  hasGesture(): boolean {
    return this.pressed !== null || this.first !== null || this.drag !== null;
  }

  pointerDown(x: number, y: number, purpose: ChartPointerDownPurpose): boolean {
    return routePress(this.host, x, y, purpose, this.profileBranches);
  }

  pointerMove(x: number): boolean {
    if (this.first !== null) {
      this.hover = anchorAtX(this.host, x) ?? this.hover;
      this.host.requestRepaint();
      return true;
    }
    if (this.drag === null) {
      return false;
    }
    moveBoundary(this.host, this.drag, x);
    return true;
  }

  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    const commit = outcome === 'released';
    if (this.pressed !== null) {
      return this.endPlacementStep(this.pressed, commit);
    }
    const drag = this.drag;
    if (drag === null) {
      return false;
    }
    this.drag = null;
    finishBoundaryDrag(this.host, drag, commit);
    return true;
  }

  cancelGesture(): void {
    this.pointerUp('cancelled');
    this.first = null;
    this.hover = null;
    this.host.requestRepaint();
  }

  /** Places the drawings stored before the bars arrived and keeps the visible open ranges fresh. */
  barsChanged(): void {
    for (const { drawing, visible } of this.drawings.entries()) {
      // A hidden drawing asks for nothing: showing it again is what starts its request. A boundary
      // drag owns its range until it is released or cancelled.
      if (visible && drawing !== this.drag?.drawing) {
        drawing.barsChanged();
      }
    }
  }

  /** Paints the half-placed range; committed drawings paint through `drawDrawing`, in the chart's order. */
  draw({ context, viewport, layer }: ChartDrawTarget): void {
    // The price-axis pass paints nothing: the histogram clips to the pane rect, which
    // that pass shifts entirely off the axis canvas.
    if (layer.surface !== 'pane' || layer.depth !== 'belowTradingOverlays') {
      return;
    }
    this.drawPlacementPreview(context, viewport);
  }

  /** Paints one committed drawing where the chart's stacking order puts it: below the bars or over them. */
  drawDrawing({ context, viewport }: ChartDrawingPaintTarget, drawingId: string): void {
    const entry = this.entryOf(drawingId);
    if (entry === undefined) {
      return;
    }
    const preview = this.drag?.drawing === entry.drawing ? this.drag.preview : undefined;
    entry.drawing.draw(context, viewport, { selected: entry.selected, preview });
  }

  /** Every reason drops the drawings; a symbol change also stops the backend work behind them, with one cancel. */
  reset(reason: ChartToolResetReason): void {
    // A tool with no drawing leaves the shared queue alone: clearing it would drop the load of the other
    // tool of that port before its cancel reaches the backend.
    if (this.drawings.entries().length > 0) {
      this.dropDrawings(reason);
    }
    this.drag = null;
    this.cancelGesture();
    this.host.requestRepaint();
  }

  dispose(): void {
    // Every drawing gives its place in the shared queue up before it stops listening, which sends no cancel:
    // the load of the other tool of the port runs on. The last hold to let go disposes the queue itself.
    for (const { drawing } of this.drawings.entries()) {
      drawing.abandonQueuedWork();
    }
    this.drawings.clear();
    this.queueHold.release();
  }

  testApi(): FixedRangeProfileTestApi {
    return createFixedRangeProfileTestApi(this.drawings, () => this.drag);
  }

  private beginBoundaryDrag(x: number): boolean {
    const drag = startBoundaryDrag(this.host, this.drawings, x);
    if (drag === null) {
      return false;
    }
    this.drag = drag;
    this.host.requestRepaint();
    return true;
  }

  /** The first press of a range: inside the pane the tool consumes it, anchored or not. */
  private beginPlacement(x: number): boolean {
    const anchor = anchorAtX(this.host, x);
    if (anchor !== null) {
      this.pressed = anchor;
    }
    this.host.requestRepaint();
    return true;
  }

  private endPlacementStep(anchor: BarAnchor, commit: boolean): boolean {
    this.pressed = null;
    if (commit) {
      this.takePlacementAnchor(anchor);
    }
    this.host.requestRepaint();
    return true;
  }

  /** Drops every drawing with its backend work: a symbol change stops the load in flight with one cancel. */
  private dropDrawings(reason: ChartToolResetReason): void {
    if (reason === 'symbol') {
      this.queueHold.queue.cancelInFlight();
    }
    // Forgetting the requests first is what keeps dropping the drawings from cancelling one by one.
    this.queueHold.queue.clear();
    this.drawings.clear();
  }

  /** One press: a two-press kind waits for its second anchor, a one-press kind commits from its anchor. */
  private takePlacementAnchor(anchor: BarAnchor): void {
    if (this.kind.pressesToPlace === SINGLE_PRESS) {
      this.placeKindRange([anchor]);
      return;
    }
    this.holdFirstAnchor(anchor);
  }

  /** Holds the first anchor of a two-press range, and places the drawing once the second one arrives. */
  private holdFirstAnchor(anchor: BarAnchor): void {
    const first = this.first;
    if (first === null) {
      this.first = anchor;
      this.hover = anchor;
      return;
    }
    this.first = null;
    this.hover = null;
    this.placeKindRange([first, anchor]);
  }

  /** Commits the range the kind derives from the pressed anchors, none when it names no legal window. */
  private placeKindRange(anchors: readonly BarAnchor[]): void {
    const range = this.kind.placeRange(this.host.barSeries, anchors);
    if (range !== null) {
      this.placeDrawing(range);
    }
  }

  /** Commits a placed range as a new drawing: the collection gives it an id, its settings and a profile request. */
  private placeDrawing(range: PlacedFixedRangeProfile): void {
    const drawingId = this.drawings.add(FixedRangeProfileDrawing.placed(this.drawingContext, range));
    this.host.returnToDefaultTool();
    this.host.drawingPlaced(drawingId);
  }

  /** The dashed lines and circles of a half-placed range, while the second click is still pending. */
  private drawPlacementPreview(ctx: CanvasRenderingContext2D, viewport: ChartDrawTarget['viewport']): void {
    if (this.first === null || this.hover === null) {
      return;
    }
    const range = this.kind.placeRange(this.host.barSeries, [this.first, this.hover]);
    if (range === null) {
      return;
    }
    drawHandles(ctx, viewport, handleXsFor(this.host.geometry, range), this.kind.handledBoundaries);
  }

  /** The collection entry of one drawing, or undefined when the tool no longer holds that id. */
  private entryOf(drawingId: string): ChartDrawingEntry<FixedRangeProfileDrawing> | undefined {
    return this.drawings.entries().find((entry) => entry.id === drawingId);
  }
}

/** The constructor a plugin hands the engine: it builds the tool from the host, with the kind already bound. */
export type FixedRangeProfileToolClass = new (host: ChartToolHost) => FixedRangeProfileTool;

/** The tool class of one profile kind, for the plugin that offers it. */
export function fixedRangeProfileToolClass(kind: ProfileRangeKind): FixedRangeProfileToolClass {
  return class FixedRangeProfileKindTool extends FixedRangeProfileTool {
    constructor(host: ChartToolHost) {
      super(host, kind);
    }
  };
}
