import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import { OtherPaneToolPasses } from './otherPaneToolPrimitive';
import { buildChartPlugins, type ChartOverlayState } from './buildChartPlugins';
import {
  createDrawTarget,
  PANE_BELOW_TRADING_OVERLAYS,
  PRICE_AXIS_BELOW_TRADING_OVERLAYS,
  TIME_AXIS_BELOW_TRADING_OVERLAYS,
} from './drawTarget';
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
 * One primitive owns paint ordering in the pane, its price axis and its time axis.
 *
 * The drawings are not painted here: the price pane merges their heights with the indicators' and the bars'
 * and paints every run of them from an empty line series placed in the pane's series order, so an indicator
 * can paint over one drawing and under another. This primitive keeps the two passes the pane needs beyond
 * that, in a single `top` view: the tools' own content of the below-trading layer and the trading overlays,
 * where the tools paint first (e.g. a profile fill and then its selection handles), which places them below
 * every ui-layer row. The overlay list is built once, here, so the overlays keep receiving the live state refs
 * the app mutates.
 *
 * The time axis has a view of its own that the chart paints on every repaint, whatever the
 * pointer is doing, so a tool can keep a label on the axis: no overlay paints there, as the
 * overlays belong to the pane and its price axis.
 *
 * Every pane below the price pane gets a tools' pass of its own on each refresh, so a tool that
 * spans the chart paints there too; no overlay paints on those panes.
 */
export class WorkspacePrimitive extends RepaintablePrimitive {
  private readonly pane: readonly IPrimitivePaneView[];
  private readonly priceAxis: readonly IPrimitivePaneView[];
  private readonly timeAxis: readonly IPrimitivePaneView[];
  private readonly otherPanes: OtherPaneToolPasses;
  private chart: IChartApiBase<Time> | undefined;
  constructor(host: WorkspaceRenderHost, state: ChartOverlayState) {
    super();
    const overlays = buildChartPlugins(state);
    this.otherPanes = new OtherPaneToolPasses(host);
    const withOverlays = (onPriceAxis: boolean): IPrimitivePaneRenderer => ({
      draw(renderTarget) {
        renderTarget.useMediaCoordinateSpace(({ context }) => {
          const viewport = host.viewport();
          context.save();
          if (onPriceAxis) {
            context.translate(-viewport.chartRect.width, 0);
          }
          const layer = onPriceAxis ? PRICE_AXIS_BELOW_TRADING_OVERLAYS : PANE_BELOW_TRADING_OVERLAYS;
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
    // The time axis shares the pane's x coordinates, so its pass keeps the context as it is.
    const timeAxisPass: IPrimitivePaneRenderer = {
      draw(renderTarget) {
        renderTarget.useMediaCoordinateSpace(({ context }) => {
          host.drawTools(createDrawTarget(renderTarget, context, host.viewport(), TIME_AXIS_BELOW_TRADING_OVERLAYS));
        });
      },
    };
    this.pane = [{ zOrder: () => 'top', renderer: () => withOverlays(false) }];
    this.priceAxis = [{ zOrder: () => 'top', renderer: () => withOverlays(true) }];
    this.timeAxis = [{ zOrder: () => 'top', renderer: () => timeAxisPass }];
  }
  override attached(param: SeriesAttachedParameter<Time>): void {
    super.attached(param);
    this.chart = param.chart;
  }
  override detached(): void {
    super.detached();
    this.chart = undefined;
  }
  /** Repaints the price pane's passes and gives every pane below it its tools' pass, new panes included. */
  refresh(): void {
    this.requestUpdate?.();
    this.refreshOtherPanes();
  }
  /** Attaches a tools' pass to any new pane below the price pane and repaints every such pass. */
  refreshOtherPanes(): void {
    if (this.chart !== undefined) {
      this.otherPanes.sync(this.chart.panes());
    }
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this.pane;
  }
  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.priceAxis;
  }
  /** The always-painted time-axis pass: the library runs it on every repaint, pointer over the pane or not. */
  timeAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.timeAxis;
  }
}
