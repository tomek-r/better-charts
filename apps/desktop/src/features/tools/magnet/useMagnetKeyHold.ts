import { useEffect } from 'react';
import type { DrawingMagnet, MagnetKeyHold } from '../../chart/engine/tools/drawingMagnet';
import { attachMagnetKeyHold } from './magnetKeyHold';

/** Where the hook finds the magnet: the chart mounted for a workspace, while it is mounted. */
export interface MagnetChartRef {
  readonly current: { readonly magnet: DrawingMagnet } | null | undefined;
}

/**
 * Keeps the chart's magnet on the modifier keys held over a gesture, and back on the saved settings when
 * they are released. The listeners sit on the window in the capture phase and are removed, with the held
 * keys released, when the workspace unmounts.
 */
export function useMagnetKeyHold(chartRef: MagnetChartRef): void {
  useEffect(() => {
    const applyHold = (hold: MagnetKeyHold): void => {
      chartRef.current?.magnet.setKeyHold(hold);
    };
    const detach = attachMagnetKeyHold(window, applyHold);
    return () => {
      detach();
      applyHold('none');
    };
  }, [chartRef]);
}
