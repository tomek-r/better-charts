// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import {
  ChartDrawings,
  type ChartDrawingCommands,
  type ChartLayerEntry,
} from '../src/features/chart/engine/drawings/chartDrawings';
import type { ChartDrawingRecord } from '../src/features/chart/engine/drawings/drawingRecord';
import type { DrawingStackEntry } from '../src/features/chart/engine/drawings/drawingStack';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { createChartWorkspace, type ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { useLayerList } from '../src/features/object-tree/useLayerList';
import { chartDrawingCommandsOf } from './helpers/chartDrawingCommands';

afterEach(cleanup);

const FIRST_DRAWING: ChartDrawingRecord = {
  id: 'trend-1',
  toolId: 'trendLine',
  locked: false,
  visible: true,
  belowBars: false,
  timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
  settings: { color: '#2563eb' },
  points: [{ timeMs: 1_700_000_000_000, price: '100.25' }],
};

const SECOND_DRAWING: ChartDrawingRecord = {
  ...FIRST_DRAWING,
  id: 'trend-2',
  points: [{ timeMs: 1_700_000_060_000, price: '101.50' }],
};

const FIRST_REF = { toolId: FIRST_DRAWING.toolId, drawingId: FIRST_DRAWING.id };
const SECOND_REF = { toolId: SECOND_DRAWING.toolId, drawingId: SECOND_DRAWING.id };

/** The chart's stack bottom first: the bars, then the one drawing over them. */
const ONE_DRAWING_STACK: readonly DrawingStackEntry[] = [{ kind: 'bars' }, { kind: 'drawing', ref: FIRST_REF }];

/** The chart's stack bottom first: the bars, the first drawing and the second over it. */
const TWO_DRAWING_STACK: readonly DrawingStackEntry[] = [...ONE_DRAWING_STACK, { kind: 'drawing', ref: SECOND_REF }];

/** The layer list of ONE_DRAWING_STACK, topmost first: the drawing above the bars. */
const ONE_DRAWING_LAYERS: readonly ChartLayerEntry[] = [{ kind: 'drawing', record: FIRST_DRAWING }, { kind: 'bars' }];

/** The layer list of TWO_DRAWING_STACK, topmost first: the second drawing, the first and the bars. */
const TWO_DRAWING_LAYERS: readonly ChartLayerEntry[] = [
  { kind: 'drawing', record: SECOND_DRAWING },
  { kind: 'drawing', record: FIRST_DRAWING },
  { kind: 'bars' },
];

/** What the drawing commands hold: the saved records and the price pane's stack, bottom first. */
interface LayerBook {
  records: readonly ChartDrawingRecord[];
  stack: readonly DrawingStackEntry[];
}

/** The drawing commands behind one chart: the records and stack its layer list reads, other commands no-ops. */
function layerCommands(book: LayerBook): ChartDrawingCommands {
  return chartDrawingCommandsOf({
    exportDrawings: () => [...book.records],
    replaceDrawings: (records) => {
      book.records = [...records];
      book.stack = records.map((record): DrawingStackEntry => ({
        kind: 'drawing',
        ref: { toolId: record.toolId, drawingId: record.id },
      }));
    },
    drawingStack: () => book.stack,
  });
}

/** Puts one chart holding these drawings on the workspace, as a mounted chart does to the ref. */
function attachChart(workspace: ChartWorkspace, drawings: ChartDrawings): void {
  workspace.chart.current = { drawings } as unknown as ChartController;
}

/** The provider that hands the hook the workspace whose chart it reads the layers of. */
function layersIn(workspace: ChartWorkspace): ComponentType<{ children: ReactNode }> {
  return ({ children }: { children: ReactNode }) => (
    <ChartWorkspaceScope workspace={workspace}>{children}</ChartWorkspaceScope>
  );
}

/** One open chart whose drawings are held by the book the test can change between renders. */
function openChart(workspace: ChartWorkspace, book: LayerBook): ChartDrawings {
  const drawings = new ChartDrawings(layerCommands(book), () => undefined);
  attachChart(workspace, drawings);
  return drawings;
}

/** The chart's drawings that count the live layer-list subscriptions, so a test sees the hook unsubscribe. */
class CountingDrawings extends ChartDrawings {
  subscriptions = 0;

  override subscribeLayerList(listener: () => void): () => void {
    this.subscriptions += 1;
    const unsubscribe = super.subscribeLayerList(listener);
    return () => {
      this.subscriptions -= 1;
      unsubscribe();
    };
  }
}

test('a chart that is not there yet lists no layers, the same empty array on every render', () => {
  const workspace = createChartWorkspace();
  const hook = renderHook(() => useLayerList(), { wrapper: layersIn(workspace) });
  const empty = hook.result.current;

  expect(empty).toStrictEqual([]);
  hook.rerender();
  expect(hook.result.current).toBe(empty);
});

test('the layer list follows a chart that opens and returns to the shared empty list when it closes', () => {
  const workspace = createChartWorkspace();
  const book: LayerBook = { records: [FIRST_DRAWING], stack: ONE_DRAWING_STACK };
  const hook = renderHook(() => useLayerList(), { wrapper: layersIn(workspace) });
  const empty = hook.result.current;

  openChart(workspace, book);
  hook.rerender();
  expect(hook.result.current).toStrictEqual(ONE_DRAWING_LAYERS);

  workspace.chart.current = null;
  hook.rerender();
  expect(hook.result.current).toStrictEqual([]);
  expect(hook.result.current).toBe(empty);
});

test('the layer list is the chart cached list, topmost drawing first around the bars', () => {
  const workspace = createChartWorkspace();
  const book: LayerBook = { records: [FIRST_DRAWING, SECOND_DRAWING], stack: TWO_DRAWING_STACK };
  const drawings = openChart(workspace, book);
  const hook = renderHook(() => useLayerList(), { wrapper: layersIn(workspace) });

  expect(hook.result.current).toStrictEqual(TWO_DRAWING_LAYERS);
  expect(hook.result.current).toBe(drawings.layerList());
  const first = hook.result.current;
  hook.rerender();
  expect(hook.result.current).toBe(first);
});

test('the layer list re-reads when the chart replaces its drawing set', () => {
  const workspace = createChartWorkspace();
  const book: LayerBook = { records: [FIRST_DRAWING], stack: ONE_DRAWING_STACK };
  const drawings = openChart(workspace, book);
  const hook = renderHook(() => useLayerList(), { wrapper: layersIn(workspace) });
  expect(hook.result.current).toStrictEqual(ONE_DRAWING_LAYERS);

  book.records = [FIRST_DRAWING, SECOND_DRAWING];
  book.stack = TWO_DRAWING_STACK;
  act(() => {
    drawings.drawingsReplaced();
  });

  expect(hook.result.current).toStrictEqual(TWO_DRAWING_LAYERS);
});

test('the layer list unsubscribes from its chart when the hook unmounts', () => {
  const workspace = createChartWorkspace();
  const book: LayerBook = { records: [FIRST_DRAWING], stack: ONE_DRAWING_STACK };
  const drawings = new CountingDrawings(layerCommands(book), () => undefined);
  attachChart(workspace, drawings);
  const hook = renderHook(() => useLayerList(), { wrapper: layersIn(workspace) });

  expect(drawings.subscriptions).toBe(1);
  hook.unmount();
  expect(drawings.subscriptions).toBe(0);
});
