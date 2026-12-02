import type { IPrimitivePaneRenderer, IPrimitivePaneView } from 'lightweight-charts';
import { buildChartPlugins, type ChartOverlayState } from './buildChartPlugins';
import { createDrawTarget, PANE_BELOW_TRADING_OVERLAYS, PRICE_AXIS_BELOW_TRADING_OVERLAYS } from './drawTarget';
import type { ChartDrawTarget } from '../tools/toolContract';
import type { RenderViewport } from './overlayRenderer';
import { RepaintablePrimitive } from './repaintablePrimitive';

/**
 * The render-facing surface the workspace primitive needs from the chart host:
 * the current viewport and the drawing tools' paint pass. Declared here so the
 * primitive never imports the controller that drives it.
 */
export interface WorkspaceRenderHost {
  viewport(): RenderViewport;
  /** Each tool's own content for the below-trading layer, painted before every overlay in the list. */
  drawTools(target: ChartDrawTarget): void;
}

/**
 * One primitive owns paint ordering in both the pane and its price axis.
 *
 * The drawings are not painted here: the price pane merges their heights with the indicators' and the bars'
 * and paints every run of them from an empty line series placed in the pane's series order, so an indicator
 * can paint over one drawing and under another. This primitive keeps the two passes the pane needs beyond
 * that, in a single `top` view: the tools' own content of the below-trading layer and the trading overlays,
 * where the tools paint first (e.g. a profile fill and then its selection handles), which places them below
 * every ui-layer row. The overlay list is built once, here, so the overlays keep receiving the live state refs
 * the app mutates.
 */
export class WorkspacePrimitive extends RepaintablePrimitive {
  private readonly pane: readonly IPrimitivePaneView[];
  private readonly axis: readonly IPrimitivePaneView[];
  constructor(host: WorkspaceRenderHost, state: ChartOverlayState) {
    super();
    const overlays = buildChartPlugins(state);
    const withOverlays = (axis: boolean): IPrimitivePaneRenderer => ({
      draw(renderTarget) {
        renderTarget.useMediaCoordinateSpace(({ context }) => {
          const viewport = host.viewport();
          context.save();
          if (axis) {
            context.translate(-viewport.chartRect.width, 0);
          }
          const layer = axis ? PRICE_AXIS_BELOW_TRADING_OVERLAYS : PANE_BELOW_TRADING_OVERLAYS;
          host.drawTools(createDrawTarget(renderTarget, context, viewport, layer));
          for (const overlay of overlays) {
            context.save();
            overlay.render(context, { viewport });
            context.restore();
          }
          context.restore();
        });
      },
    });
    this.pane = [{ zOrder: () => 'top', renderer: () => withOverlays(false) }];
    this.axis = [{ zOrder: () => 'top', renderer: () => withOverlays(true) }];
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this.pane;
  }
  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.axis;
  }
}
