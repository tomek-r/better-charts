// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { SharedBridge } from '../src/features/bridge/SharedBridgeProvider';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import type { ChartPaneRect } from '../src/features/chart/layout/chartLayoutSizes';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import { ChartPane } from '../src/features/open-charts/chart-grid/ChartPane';
import { createOpenChart, type OpenChart } from '../src/features/open-charts/openChart';
import type { OpenChartsFields, OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import type { Candle } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

/**
 * The canvas is the pane's boundary: this stub writes the reconnect words the pane handed it into an
 * attribute, `chart` for the chart's own words (undefined) and `null` for a pane that says nothing.
 * Its children (the surfaces over the canvas) are units of their own and are not drawn here.
 */
vi.mock('../src/features/chart/ChartCanvas', async () => {
  const { createElement } = await import('react');
  return {
    ChartCanvas: function ChartCanvasStub({ reconnectCopy }: { reconnectCopy?: unknown }) {
      const words = reconnectCopy === undefined ? 'chart' : String(reconnectCopy);
      return createElement('div', { 'data-reconnect-copy': words });
    },
  };
});

/** The pane's own box; the grid's geometry comes from `rect`, which no case here varies. */
const PANE_RECT: ChartPaneRect = { left: 0, top: 0, width: 1, height: 1 };

/** The one bar a drawn chart holds: candles on the chart are what makes its pane drawn instead of waiting. */
const LANDED_CANDLE: Candle = {
  timeMs: 1_700_000_000_000,
  open: '1.08500',
  high: '1.08550',
  low: '1.08450',
  close: '1.08520',
  tickVolume: 100,
  spread: 10,
  realVolume: 1,
};

/** One window's open charts and the store its panes read them from. */
interface WindowGrid {
  readonly shared: SharedBridge;
  readonly store: OpenChartsStore;
  readonly charts: readonly OpenChart[];
}

/** The window holding the charts `keys` names, following `activeKey` as the chart it is active on. */
function openWindow(keys: readonly string[], activeKey: string): WindowGrid {
  const shared: SharedBridge = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const charts = keys.map((key) => createOpenChart({ shared, key }));
  const store = createFieldStore<OpenChartsFields>({ charts, activeKey, group: undefined, groups: [] });
  return { shared, store, charts };
}

/** Gives the chart a landed candle, so its pane draws instead of saying it waits. */
function landCandle(chart: OpenChart): void {
  chart.session.stores.market.setField('latestCandle', LANDED_CANDLE);
}

/** Renders one pane per chart of `charts`, every one of them reading the window's one store. */
function renderPanes(
  grid: WindowGrid,
  charts: readonly OpenChart[] = grid.charts,
  onCloseChart?: (key: string) => void,
): readonly Element[] {
  const activateChart = (key: string): void => {
    grid.store.setField('activeKey', key);
  };
  const { container } = render(
    <ErrorNotificationsProvider>
      <OpenChartsScope store={grid.store} activateChart={activateChart} closeChart={onCloseChart}>
        {charts.map((chart) => (
          <ChartPane key={chart.key} chart={chart} rect={PANE_RECT} />
        ))}
      </OpenChartsScope>
    </ErrorNotificationsProvider>,
  );
  return Array.from(container.children);
}

/** The reconnect words the pane handed its canvas: `chart` for the chart's own words, `null` for none. */
function reconnectWordsOf(pane: Element): string | null {
  return pane.querySelector('[data-reconnect-copy]')?.getAttribute('data-reconnect-copy') ?? null;
}

afterEach(cleanup);

test('a lone drawn pane keeps the bare pane class and drops the role, the label and the active mark', () => {
  const grid = openWindow(['a'], 'a');
  landCandle(grid.charts[0]);
  const [pane] = renderPanes(grid);

  expect(pane.className).toBe('chart-pane');
  expect(pane.getAttribute('role')).toBeNull();
  expect(pane.getAttribute('aria-label')).toBeNull();
  expect(reconnectWordsOf(pane)).toBe('chart');
});

test('two panes are a group named by place, marking the active pane and the one that waits', () => {
  const grid = openWindow(['a', 'b'], 'a');
  landCandle(grid.charts[0]);
  const [active, waiting] = renderPanes(grid);

  expect(active.className).toBe('chart-pane chart-pane-active');
  expect(active.getAttribute('role')).toBe('group');
  expect(active.getAttribute('aria-label')).toBe('Chart 1 of 2');
  expect(reconnectWordsOf(active)).toBe('chart');
  expect(waiting.className).toBe('chart-pane chart-pane-waiting');
  expect(waiting.getAttribute('role')).toBe('group');
  expect(waiting.getAttribute('aria-label')).toBe('Chart 2 of 2');
  expect(reconnectWordsOf(waiting)).toBe('null');
});

test('a pointer press inside a pane makes its chart the active one of the window', () => {
  const grid = openWindow(['a', 'b'], 'a');
  landCandle(grid.charts[0]);
  landCandle(grid.charts[1]);
  const [first, second] = renderPanes(grid);

  fireEvent.pointerDown(second);

  expect(grid.store.getState().activeKey).toBe('b');
  expect(first.className).toBe('chart-pane');
  expect(second.className).toBe('chart-pane chart-pane-active');
});

test('a pane of a chart the window dropped keeps its own reconnect words while one chart is open', () => {
  const grid = openWindow(['a'], 'a');
  const dropped = createOpenChart({ shared: grid.shared, key: 'b' });
  const [pane] = renderPanes(grid, [dropped]);

  expect(reconnectWordsOf(pane)).toBe('chart');
});

test('a lone pane renders no close button while multi-pane renders one per pane', () => {
  const lone = openWindow(['a'], 'a');
  const [lonePane] = renderPanes(lone);
  expect(lonePane.querySelector('.chart-pane-close')).toBeNull();

  const pair = openWindow(['a', 'b'], 'a');
  const [first, second] = renderPanes(pair);
  expect(first.querySelector('button[aria-label="Close Chart 1 of 2"]')).not.toBeNull();
  expect(second.querySelector('button[aria-label="Close Chart 2 of 2"]')).not.toBeNull();
});

test('clicking close on an inactive pane calls closeChart without activating that pane', () => {
  const closeChart = vi.fn();
  const grid = openWindow(['a', 'b'], 'a');
  const [, second] = renderPanes(grid, grid.charts, closeChart);
  const closeButton = second.querySelector('button[aria-label="Close Chart 2 of 2"]');
  if (!(closeButton instanceof HTMLButtonElement)) {
    throw new Error('Expected close button on second pane.');
  }

  fireEvent.pointerDown(closeButton);
  fireEvent.click(closeButton);

  expect(closeChart).toHaveBeenCalledWith('b');
  expect(grid.store.getState().activeKey).toBe('a');
});
