import { test, expect } from '@playwright/test';
import { WorkspacePrimitive, type WorkspaceRenderHost } from '../src/features/chart/engine/surface/workspacePrimitive';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';
import type { RenderTarget } from '../src/features/chart/engine/surface/drawTarget';
import type { RenderViewport } from '../src/features/chart/engine/surface/overlayRenderer';
import type { ChartDrawingPaintTarget, ChartDrawTarget } from '../src/features/chart/engine/tools/toolContract';
import { fakePane, newPaneCalls } from './helpers/fakePane';

/**
 * The workspace primitive's time-axis pass. Its views are handed to the library directly, so no browser is
 * needed: each case runs one pass and reads the layer the tools were asked to paint on.
 */

/** The canvas the cases paint on, in device pixels; the ratio is 1, so media and bitmap space agree. */
const FAKE_CANVAS_SIZE = { width: 800, height: 600 };

/** The layer the always-painted time-axis pass must carry: below the trading overlays, on the time axis. */
const TIME_AXIS_BELOW_TRADING_OVERLAYS = { surface: 'timeAxis', depth: 'belowTradingOverlays' } as const;

/**
 * The overlays paint nothing here, so the empty holders stand in for the live app state: the cases read the
 * tools' pass alone.
 */
const NO_OVERLAY_STATE = { positions: {}, staged: {}, priceLines: {} } as unknown as ChartOverlayState;

/** What one render target's coordinate scopes are handed: the fake pane, at a pixel ratio of 1. */
interface RenderScopes {
  readonly context: CanvasRenderingContext2D;
  readonly bitmapSize: typeof FAKE_CANVAS_SIZE;
  readonly horizontalPixelRatio: number;
  readonly verticalPixelRatio: number;
}

/** A render target whose two coordinate scopes hand the same fake pane, which is all a recording pass needs. */
function fakeRenderTarget(context: CanvasRenderingContext2D): RenderTarget {
  const scopes: RenderScopes = {
    context,
    bitmapSize: FAKE_CANVAS_SIZE,
    horizontalPixelRatio: 1,
    verticalPixelRatio: 1,
  };
  const useScopes = <Painted>(paint: (scope: RenderScopes) => Painted): Painted => paint(scopes);
  return { useMediaCoordinateSpace: useScopes, useBitmapCoordinateSpace: useScopes } as unknown as RenderTarget;
}

/** A host that records every paint pass the primitive asks for. */
interface RecordingRenderHost extends WorkspaceRenderHost {
  /** Each tool pass the primitive asked for, in order, with the layer it asked for. */
  readonly toolTargets: ChartDrawTarget[];
  /** Each below-bars pass the primitive asked for, in order. */
  readonly belowBarsTargets: ChartDrawingPaintTarget[];
}

function recordingHost(): RecordingRenderHost {
  const toolTargets: ChartDrawTarget[] = [];
  const belowBarsTargets: ChartDrawingPaintTarget[] = [];
  return {
    toolTargets,
    belowBarsTargets,
    viewport: () => ({}) as RenderViewport,
    drawTools: (target) => {
      toolTargets.push(target);
    },
    drawDrawingsBelowBars: (target) => {
      belowBarsTargets.push(target);
    },
  };
}

interface Workspace {
  readonly primitive: WorkspacePrimitive;
  readonly host: RecordingRenderHost;
}

function buildWorkspace(): Workspace {
  const host = recordingHost();
  return { primitive: new WorkspacePrimitive(host, NO_OVERLAY_STATE), host };
}

/** Runs the one time-axis pass the primitive hands the library, as the chart's repaint does. */
function drawTimeAxisPass(primitive: WorkspacePrimitive): void {
  const [timeAxisView] = primitive.timeAxisPaneViews();
  if (timeAxisView === undefined) {
    throw new Error('The workspace primitive hands the library no time-axis view');
  }
  timeAxisView.renderer()?.draw(fakeRenderTarget(fakePane(newPaneCalls())));
}

test('the time-axis pass paints the tools on the time-axis layer below the trading overlays', () => {
  const { primitive, host } = buildWorkspace();

  drawTimeAxisPass(primitive);

  expect(host.toolTargets).toHaveLength(1);
  expect(host.toolTargets[0]?.layer).toEqual(TIME_AXIS_BELOW_TRADING_OVERLAYS);
});

test('the time-axis pass paints the tools on every repaint and leaves the drawings to their own pass', () => {
  const { primitive, host } = buildWorkspace();

  drawTimeAxisPass(primitive);
  drawTimeAxisPass(primitive);

  expect(host.toolTargets.map(({ layer }) => layer)).toEqual([
    TIME_AXIS_BELOW_TRADING_OVERLAYS,
    TIME_AXIS_BELOW_TRADING_OVERLAYS,
  ]);
  expect(host.belowBarsTargets).toEqual([]);
});

test('the time-axis view keeps its identity and its top z-order, which the library caches views by', () => {
  const { primitive } = buildWorkspace();

  const views = primitive.timeAxisPaneViews();

  expect(views).toBe(primitive.timeAxisPaneViews());
  expect(views).toHaveLength(1);
  expect(views[0]?.zOrder?.()).toBe('top');
});
