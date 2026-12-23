import type { TimeModel } from '../bars/timeModel';
import type { ZoomedView, ZoomViewport } from './chartZoom';
import type { ViewportController } from './viewportController';

/** Distance from a slot edge to the centre of the bar it bounds, where that bar's logical index sits. */
const SLOT_EDGE_INSET = 0.5;

/**
 * A zoom step's hold on the pane's time scale: the view it remembers, the slots a frame spans and the view
 * a step puts back, written through the viewport that owns the time scale and read against the bars the
 * chart holds.
 *
 * The viewport answers the view a queued write will produce, so a step taken in the same task as a write
 * remembers and restores the view that write lands on, not the one before it.
 */
export class ChartZoomViewport implements ZoomViewport {
  constructor(
    private readonly viewport: ViewportController,
    private readonly data: TimeModel,
  ) {}

  /**
   * The pane's zoom and the bar the view is counted from: what a zoom step remembers to put the same bars
   * back at the same zoom. Null while there is nothing to describe the pane with.
   */
  zoomedView(): ZoomedView | null {
    const newest = this.viewport.newestBarIndex();
    const range = this.viewport.visibleRange();
    if (newest === null || range === null) {
      return null;
    }
    return {
      barSpacing: this.viewport.barSpacing(),
      newestBarTime: this.data.bars[newest].time,
      slotsPastNewest: range.to - newest,
      following: this.viewport.isFollowing(),
    };
  }

  /**
   * Shows the slots between two edges at the zoom that fits them across the pane. An edge bounds its slot,
   * so the visible range runs from the middle of the first slot to the middle of the last.
   */
  showSlots(left: number, right: number): void {
    const barSpacing = this.viewport.paneSize().width / (right - left);
    // A pane with no width yet, or edges spanning nothing, holds no zoom: writing one would leave no bars.
    if (!Number.isFinite(barSpacing) || barSpacing <= 0) {
      return;
    }
    this.viewport.traced('showSlots', () => {
      this.viewport.ensureFuture(barSpacing);
      this.viewport.restoreViewport(right - SLOT_EDGE_INSET, barSpacing);
    });
  }

  /**
   * Puts a remembered view back: counted from the newest bar while it followed the bars, and otherwise from
   * the bar it was taken over, or from the newest bar while that bar is gone.
   */
  showZoomedView(view: ZoomedView): void {
    const newest = this.viewport.newestBarIndex();
    if (newest === null) {
      return;
    }
    const anchor = view.following ? newest : (this.barIndexAtTime(view.newestBarTime) ?? newest);
    this.viewport.traced('showZoomedView', () => {
      this.viewport.ensureFuture(view.barSpacing);
      this.viewport.restoreViewport(anchor + view.slotsPastNewest, view.barSpacing);
    });
  }

  /** The index of the bar at `time`, by binary search over the oldest-first bars; null once that bar is gone. */
  private barIndexAtTime(time: number): number | null {
    const bars = this.data.bars;
    let low = 0;
    let high = bars.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const middleTime = bars[middle].time;
      if (middleTime === time) {
        return middle;
      }
      if (middleTime < time) {
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return null;
  }
}
