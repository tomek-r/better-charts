import { test, expect } from '@playwright/test';
import type { PaneAttachedParameter } from 'lightweight-charts';
import {
  OtherPaneToolPasses,
  OtherPaneToolPrimitive,
  type OtherPaneRenderHost,
} from '../src/features/chart/engine/surface/otherPaneToolPrimitive';
import type { RenderTarget } from '../src/features/chart/engine/surface/drawTarget';
import type { RenderViewport } from '../src/features/chart/engine/surface/overlayRenderer';
import type { ChartDrawTarget } from '../src/features/chart/engine/tools/toolContract';
import { fakePane, newPaneCalls } from './helpers/fakePane';

/**
 * The tool pass of a pane below the price pane. Its views are handed to the library directly, so no browser
 * is needed: each case runs one pass and reads the layer and the viewport the tools were asked to paint with.
 */

/** The pane's own media size, which the pass must carry in the viewport in place of the price pane's height. */
const PANE_MEDIA_SIZE = { width: 800, height: 260 };

/** The price pane's viewport: a pane below it shares the x coordinates and the width, never the height. */
const PRICE_PANE_VIEWPORT: RenderViewport = {
  chartRect: { x: 48, y: 0, width: 800, height: 600 },
  priceRange: { min: 1, max: 2 },
  visibleRange: { from: 0, to: 100 },
  barWidth: 8,
  offset: 0,
  priceToY: () => 0,
  yToPrice: () => 0,
  timeToX: () => 0,
};

/** The layer such a pane must carry: below the trading overlays, on a pane other than the price pane. */
const OTHER_PANE_BELOW_TRADING_OVERLAYS = { surface: 'otherPane', depth: 'belowTradingOverlays' } as const;

/** A host that records every tool pass the primitive asks for. */
interface RecordingPaneHost extends OtherPaneRenderHost {
  /** Each tool pass the primitive asked for, in order, with the layer it asked for. */
  readonly toolTargets: ChartDrawTarget[];
}

function recordingPaneHost(): RecordingPaneHost {
  const toolTargets: ChartDrawTarget[] = [];
  return {
    toolTargets,
    viewport: () => PRICE_PANE_VIEWPORT,
    drawTools: (target) => {
      toolTargets.push(target);
    },
  };
}

/** What the pane's media scope hands a pass: its context, and the size of the pane it paints. */
interface PaneMediaScope {
  readonly context: CanvasRenderingContext2D;
  readonly mediaSize: { readonly width: number; readonly height: number };
}

/** A render target for one pane's canvas at a pixel ratio of 1, which is all a recording pass needs. */
function paneRenderTarget(context: CanvasRenderingContext2D): RenderTarget {
  const bitmapScope = { horizontalPixelRatio: 1, verticalPixelRatio: 1, bitmapSize: PANE_MEDIA_SIZE };
  return {
    useMediaCoordinateSpace: (paint: (scope: PaneMediaScope) => unknown) =>
      paint({ context, mediaSize: PANE_MEDIA_SIZE }),
    useBitmapCoordinateSpace: (read: (scope: typeof bitmapScope) => unknown) => read(bitmapScope),
  } as unknown as RenderTarget;
}

/** The pane's own handle on a repaint; the chart behind it is not what these cases read. */
function paneAttachedTo(requestUpdate: () => void): PaneAttachedParameter {
  return { requestUpdate } as unknown as PaneAttachedParameter;
}

interface PaneUnderTest {
  readonly primitive: OtherPaneToolPrimitive;
  readonly host: RecordingPaneHost;
}

function buildPane(): PaneUnderTest {
  const host = recordingPaneHost();
  return { primitive: new OtherPaneToolPrimitive(host), host };
}

/** Runs the one pane pass the primitive hands the library, as the pane's repaint does. */
function drawPanePass(primitive: OtherPaneToolPrimitive): void {
  const [paneView] = primitive.paneViews();
  if (paneView === undefined) {
    throw new Error('The other-pane primitive hands the library no pane view');
  }
  paneView.renderer()?.draw(paneRenderTarget(fakePane(newPaneCalls())));
}

test('a pane below the price pane paints the tools once, on its own surface below the trading overlays', () => {
  const { primitive, host } = buildPane();

  drawPanePass(primitive);

  expect(host.toolTargets).toHaveLength(1);
  expect(host.toolTargets[0]?.layer).toEqual(OTHER_PANE_BELOW_TRADING_OVERLAYS);
});

test('the pass sizes the tools to this pane while keeping the x coordinates the price pane shares', () => {
  const { primitive, host } = buildPane();

  drawPanePass(primitive);

  expect(host.toolTargets[0]?.viewport.chartRect).toEqual({
    ...PRICE_PANE_VIEWPORT.chartRect,
    height: PANE_MEDIA_SIZE.height,
  });
});

test('the pane view keeps its identity and its top z-order, which the library caches views by', () => {
  const { primitive } = buildPane();

  const views = primitive.paneViews();

  expect(views).toBe(primitive.paneViews());
  expect(views).toHaveLength(1);
  expect(views[0]?.zOrder?.()).toBe('top');
});

test('attach and detach are symmetric: a detached pass leaves no state, so it asks for no repaint', () => {
  const { primitive } = buildPane();
  let repaintRequests = 0;
  primitive.attached(
    paneAttachedTo(() => {
      repaintRequests += 1;
    }),
  );

  primitive.requestUpdate?.();
  expect(repaintRequests).toBe(1);

  primitive.detached();
  primitive.requestUpdate?.();
  expect(repaintRequests).toBe(1);
});

test('every pane below the price pane gets one tools pass, attached once however often the chart syncs', () => {
  const attachedTo: number[] = [];
  const paneAt = (index: number) => ({
    paneIndex: () => index,
    attachPrimitive: () => {
      attachedTo.push(index);
    },
  });
  const panes = [paneAt(0), paneAt(1), paneAt(2)];
  const passes = new OtherPaneToolPasses(recordingPaneHost());
  passes.sync(panes as unknown as Parameters<OtherPaneToolPasses['sync']>[0]);
  passes.sync(panes as unknown as Parameters<OtherPaneToolPasses['sync']>[0]);
  expect(attachedTo).toEqual([1, 2]);
});
