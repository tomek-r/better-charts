import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import type { IndicatorLayer } from './indicatorLayer';

/**
 * What the drawing registry asks the pane's plots about the shared order, which only the layer can answer: whether a
 * plot paints over a drawing's height at a pane point, and the highest height the plots paint at, or zero while there
 * is none, which a new drawing lands over. On an indicator's own pane the plots cover only the drawings sent behind
 * them.
 */
export function indicatorDrawingSeams(layer: Pick<IndicatorLayer, 'hasPlotAt' | 'paintsOverAt' | 'indicatorZOrders'>) {
  return {
    coveredAt: (x: number, y: number, zOrder: number, paneId: DrawingPaneId) =>
      paneId === PRICE_PANE ? layer.paintsOverAt(x, y, zOrder) : zOrder < 0 && layer.hasPlotAt(paneId, x, y),
    highestIndicatorZOrder: () => Math.max(0, ...layer.indicatorZOrders().values()),
  };
}
