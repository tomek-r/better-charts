import type { ChartPointerPosition } from '../chart/engine/legend/pointerPosition';
import type { OpenChart } from './openChart';
import { handToOtherCharts } from './otherCharts';

/** Hands `origin`'s pointer position, or its absence, to every other chart's pointer. */
function showOnOthers(charts: readonly OpenChart[], origin: OpenChart, position: ChartPointerPosition | null): void {
  handToOtherCharts(charts, origin.key, (chart) => chart.workspace.chart.current?.pointer.showSynced(position));
}

/**
 * Links `charts` so the user's pointer on one shows its crosshair on every other chart, and returns the
 * function that unlinks them: it clears every listener and shows no crosshair anywhere, so none stays
 * behind when a chart leaves the window or the group's Crosshair switch goes off.
 *
 * Only the user's own pointer calls a chart's onMoved listener, because `showSynced` never reports a
 * position, so a crosshair handed to the other charts never echoes back.
 */
export function linkCrosshairs(charts: readonly OpenChart[]): () => void {
  for (const chart of charts) {
    chart.workspace.pointerMovedRef.current = (position) => showOnOthers(charts, chart, position);
  }
  return () => {
    for (const chart of charts) {
      chart.workspace.pointerMovedRef.current = undefined;
      chart.workspace.chart.current?.pointer.showSynced(null);
    }
  };
}
