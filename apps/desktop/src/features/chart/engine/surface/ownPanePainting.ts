import type { IPaneApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Time } from 'lightweight-charts';
import type { IndicatorOwnPanes } from '../indicators/indicatorOwnPanes';
import type { ChartDrawTarget, ChartDrawingPaintTarget } from '../tools/toolContract';
import type { ChartToolSet } from '../tools/toolSet';
import { createDrawTarget, PRICE_AXIS_BELOW_TRADING_OVERLAYS } from './drawTarget';
import type { RenderViewport } from './overlayRenderer';

/** Zero is the height of the plots: the drawings under it paint behind them and the rest over them. */
const PLOT_HEIGHT_Z_ORDER = 0;

/** Paints the drawings an indicator's own pane holds, around the plots that pane draws. */
export class OwnPanePainter {
  constructor(
    private readonly panes: Pick<IndicatorOwnPanes, 'paneIdOf'>,
    private readonly tools: Pick<ChartToolSet, 'drawingZOrdersOn' | 'paintDrawingRefs' | 'drawOnOwnPane'>,
  ) {}

  /** The id of the indicator pane this pane is, or null when it is the price pane or no indicator's own. */
  paneIdOf(pane: IPaneApi<Time>): string | null {
    return this.panes.paneIdOf(pane);
  }

  /** The drawings the pane stacks behind its plots, bottom first. */
  paintBehindPlots(target: ChartDrawingPaintTarget, paneId: string): void {
    const behind = this.tools.drawingZOrdersOn(paneId).filter(({ zOrder }) => zOrder < PLOT_HEIGHT_Z_ORDER);
    this.tools.paintDrawingRefs(
      target,
      behind.map(({ ref }) => ref),
    );
  }

  /** The drawings the pane stacks over its plots, then the preview of the gesture in progress. */
  paintOverPlots(target: ChartDrawTarget, paneId: string): void {
    const over = this.tools.drawingZOrdersOn(paneId).filter(({ zOrder }) => zOrder >= PLOT_HEIGHT_Z_ORDER);
    this.tools.paintDrawingRefs(
      target,
      over.map(({ ref }) => ref),
    );
    this.tools.drawOnOwnPane(target, paneId);
  }
}

/**
 * The tools' pass on one own pane's price axis. The axis canvas starts at x zero, while the tools
 * write their labels at the pane's x, so the pass shifts the context left by the chart's width.
 */
export class OwnPaneAxisPrimitive implements ISeriesPrimitive<Time> {
  private readonly views: readonly IPrimitivePaneView[];

  constructor(
    private readonly paneId: string,
    private readonly tools: Pick<ChartToolSet, 'drawOwnPaneAxis'>,
    private readonly viewport: () => RenderViewport,
  ) {
    const axisPass: IPrimitivePaneRenderer = {
      draw: (renderTarget) => {
        const viewport = this.viewport();
        renderTarget.useMediaCoordinateSpace(({ context }) => {
          context.save();
          context.translate(-viewport.chartRect.width, 0);
          this.tools.drawOwnPaneAxis(
            createDrawTarget(renderTarget, context, viewport, PRICE_AXIS_BELOW_TRADING_OVERLAYS),
            this.paneId,
          );
          context.restore();
        });
      },
    };
    this.views = [{ zOrder: () => 'top', renderer: () => axisPass }];
  }

  /** The library caches views by array identity, so the same array comes back every time. */
  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }
}
