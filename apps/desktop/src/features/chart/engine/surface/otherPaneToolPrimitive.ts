import type {
  IPaneApi,
  IPanePrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  PaneAttachedParameter,
  Time,
} from 'lightweight-charts';
import { PRICE_PANE_INDEX } from '../indicators/indicatorPanes';
import {
  createDrawTarget,
  OTHER_PANE_ABOVE_TRADING_OVERLAYS,
  OTHER_PANE_BELOW_TRADING_OVERLAYS,
  PANE_BELOW_TRADING_OVERLAYS,
} from './drawTarget';
import { OtherPaneSeam } from './otherPaneSeam';
import type { RenderViewport } from './overlayRenderer';
import type { ChartDrawTarget } from '../tools/toolContract';
import type { OwnPanePainter } from './ownPanePainting';

/**
 * The render-facing surface a pane below the price pane needs from the chart host: the price
 * pane's viewport and the drawing tools' paint pass. Declared here so the primitive never
 * imports the controller that drives it.
 */
export interface OtherPaneRenderHost {
  viewport(): RenderViewport;
  /** Each tool's content, painted over every series this pane draws. */
  drawTools(target: ChartDrawTarget): void;
  /** Paints the drawings an indicator's own pane holds; absent on a host without any. */
  readonly ownPanes?: OwnPanePainter;
}

/** This pane's viewport: the box keeps the x coordinates every pane shares and takes this pane's height. */
function paneViewport(viewport: RenderViewport, paneHeight: number): RenderViewport {
  return { ...viewport, chartRect: { ...viewport.chartRect, height: paneHeight } };
}

/** The pass' target, narrowed to the pane whose drawings the tools paint when this pane holds any. */
function targetInPane(target: ChartDrawTarget, paneId: string | null): ChartDrawTarget {
  return paneId === null ? target : { ...target, paneId };
}

/** The painter of own-pane drawings and the id this pane answers with; null when either is missing. */
function ownPaneOf(
  host: OtherPaneRenderHost,
  paneId: () => string | null,
): { painter: OwnPanePainter; paneId: string } | null {
  const painter = host.ownPanes;
  const id = paneId();
  if (painter === undefined || id === null) {
    return null;
  }
  return { painter, paneId: id };
}

/**
 * The drawing tools' pass on one pane below the price pane: a tool that spans the chart (a vertical
 * line extended across it) paints on every pane, and an indicator's own pane also paints the
 * drawings it holds, the ones behind its plots from a `bottom` view and the rest from its `top`
 * one. The tools are written in the price pane's coordinates, so the pass hands them the same x
 * coordinates and only this pane's height.
 */
export class OtherPaneToolPrimitive implements IPanePrimitive {
  requestUpdate?: () => void;
  private readonly pane: readonly IPrimitivePaneView[];
  private readonly seam = new OtherPaneSeam();
  constructor(host: OtherPaneRenderHost, paneId: () => string | null = () => null) {
    const seam = this.seam;
    const behindPass: IPrimitivePaneRenderer = {
      draw(renderTarget) {
        const ownPane = ownPaneOf(host, paneId);
        if (ownPane === null) {
          return;
        }
        renderTarget.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const viewport = paneViewport(host.viewport(), mediaSize.height);
          ownPane.painter.paintBehindPlots(
            createDrawTarget(renderTarget, context, viewport, PANE_BELOW_TRADING_OVERLAYS),
            ownPane.paneId,
          );
        });
      },
    };
    const panePass: IPrimitivePaneRenderer = {
      draw(renderTarget) {
        const ownPane = ownPaneOf(host, paneId);
        const ownPaneId = ownPane?.paneId ?? null;
        renderTarget.useMediaCoordinateSpace(({ context, mediaSize }) => {
          const viewport = paneViewport(host.viewport(), mediaSize.height);
          if (ownPane !== null) {
            ownPane.painter.paintOverPlots(
              createDrawTarget(renderTarget, context, viewport, PANE_BELOW_TRADING_OVERLAYS),
              ownPane.paneId,
            );
          }
          const below = createDrawTarget(renderTarget, context, viewport, OTHER_PANE_BELOW_TRADING_OVERLAYS);
          host.drawTools(targetInPane(below, ownPaneId));
          const above = createDrawTarget(renderTarget, context, viewport, OTHER_PANE_ABOVE_TRADING_OVERLAYS);
          host.drawTools(targetInPane(above, ownPaneId));
          if (typeof HTMLCanvasElement === 'undefined' || !(context.canvas instanceof HTMLCanvasElement)) {
            return;
          }
          const bitmap = renderTarget.useBitmapCoordinateSpace(
            ({ horizontalPixelRatio, verticalPixelRatio, bitmapSize }) => ({
              horizontalPixelRatio,
              verticalPixelRatio,
              width: bitmapSize.width,
            }),
          );
          seam.paint(context.canvas.parentElement, bitmap, (target) => host.drawTools(target), host.viewport());
        });
      },
    };
    this.pane = [
      { zOrder: () => 'top', renderer: () => panePass },
      { zOrder: () => 'bottom', renderer: () => behindPass },
    ];
  }
  attached({ requestUpdate }: PaneAttachedParameter): void {
    this.requestUpdate = requestUpdate;
  }
  detached(): void {
    this.requestUpdate = undefined;
    this.seam.remove();
  }
  // The library caches views by array identity, so the same array comes back every time.
  paneViews(): readonly IPrimitivePaneView[] {
    return this.pane;
  }
}

/**
 * One tools' pass per pane below the price pane, kept by pane identity: a new indicator pane gets one
 * on the next sync, and a removed pane takes its own down with it.
 */
export class OtherPaneToolPasses {
  private readonly passes = new WeakMap<IPaneApi<Time>, OtherPaneToolPrimitive>();
  constructor(private readonly host: OtherPaneRenderHost) {}

  /** Attaches a pass to each pane below the price pane that holds none yet, and has every pass repaint. */
  sync(panes: readonly IPaneApi<Time>[]): void {
    for (const pane of panes) {
      if (pane.paneIndex() !== PRICE_PANE_INDEX) {
        (this.passes.get(pane) ?? this.attach(pane)).requestUpdate?.();
      }
    }
  }

  private attach(pane: IPaneApi<Time>): OtherPaneToolPrimitive {
    const pass = new OtherPaneToolPrimitive(this.host, () => this.host.ownPanes?.paneIdOf(pane) ?? null);
    pane.attachPrimitive(pass);
    this.passes.set(pane, pass);
    return pass;
  }
}
