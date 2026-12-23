import { PRICE_PANE, type DrawingPaneId } from '../../chart/engine/drawings/drawingPaneStore';
import type { ChartDrawingAnchor } from '../../chart/engine/drawings/toolDrawings';
import type { ChartPointerDownPurpose, ChartToolHost } from '../../chart/engine/tools/toolContract';
import { screenPointOf, timePriceOf, type GeometricAnchor, type TimePriceAnchor } from './anchorPoint';

/** The span, in pane CSS px, two corners must exceed on an axis for the frame to cover an area. */
const MIN_FRAME_SPAN_PX = 3;

/** A point on a pane, in its CSS px. */
export interface PanePoint {
  readonly x: number;
  readonly y: number;
}

/** The two corners of the frame as the pane places them at this moment, in the order they were placed. */
export interface PlacedCorners {
  readonly from: PanePoint;
  readonly to: PanePoint;
}

/** Both corners as the anchors they were placed on, in the order they were placed. */
export interface CornerAnchors {
  readonly from: TimePriceAnchor;
  readonly to: TimePriceAnchor;
}

/**
 * How a corner is read: the anchor a pointer names in the kind a corner holds, a time and a price. Zoom
 * reads its corners through the plain pointer anchor and Measure through the drawing magnet's.
 */
export type CornerAnchorReader = (
  host: ChartToolHost,
  x: number,
  y: number,
  kind: ChartDrawingAnchor,
) => GeometricAnchor | null;

/** What a finished press leaves behind: an area to frame, a corner still waiting, or no press at all. */
export type ReleaseAnswer = 'framed' | 'waiting' | 'ignored';

/**
 * The two corners of a framed area on one pane, each held as a time and price anchor rather than a
 * pixel, so a chart that moves between the presses reads the frame back onto its bars. A press places
 * a corner, a follow drags the second corner, and a release answers whether the corners span an area.
 * It paints nothing and knows no zoom; the tool holding it decides what a frame means.
 */
export class TwoCornerGesture {
  /** The corner the first press placed, waiting for its second; null while no frame is drawn. */
  private anchor: TimePriceAnchor | null = null;
  /** The corner under the pointer now: the anchor itself until the pointer moves off it. */
  private corner: TimePriceAnchor | null = null;
  /** Whether a press is running, the only time a release or a cancel acts on the frame. */
  private pressing = false;
  /** The pane the frame started on, which both corners and every pixel they read belong to. */
  private pane: DrawingPaneId = PRICE_PANE;

  /**
   * The gesture reads every corner through `readAnchor`: the plain pointer anchor for a frame whose prices
   * the pointer keeps, the magnet's for one whose prices snap to the bars.
   */
  constructor(
    private readonly host: ChartToolHost,
    private readonly readAnchor: CornerAnchorReader,
  ) {}

  /** The pane the frame started on. */
  get paneId(): DrawingPaneId {
    return this.pane;
  }

  /** A frame is waiting for its second corner or following the pointer to it. */
  hasFrame(): boolean {
    return this.anchor !== null;
  }

  /** Both corners as the anchors they were placed on, or null until both exist. */
  anchors(): CornerAnchors | null {
    const { anchor, corner } = this;
    if (anchor === null || corner === null) {
      return null;
    }
    return { from: anchor, to: corner };
  }

  /** Takes the press of a first corner or the press that closes the frame; answers whether it was taken. */
  press(x: number, y: number, purpose: ChartPointerDownPurpose): boolean {
    if (purpose !== 'startNewDrawing') {
      return false;
    }
    const corner = this.cornerAt(x, y);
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

  /** Follows the pointer with the second corner; answers whether a frame is being drawn here. */
  follow(x: number, y: number): boolean {
    if (this.anchor === null) {
      return false;
    }
    const corner = this.cornerAt(x, y);
    if (corner === null) {
      return true;
    }
    this.corner = corner;
    this.host.requestRepaint();
    return true;
  }

  /**
   * A completed release acts only while a press is running: one corner alone, or a second press still on
   * the first corner, frames no area and keeps waiting. A framed gesture keeps its corners for the caller
   * to read before dropping them.
   */
  release(): ReleaseAnswer {
    if (!this.pressing) {
      return 'ignored';
    }
    this.pressing = false;
    if (this.anchors() === null) {
      return 'ignored';
    }
    return this.framesArea() ? 'framed' : 'waiting';
  }

  /**
   * The pointer capture lost mid-press; answers whether a press was running. The cancel a browser sends
   * after every finished release arrives while no press runs and leaves the waiting corner alone.
   */
  cancel(): boolean {
    if (!this.pressing) {
      return false;
    }
    this.drop();
    return true;
  }

  /** Discards the frame so none of it paints under the view a zoom or another tool shows. */
  drop(): void {
    this.pressing = false;
    if (this.anchor === null) {
      return;
    }
    this.anchor = null;
    this.corner = null;
    this.host.requestRepaint();
  }

  /** The two corners as the pane places them now, or null while the frame or a corner's pixel is missing. */
  placedCorners(): PlacedCorners | null {
    const corners = this.anchors();
    if (corners === null) {
      return null;
    }
    const from = screenPointOf(this.host.geometry, corners.from, 'timePrice');
    const to = screenPointOf(this.host.geometry, corners.to, 'timePrice');
    if (from === null || to === null) {
      return null;
    }
    return { from, to };
  }

  /** Whether the corners lie apart now: within the minimum span on both axes they frame no area. */
  framesArea(): boolean {
    const placed = this.placedCorners();
    if (placed === null) {
      return false;
    }
    return spansArea(placed.from, placed.to);
  }

  /**
   * The corner a pointer at (x, y) names: the time under x and the price under y as one anchor, or null
   * while no bar or no price lies under it. A frame needs both, so a corner keeps neither half alone.
   */
  private cornerAt(x: number, y: number): TimePriceAnchor | null {
    const anchor = this.readAnchor(this.host, x, y, 'timePrice');
    if (anchor === null) {
      return null;
    }
    return timePriceOf(anchor) ?? null;
  }
}

/** Whether two pane points lie far enough apart on either axis to frame an area. */
function spansArea(from: PanePoint, to: PanePoint): boolean {
  return Math.abs(from.x - to.x) > MIN_FRAME_SPAN_PX || Math.abs(from.y - to.y) > MIN_FRAME_SPAN_PX;
}
