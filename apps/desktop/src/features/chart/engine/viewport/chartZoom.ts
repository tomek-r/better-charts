import type { IRange, ISeriesApi, SeriesType } from 'lightweight-charts';
import type { DrawingPaneId } from '../drawings/drawingPaneStore';
import { setPriceScaleRange } from '../priceScale/priceScaleRange';
import { Listeners } from '../surface/listeners';

/** The narrowest span of slots a zoom covers; a narrower frame is widened around its middle. */
export const MIN_FRAME_SLOTS = 2;

/** A zoom request: the pane whose prices it holds, the slot edges it spans and the two prices it frames. */
export interface ChartZoomFrame {
  paneId: DrawingPaneId;
  fromSlot: number;
  toSlot: number;
  fromPrice: number;
  toPrice: number;
}

/**
 * A pane's time view as a zoom step remembers it: the zoom, the bar the view is counted from and how far
 * past that bar the view reached. `following` marks a view counted from the newest bar the chart holds, so
 * a step restored later anchors on the bars that arrived since.
 */
export interface ZoomedView {
  barSpacing: number;
  newestBarTime: number;
  slotsPastNewest: number;
  following: boolean;
}

/** What a zoom step asks of the pane's time scale: read the view, show slot edges, put a view back. */
export interface ZoomViewport {
  zoomedView(): ZoomedView | null;
  showSlots(left: number, right: number): void;
  showZoomedView(view: ZoomedView): void;
}

/** The price scale a step puts back: the auto scale setting, and the range a scale held by hand showed. */
interface StoredPriceScale {
  readonly autoScale: boolean;
  readonly priceRange: IRange<number> | null;
}

/** One zoom the user took: the view and price scale to put back, and the pane whose scale they belong to. */
interface ZoomStep extends StoredPriceScale {
  readonly view: ZoomedView;
  readonly paneId: DrawingPaneId;
}

/**
 * Remembers the zoom steps the user took and puts them back one at a time, newest first. A step holds the
 * time view and the price scale the pane showed before the zoom: the slots alone bring the same bars back
 * with the prices the zoomed view left behind, and a price scale held by hand has to come back held.
 *
 * `seriesOnPane` answers the series of a pane, undefined while that pane is gone; `scalesChanged` reports a
 * price scale that was written, so whatever draws from it repaints.
 */
export class ChartZoom {
  private steps: ZoomStep[] = [];
  private readonly listeners = new Listeners<[]>();

  constructor(
    private readonly viewport: ZoomViewport,
    private readonly seriesOnPane: (paneId: DrawingPaneId) => ISeriesApi<SeriesType> | undefined,
    private readonly scalesChanged: () => void,
  ) {}

  /**
   * Remembers the view, shows the frame's slots and then holds the frame's prices on the frame's own pane.
   * A frame with no price height, or a pane without a series, keeps the price scale it has.
   */
  zoomTo(frame: ChartZoomFrame): void {
    const view = this.viewport.zoomedView();
    if (view === null) {
      return;
    }
    const prices = framePrices(frame);
    const series = prices === null ? undefined : this.seriesOnPane(frame.paneId);
    const { left, right } = frameSlots(frame);
    this.remember({ view, paneId: frame.paneId, ...scaleToRestore(series) });
    this.viewport.showSlots(left, right);
    this.holdPrices(series, prices);
  }

  /** Puts the last step back: its time view, and its prices while the pane it belonged to is still there. */
  zoomOut(): void {
    const step = this.steps.pop();
    if (step === undefined) {
      return;
    }
    this.viewport.showZoomedView(step.view);
    this.restorePrices(step);
    this.announceZoomOutChange(true);
  }

  canZoomOut(): boolean {
    return this.steps.length > 0;
  }

  /** Forgets every step, leaving the pane where it stands. */
  clear(): void {
    const couldZoomOutBefore = this.canZoomOut();
    this.steps = [];
    this.announceZoomOutChange(couldZoomOutBefore);
  }

  /** Hears the moments canZoomOut() flips, which is the only change a zoom step makes that others watch. */
  subscribe(listener: () => void): () => void {
    return this.listeners.add(listener);
  }

  /** Stores one step, telling the listeners when it makes the stack non-empty. */
  private remember(step: ZoomStep): void {
    const couldZoomOutBefore = this.canZoomOut();
    this.steps.push(step);
    this.announceZoomOutChange(couldZoomOutBefore);
  }

  /** Calls the listeners only when the stack crosses empty, so a zoom piled on a full stack stays silent. */
  private announceZoomOutChange(couldZoomOutBefore: boolean): void {
    if (this.canZoomOut() === couldZoomOutBefore) {
      return;
    }
    this.listeners.emit();
  }

  /** Holds the frame's prices on the pane's scale; a missing series or price height keeps the scale. */
  private holdPrices(series: ISeriesApi<SeriesType> | undefined, prices: IRange<number> | null): void {
    if (series === undefined || prices === null) {
      return;
    }
    setPriceScaleRange(series, prices);
    this.scalesChanged();
  }

  /** Puts the step's price scale back on its pane; a pane that is gone gets only its time back. */
  private restorePrices(step: ZoomStep): void {
    const series = this.seriesOnPane(step.paneId);
    if (series === undefined) {
      return;
    }
    if (step.autoScale) {
      series.priceScale().applyOptions({ autoScale: true });
      this.scalesChanged();
    } else if (step.priceRange !== null) {
      setPriceScaleRange(series, step.priceRange);
      this.scalesChanged();
    }
  }
}

/** The frame's two slots, left first, widened around their middle while they span less than the minimum. */
function frameSlots(frame: ChartZoomFrame): { left: number; right: number } {
  const left = Math.min(frame.fromSlot, frame.toSlot);
  const right = Math.max(frame.fromSlot, frame.toSlot);
  if (right - left >= MIN_FRAME_SLOTS) {
    return { left, right };
  }
  const middle = (left + right) / 2;
  const halfSpan = MIN_FRAME_SLOTS / 2;
  return { left: middle - halfSpan, right: middle + halfSpan };
}

/** The frame's two prices, low first; null while a price is not finite or they span no height. */
function framePrices(frame: ChartZoomFrame): IRange<number> | null {
  const from = Math.min(frame.fromPrice, frame.toPrice);
  const to = Math.max(frame.fromPrice, frame.toPrice);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    return null;
  }
  return { from, to };
}

/** The price scale as the zoom found it, or nothing to put back while the pane has no series to read. */
function scaleToRestore(series: ISeriesApi<SeriesType> | undefined): StoredPriceScale {
  if (series === undefined) {
    return { autoScale: false, priceRange: null };
  }
  const scale = series.priceScale();
  if (scale.options().autoScale) {
    return { autoScale: true, priceRange: null };
  }
  return { autoScale: false, priceRange: scale.getVisibleRange() };
}
