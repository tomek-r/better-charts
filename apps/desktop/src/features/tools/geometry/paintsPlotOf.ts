import { PRICE_PANE, type DrawingPaneId } from '../../chart/engine/drawings/drawingPaneStore';
import type { ChartDrawTarget } from '../../chart/engine/tools/toolContract';

/**
 * Whether a layer pass paints the plot of that pane, over everything the pane holds. Every tool that paints
 * a frame on the pane its gesture started on asks this first, so none of them paints on an axis or on
 * another pane's plot.
 */
export function paintsPlotOf(target: ChartDrawTarget, pane: DrawingPaneId): boolean {
  const { surface, depth } = target.layer;
  if (depth !== 'aboveTradingOverlays' || (surface !== 'pane' && surface !== 'otherPane')) {
    return false;
  }
  return (target.paneId ?? PRICE_PANE) === pane;
}
