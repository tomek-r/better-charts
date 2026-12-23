import { PRICE_PANE, type DrawingPaneId } from '../../chart/engine/drawings/drawingPaneStore';
import type {
  ChartBitmapSpace,
  ChartDrawTarget,
  ChartPointerDownPurpose,
  ChartPointerUpOutcome,
  ChartTool,
  ChartToolHost,
} from '../../chart/engine/tools/toolContract';
import type { ChartZoomFrame } from '../../chart/engine/viewport/chartZoom';
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import {
  anchorFromPointer,
  fractionalSlotOf,
  screenPointOf,
  timePriceOf,
  type TimePriceAnchor,
} from '../geometry/anchorPoint';

/** Opacity of the frame's interior, in percent: faint enough to read the bars through it. */
const FRAME_FILL_OPACITY_PERCENT = 12;

/** Opacity of the frame's edge, in percent: solid enough to read the frame over the bars. */
const FRAME_EDGE_OPACITY_PERCENT = 90;

/** The interior of the frame: the selection colour, faint enough to read the bars through it. */
const FRAME_FILL_COLOR = withOpacityPercent(palette.selection, FRAME_FILL_OPACITY_PERCENT);

/** The edge of the frame: the same colour, solid. */
const FRAME_EDGE_COLOR = withOpacityPercent(palette.selection, FRAME_EDGE_OPACITY_PERCENT);

/** The edge of the frame, in device pixels: one whole pixel at every pixel ratio. */
const FRAME_EDGE_PIXELS = 1;

/** The span, in pane CSS px, two corners must exceed on an axis for the frame to zoom into an area. */
const MIN_FRAME_SPAN_PX = 3;

/** A point on a pane, in its CSS px. */
interface PanePoint {
  readonly x: number;
  readonly y: number;
}

/** The two corners of the frame as the pane places them at this moment, in the order they were placed. */
interface PlacedCorners {
  readonly from: PanePoint;
  readonly to: PanePoint;
}

/** The box a frame covers on its pane, in pane CSS px. */
interface FrameBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Frames an area of one pane and zooms the chart into it. Two clicks frame one, and so does a press
 * dragged and released; a press that lands on the corner already standing frames nothing and keeps
 * waiting for the second. Both corners are anchors rather than pixels, so a chart that moves between
 * the clicks reads the frame back onto its bars. The frame is painted while it is drawn, translucent
 * with a crisp one-pixel edge, on the pane it started on, and the zoom it asks for returns the chart
 * to the pointer.
 */
export class ZoomInTool implements ChartTool {
  /** The corner the first press placed, waiting for its second; null while no frame is drawn. */
  private anchor: TimePriceAnchor | null = null;
  /** The corner under the pointer now: the anchor itself until the pointer moves off it. */
  private corner: TimePriceAnchor | null = null;
  /** Whether a press is running, the only time a release or a cancel acts on the frame. */
  private pressing = false;
  /** The pane the frame started on, which its box, its zoom and its preview all belong to. */
  private pane: DrawingPaneId = PRICE_PANE;

  constructor(private readonly host: ChartToolHost) {}

  /** A frame is waiting for its second corner or following the pointer to it. */
  hasGesture(): boolean {
    return this.anchor !== null;
  }

  /** Another tool was picked or the pointer was asked for, so the half-drawn frame goes with it. */
  deactivate(): void {
    this.dropFrame();
  }

  cancelGesture(): void {
    this.dropFrame();
  }

  pointerDown(x: number, y: number, purpose: ChartPointerDownPurpose): boolean {
    if (purpose !== 'startNewDrawing') {
      return false;
    }
    const corner = cornerAt(this.host, x, y);
    if (corner === null) {
      return false;
    }
    if (this.anchor === null) {
      // A frame belongs to the pane its first corner was pressed on, which the set keeps the gesture on.
      this.pane = this.host.panes?.gesturePane() ?? PRICE_PANE;
      this.anchor = corner;
    }
    this.corner = corner;
    this.pressing = true;
    this.host.requestRepaint();
    return true;
  }

  pointerMove(x: number, y: number): boolean {
    return this.trackCorner(x, y);
  }

  /** The pointer moving while no press runs still drags the frame's second corner over the pane. */
  pointerHover(x: number, y: number): void {
    this.trackCorner(x, y);
  }

