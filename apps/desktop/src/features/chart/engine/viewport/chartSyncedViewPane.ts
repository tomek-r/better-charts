import type { BarSeriesController } from '../bars/barSeriesController';
import type { ChartHistory } from '../surface/chartHistory';
import type { ChartZoomViewport } from './chartZoomViewport';
import type { SyncedViewPane } from './syncedView';
import type { ViewportController } from './viewportController';

/** Distance from a slot's middle to the edge that bounds it, in slots: a whole slot runs half either side. */
const SLOT_EDGE_INSET = 0.5;

/** What one window's synced view pane is built from: its view of the time scale and the bars it shows. */
export interface SyncedViewPaneParts {
  readonly view: ViewportController;
  readonly data: BarSeriesController;
  /** The zoom's framing of the pane, so a range shown here spans its slots as a zoom step frames them. */
  readonly frames: Pick<ChartZoomViewport, 'showSlots'>;
  /** True while a chart type draws bars of its own, whose slots are no equal time steps. */
  readonly drawsOwnBars: () => boolean;
  /** This window's history, read on call: the view is built before the history it pages through. */
  readonly history: () => ChartHistory;
}

/** The chart view of one window as a synced view reads and drives it: its slots, its zoom and its history. */
export function createSyncedViewPane(parts: SyncedViewPaneParts): SyncedViewPane {
  const { view, data, frames, drawsOwnBars, history } = parts;
  return {
    bars: data,
    visibleRange: () => view.visibleRange(),
    mostSlots: () => view.mostVisibleBars(),
    showSlots: (first, last) => {
      // The frame takes slot edges, so the whole slots it shows run half a slot past each end.
      frames.showSlots(first - SLOT_EDGE_INSET, last + SLOT_EDGE_INSET);
      view.fitShownPrices();
    },
    centreSlot: (slot) => view.centreOn(slot),
    hasEvenTimeAxis: () => !data.isTickBars && !drawsOwnBars(),
    requestOlder: () => history().prefetchOlder(),
    olderBarsEnded: () => history().olderBarsEnded(),
  };
}
