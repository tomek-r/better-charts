import type { RenderBar } from '../../chart/engine/bars/renderBar';
import { CumulativeVolumeIndicator, moneyFlowVolume, type VolumeFlowPlot } from '../volumeFlow';

export const PLOT_STYLE = 'ad';
export const PLOT_TITLE = 'Accum/Dist';
export const DEFAULT_COLOR = '#43A047';

/** The Accumulation/Distribution line: every bar adds the volume its close weighs on the side it closed on. */
export class AdIndicator extends CumulativeVolumeIndicator {
  protected barDelta(bar: RenderBar): number {
    return moneyFlowVolume(bar);
  }

  protected plotSpec(): VolumeFlowPlot {
    return { id: PLOT_STYLE, title: PLOT_TITLE, color: DEFAULT_COLOR };
  }
}
