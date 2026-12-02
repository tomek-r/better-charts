import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import { OtherPaneToolPasses } from './otherPaneToolPrimitive';
import { buildChartPlugins, type ChartOverlayState } from './buildChartPlugins';
import {
  createDrawingPaintTarget,
  createDrawTarget,
  PANE_BELOW_TRADING_OVERLAYS,
  PRICE_AXIS_BELOW_TRADING_OVERLAYS,
  TIME_AXIS_BELOW_TRADING_OVERLAYS,
} from './drawTarget';
import type { ChartDrawingPaintTarget, ChartDrawTarget } from '../tools/toolContract';
import type { RenderViewport } from './overlayRenderer';

/**
 * The render-facing surface the workspace primitive needs from the chart host:
 * the current viewport and the drawing tools' paint passes. Declared here so the
 * primitive never imports the controller that drives it.
 */
export interface WorkspaceRenderHost {
  viewport(): RenderViewport;
  /** Each tool's content for the below-trading layer, painted before every overlay in the list. */
  drawTools(target: ChartDrawTarget): void;
  /**
   * The drawings the chart's stacking order puts under the price bars, with no overlay of this list.
   * Painted in the background pass: above the grid, under the series' foreground.
   */
  drawDrawingsBelowBars(target: ChartDrawingPaintTarget): void;
}

/**
 * One primitive owns paint ordering in the pane, its price axis and its time axis.
 *
 * The pane has two views, so a drawing paints on the side of the candle series the
 * chart's stacking order puts it on: the `normal` view carries the drawings stacked
 * below the bars, the `top` view the ones above them. The below-bars view paints in
 * `drawBackground`, which the pane runs after the grid and before every foreground
 * (candles, volume); the `bottom` z-order would put the drawings under the grid. The overlay list is built once,
 * here, so the overlays keep receiving the live state refs the app mutates. In the
 * `top` view the drawings paint first (e.g. a profile fill and then its selection
 * handles), which places them below every ui-layer row.
 *
 * The time axis has a view of its own that the chart paints on every repaint, whatever the
 * pointer is doing, so a tool can keep a label on the axis: no overlay paints there, as the
 * overlays belong to the pane and its price axis.
 *
 * Every pane below the price pane gets a tools' pass of its own on each refresh, so a tool that
 * spans the chart paints there too; no overlay paints on those panes.
 */
export class WorkspacePrimitive implements ISeriesPrimitive {
  requestUpdate?: () => void;
  private readonly pane: readonly IPrimitivePaneView[];
  private readonly priceAxis: readonly IPrimitivePaneView[];
  private readonly timeAxis: readonly IPrimitivePaneView[];
  private readonly otherPanes: OtherPaneToolPasses;
  private chart: IChartApiBase<Time> | undefined;
  constructor(host: WorkspaceRenderHost, state: ChartOverlayState) {
    const overlays = buildChartPlugins(state);
    this.otherPanes = new OtherPaneToolPasses(host);
    const belowBars: IPrimitivePaneRenderer = {
      drawBackground(renderTarget) {
        renderTarget.useMediaCoordinateSpace(({ context }) => {
          host.drawDrawingsBelowBars(createDrawingPaintTarget(renderTarget, context, host.viewport()));
        });
      },
      draw() {},
    };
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
    this.pane = [
      { zOrder: () => 'normal', renderer: () => belowBars },
      { zOrder: () => 'top', renderer: () => withOverlays(false) },
    ];
    this.priceAxis = [{ zOrder: () => 'top', renderer: () => withOverlays(true) }];
    this.timeAxis = [{ zOrder: () => 'top', renderer: () => timeAxisPass }];
  }
  attached({ chart, requestUpdate }: SeriesAttachedParameter<Time>): void {
    this.chart = chart;
    this.requestUpdate = requestUpdate;
  }
  detached(): void {
    this.chart = undefined;
    this.requestUpdate = undefined;
  }
  /** Repaints the price pane's passes and gives every pane below it its tools' pass, new panes included. */
  refresh(): void {
    this.requestUpdate?.();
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
