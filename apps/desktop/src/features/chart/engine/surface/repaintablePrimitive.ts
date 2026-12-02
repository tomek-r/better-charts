import type { IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter } from 'lightweight-charts';

/**
 * A series primitive that keeps the chart's repaint request while it is attached, so its owner can ask for a repaint
 * after state the chart cannot see changed. Detaching drops the request, so a removed primitive never repaints.
 */
export abstract class RepaintablePrimitive implements ISeriesPrimitive {
  requestUpdate?: () => void;

  attached({ requestUpdate }: SeriesAttachedParameter): void {
    this.requestUpdate = requestUpdate;
  }

  detached(): void {
    this.requestUpdate = undefined;
  }

  abstract paneViews(): readonly IPrimitivePaneView[];
}