  /**
   * A release or a cancel acts only while a press is running: the lost pointer capture a browser
   * sends after every release arrives as a cancel and leaves the waiting corner alone.
   */
  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    if (!this.pressing) {
      return false;
    }
    this.pressing = false;
    const { anchor, corner } = this;
    if (anchor === null || corner === null) {
      return false;
    }
    if (outcome === 'cancelled') {
      this.dropFrame();
      return true;
    }
    if (!this.framesArea()) {
      // One corner alone frames no area: a still press places it and keeps waiting for the other.
      return true;
    }
    this.zoomInto(anchor, corner);
    return true;
  }

  draw(target: ChartDrawTarget): void {
    const box = this.paintedBox(target);
    if (box === null) {
      return;
    }
    paintFrame(target.bitmap, box);
  }

  /** The box this pass paints: the frame drawn so far, over the plot of the pane it started on. */
  private paintedBox(target: ChartDrawTarget): FrameBox | null {
    const placed = this.placedCorners();
    if (placed === null || !paintsPlotOf(target, this.pane)) {
      return null;
    }
    return boxOf(placed.from, placed.to);
  }

  /** Follows the pointer with the second corner; answers whether a frame is being drawn here. */
  private trackCorner(x: number, y: number): boolean {
    if (this.anchor === null) {
      return false;
    }
    const corner = cornerAt(this.host, x, y);
    if (corner === null) {
      return true;
    }
    this.corner = corner;
    this.host.requestRepaint();
    return true;
  }

  /** The two corners as the pane places them now, or null while the frame or a corner's pixel is missing. */
  private placedCorners(): PlacedCorners | null {
    const { anchor, corner } = this;
    if (anchor === null || corner === null) {
      return null;
    }
    const from = screenPointOf(this.host.geometry, anchor, 'timePrice');
    const to = screenPointOf(this.host.geometry, corner, 'timePrice');
    if (from === null || to === null) {
      return null;
    }
    return { from, to };
  }

  /** Whether the corners lie apart now: within 3 px on both axes frames nothing. */
  private framesArea(): boolean {
    const placed = this.placedCorners();
    if (placed === null) {
      return false;
    }
    return spansArea(placed.from, placed.to);
  }

  /** Hands the frame to the chart, dropping it first so none of it paints under the view the zoom shows. */
  private zoomInto(anchor: TimePriceAnchor, corner: TimePriceAnchor): void {
    const frame = this.frameOf(anchor, corner);
    this.dropFrame();
    this.host.zoomToFrame?.(frame);
  }

  /** The zoom a frame asks for: its pane, and the slots and prices its two corners read. */
  private frameOf(anchor: TimePriceAnchor, corner: TimePriceAnchor): ChartZoomFrame {
    return {
      paneId: this.pane,
      fromSlot: fractionalSlotOf(this.host.barSeries, anchor.timeMs),
      toSlot: fractionalSlotOf(this.host.barSeries, corner.timeMs),
      fromPrice: anchor.price,
      toPrice: corner.price,
    };
  }

  private dropFrame(): void {
    this.pressing = false;
    if (this.anchor === null) {
      return;
    }
    this.anchor = null;
    this.corner = null;
    this.host.requestRepaint();
  }
}

/**
 * The corner a pointer names: the time under x and the price under y as one anchor, or null while no
 * bar or no price lies under it. A frame needs both, so a corner keeps neither half alone.
 */
function cornerAt(host: ChartToolHost, x: number, y: number): TimePriceAnchor | null {
  const anchor = anchorFromPointer(host, x, y, 'timePrice');
  if (anchor === null) {
    return null;
  }
  return timePriceOf(anchor) ?? null;
}

/** Whether a layer pass paints the plot of that pane, over everything the pane holds. */
function paintsPlotOf(target: ChartDrawTarget, pane: DrawingPaneId): boolean {
  const { surface, depth } = target.layer;
  if (depth !== 'aboveTradingOverlays' || (surface !== 'pane' && surface !== 'otherPane')) {
    return false;
  }
  return (target.paneId ?? PRICE_PANE) === pane;
}

/** Whether two pane points lie far enough apart on either axis to frame an area. */
function spansArea(from: PanePoint, to: PanePoint): boolean {
  return Math.abs(from.x - to.x) > MIN_FRAME_SPAN_PX || Math.abs(from.y - to.y) > MIN_FRAME_SPAN_PX;
}

/** The box the two corners span on the pane, in pane CSS px. */
function boxOf(anchor: PanePoint, corner: PanePoint): FrameBox {
  return {
    left: Math.min(anchor.x, corner.x),
    right: Math.max(anchor.x, corner.x),
    top: Math.min(anchor.y, corner.y),
    bottom: Math.max(anchor.y, corner.y),
  };
}

/**
 * Paints the frame in device pixels on the pixel grid: filled rectangles, not strokes, because a stroke
 * centred on a pixel boundary covers half of each neighbouring pixel and blurs a one-pixel edge into two.
 */
function paintFrame(bitmap: ChartBitmapSpace, box: FrameBox): void {
  const left = Math.round(box.left * bitmap.horizontalPixelRatio);
  const right = Math.round(box.right * bitmap.horizontalPixelRatio);
  const top = Math.round(box.top * bitmap.verticalPixelRatio);
  const bottom = Math.round(box.bottom * bitmap.verticalPixelRatio);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) {
    return;
  }
  bitmap.withContext((context) => {
    context.fillStyle = FRAME_FILL_COLOR;
    context.fillRect(left, top, width, height);
    context.fillStyle = FRAME_EDGE_COLOR;
    context.fillRect(left, top, width, FRAME_EDGE_PIXELS);
    context.fillRect(left, bottom - FRAME_EDGE_PIXELS, width, FRAME_EDGE_PIXELS);
    context.fillRect(left, top, FRAME_EDGE_PIXELS, height);
    context.fillRect(right - FRAME_EDGE_PIXELS, top, FRAME_EDGE_PIXELS, height);
  });
}
