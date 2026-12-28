// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { SymbolChangeTicketReset } from '../src/features/order-ticket/lifecycle/SymbolChangeTicketReset';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import type { OpenChartsFields } from '../src/features/open-charts/openChartsStore';
import type { ChartGroup } from '../src/features/chart-groups/chartGroups';
import type { MarketSnapshot, PendingModification } from '../src/shared/bridge/types';
import { createFieldStore } from '../src/shared/store/fieldStore';
import { createTicketTree } from './helpers/ticketTree';
import { marketSnapshotOf } from './helpers/tradingData';

/** The pending modification the previous symbol left on the chart; only a reset of the ticket drops it. */
const PENDING_MODIFICATION: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 stop loss → 1.0840',
  targetId: '1001',
  stopLoss: '1.0840',
};

/** The symbol the chart shows first, and the one the trader switches to. */
const FIRST_SYMBOL = 'EURUSD';
const NEXT_SYMBOL = 'GBPUSD';

/** One chart whose bridge session SymbolChangeTicketReset watches for a symbol change. */
interface SymbolResetRig {
  /** The modification the chart still holds; undefined once a reset dropped it. */
  pendingModification(): PendingModification | undefined;
  /** Publishes the symbol the bridge reports for the chart. */
  publishSymbol(symbol: string): void;
}

/** The market snapshot of a chart on `symbol`; '' is the symbol a chart holds before one is picked. */
function snapshotOf(symbol: string): MarketSnapshot {
  return marketSnapshotOf({ symbol, timeframe: undefined });
}

/** Mounts the reset component over a chart that still holds the previous symbol's modification. */
function mountSymbolReset(initialSymbol: string): SymbolResetRig {
  const tree = createTicketTree();
  tree.session.stores.market.setters.setSnapshot(snapshotOf(initialSymbol));
  tree.workspace.setPendingModification(PENDING_MODIFICATION);
  render(
    <tree.Providers>
      <SymbolChangeTicketReset />
    </tree.Providers>,
  );
  return {
    pendingModification: () => tree.workspace.fieldStore.getState().pendingModification,
    publishSymbol: (symbol) => {
      act(() => {
        tree.session.stores.market.setters.setSnapshot(snapshotOf(symbol));
      });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('the first symbol the chart shows resets nothing and renders nothing', () => {
  // A component that returns undefined instead of null makes React report the empty render.
  const reported = vi.spyOn(console, 'error');

  const chart = mountSymbolReset(FIRST_SYMBOL);

  expect(reported).not.toHaveBeenCalled();
  expect(chart.pendingModification()).toBe(PENDING_MODIFICATION);
});

test('a symbol arriving after the empty snapshot is the first symbol, not a change', () => {
  const chart = mountSymbolReset('');

  chart.publishSymbol(FIRST_SYMBOL);
  expect(chart.pendingModification()).toBe(PENDING_MODIFICATION);
});

test('a switch to another symbol resets the ticket, dropping what the old symbol left on the chart', () => {
  const chart = mountSymbolReset(FIRST_SYMBOL);

  chart.publishSymbol(NEXT_SYMBOL);
  expect(chart.pendingModification()).toBeUndefined();
});

test('a switch to another tab resets the ticket even when the symbol stays the same', () => {
  const tree = createTicketTree();
  tree.session.stores.market.setters.setSnapshot(snapshotOf(FIRST_SYMBOL));
  tree.workspace.setPendingModification(PENDING_MODIFICATION);
  const openCharts = createFieldStore<OpenChartsFields>({
    charts: [],
    activeKey: 'chart-1',
    group: { groupId: 'group-1' } as ChartGroup,
    groups: [],
  });
  render(
    <OpenChartsScope store={openCharts}>
      <tree.Providers>
        <SymbolChangeTicketReset />
      </tree.Providers>
    </OpenChartsScope>,
  );

  act(() => {
    openCharts.setState({ group: { groupId: 'group-2' } as ChartGroup });
  });
  expect(tree.workspace.fieldStore.getState().pendingModification).toBeUndefined();
});
