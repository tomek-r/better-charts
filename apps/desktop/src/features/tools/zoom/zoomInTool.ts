import type {
  ChartBitmapSpace,
  ChartDrawTarget,
  ChartPointerUpOutcome,
  ChartToolHost,
} from '../../chart/engine/tools/toolContract';
import type { ChartZoomFrame } from '../../chart/engine/viewport/chartZoom';
import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { palette } from '../../../shared/theme/palette';
import { anchorFromPointer, fractionalSlotOf } from '../geometry/anchorPoint';
import { paintsPlotOf } from '../geometry/paintsPlotOf';
import type { CornerAnchors, PlacedCorners } from '../geometry/twoCornerGesture';
import { TwoCornerTool } from '../geometry/twoCornerTool';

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
export class ZoomInTool extends TwoCornerTool {
  constructor(host: ChartToolHost) {
    super(host, anchorFromPointer);
  }

  /**
   * A release or a cancel acts only while a press is running: the lost pointer capture a browser
   * sends after every release arrives as a cancel and leaves the waiting corner alone.
   */
  pointerUp(outcome: ChartPointerUpOutcome): boolean {
    if (outcome === 'cancelled') {
      return this.gesture.cancel();
    }
    const answer = this.gesture.release();
    if (answer === 'ignored') {
      return false;
    }
    if (answer === 'framed') {
      this.zoomIntoFrame();
    }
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
    if (!paintsPlotOf(target, this.gesture.paneId)) {
      return null;
    }
    const placed = this.gesture.placedCorners();
    if (placed === null) {
      return null;
    }
    return boxOf(placed);
  }

  /** Hands the frame to the chart, dropping it first so none of it paints under the view the zoom shows. */
  private zoomIntoFrame(): void {
    const corners = this.gesture.anchors();
    if (corners === null) {
      return;
    }
    const frame = this.frameOf(corners);
    this.gesture.drop();
    this.host.zoomToFrame?.(frame);
  }

  /** The zoom a frame asks for: its pane, and the slots and prices its two corners read. */
  private frameOf(corners: CornerAnchors): ChartZoomFrame {
    return {
      paneId: this.gesture.paneId,
      fromSlot: fractionalSlotOf(this.host.barSeries, corners.from.timeMs),
      toSlot: fractionalSlotOf(this.host.barSeries, corners.to.timeMs),
      fromPrice: corners.from.price,
      toPrice: corners.to.price,
    };
  }
}

/** The box the two corners span on the pane, in pane CSS px. */
function boxOf(corners: PlacedCorners): FrameBox {
  return {
    left: Math.min(corners.from.x, corners.to.x),
    right: Math.max(corners.from.x, corners.to.x),
    top: Math.min(corners.from.y, corners.to.y),
    bottom: Math.max(corners.from.y, corners.to.y),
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
