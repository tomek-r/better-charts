import type { ChartController } from '../../src/features/chart/engine/surface/chartController';

/**
 * A chart controller whose one recorded work is the overlay repaint a command asks for: it counts those
 * repaints into `repaints`, so a case can assert how often the chart was asked to redraw.
 */
export function stubChartController(repaints: { count: number }): ChartController {
  return {
    refreshOverlays: () => {
      repaints.count += 1;
    },
  } as unknown as ChartController;
}
