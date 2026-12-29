import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { CumulativeVolumeIndicator, type VolumeFlowPlot } from '../volumeFlow';

export const PLOT_STYLE = 'obv';
export const PLOT_TITLE = 'OBV';
export const DEFAULT_COLOR = '#2962FF';

/**
 * On Balance Volume: every bar adds its whole volume while it closes above the close before it, takes the
 * same volume off while it closes below that close, and adds nothing while the two are level.
 */
export class ObvIndicator extends CumulativeVolumeIndicator {
  protected barDelta(bar: RenderBar, prevClose: number | null): number {
    if (prevClose === null || bar.close === prevClose) {
      return 0;
    }
    if (bar.close > prevClose) {
      return bar.volume;
    }
    return -bar.volume;
  }

  protected plotSpec(): VolumeFlowPlot {
    return { id: PLOT_STYLE, title: PLOT_TITLE, color: DEFAULT_COLOR };
  }
}
