import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppLifecycle } from '../../src/lifecycle/AppLifecycle';
import { OpenChartLifecycles } from '../../src/lifecycle/OpenChartLifecycles';
import { AccountSwitchGuard } from '../../src/features/account-switch/AccountSwitchGuard';
import type { SharedBridge } from '../../src/features/bridge/SharedBridgeProvider';
import { createOpenChart, type OpenChart } from '../../src/features/open-charts/openChart';
import { OpenChartScope, useOpenCharts } from '../../src/features/open-charts/OpenChartsProvider';
import { activeChartOf } from '../../src/features/open-charts/openChartsStore';
import type { OpenChartsFields, OpenChartsStore } from '../../src/features/open-charts/openChartsStore';
import { OrderTicketProvider } from '../../src/features/order-ticket/OrderTicketProvider';
import {
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';
import { SymbolChangeTicketReset } from '../../src/features/order-ticket/lifecycle/SymbolChangeTicketReset';
import type { PendingModification, RiskSide } from '../../src/shared/bridge/types';
import { createFieldStore } from '../../src/shared/store/fieldStore';
import { HarnessChartSurface, HarnessProviderShell } from './harnessProviders';

/** The keys the harness window's two charts are known by. */
export type ChartKey = 'left' | 'right';

/** The side a staged draft opens on. */
export type OrderSide = Exclude<RiskSide, ''>;

/** The window one chart shows: the symbol and time frame its last accepted snapshot carried. */
export interface ShownWindow {
  symbol: string;
  timeframe: string;
}

/** The symbol name a chart's own symbol picker takes. */
export type SymbolName = Parameters<OpenChart['session']['actions']['chooseSymbolByName']>[0];

/** The time frame code a chart's own interval picker takes. */
export type IntervalCode = Parameters<OpenChart['session']['actions']['requestInterval']>[0];

/** The draft fields the specs read back, as the ticket stores them. */
export interface TicketDraftSnapshot {
  entry: string;
  stopLoss: string;
  takeProfit: string;
  stagedOnChart: boolean;
}

/** What a two-chart spec drives in the page: the harness's only handle on the app. */
export interface TwoChartOrderProbe {
  activate(key: ChartKey): Promise<void>;
  stage(side: OrderSide): Promise<void>;
  shownWindowOf(key: ChartKey): Promise<ShownWindow | null>;
  chooseSymbol(key: ChartKey, symbol: SymbolName): Promise<void>;
  chooseInterval(key: ChartKey, code: IntervalCode): Promise<void>;
  draft(): Promise<TicketDraftSnapshot>;
  stagedOrderOf(key: ChartKey): Promise<unknown>;
  setPendingSwap(): Promise<void>;
  pendingSwap(): Promise<boolean>;
  pendingModificationOf(key: ChartKey): Promise<unknown>;
  setPendingModification(key: ChartKey): Promise<void>;
  rerender(): Promise<void>;
}

const LEFT_KEY: ChartKey = 'left';
const RIGHT_KEY: ChartKey = 'right';
const LEFT_CHART_ID = 'chart-left';
const RIGHT_CHART_ID = 'chart-right';
const STAGED_ENTRY = '1.08500';
const STAGED_STOP_LOSS = '1.08000';
const STAGED_TAKE_PROFIT = '1.09000';

/** The modification a spec leaves on a chart, for the account switch to drop. */
const CHART_MODIFICATION: PendingModification = {
  kind: 'positionModify',
  summary: 'Move stop loss to breakeven',
  targetId: '1001',
  stopLoss: '1.08450',
};

/** The window's two charts, drawn on the ids the bridge's events name, the left one active. */
function createTwoChartStore(shared: SharedBridge): OpenChartsStore {
  const charts = [
    createOpenChart({ shared, key: LEFT_KEY, chartId: LEFT_CHART_ID }),
    createOpenChart({ shared, key: RIGHT_KEY, chartId: RIGHT_CHART_ID }),
  ];
  return createFieldStore<OpenChartsFields>({ charts, activeKey: LEFT_KEY, group: undefined, groups: [] });
}

/** The chart one key names; a key no chart has is a broken invariant, so it throws naming that key. */
function chartOf(store: OpenChartsStore, key: ChartKey): OpenChart {
  const chart = store.getState().charts.find((candidate) => candidate.key === key);
  if (chart === undefined) {
    throw new Error(`The two-chart harness has no chart "${key}".`);
  }
  return chart;
}

/** What the mounted tree gives a probe: the window's store and the ticket's own stores and actions. */
interface MountedReach {
  store: OpenChartsStore;
  ticketStores: OrderTicketStores;
  ticketActions: TicketActions;
}

/** Publishes the reach once the ticket's own stores and actions exist, so the specs' probe can drive them. */
function MountedReachPublisher({ store, publish }: { store: OpenChartsStore; publish: (reach: MountedReach) => void }) {
  const ticketStores = useOrderTicketStores();
  const ticketActions = useOrderTicketActions();
  useEffect(() => {
    publish({ store, ticketStores, ticketActions });
  }, [publish, store, ticketActions, ticketStores]);
  return null;
}

/** The harness window: each chart's own pane, then the lifecycles and ticket surfaces for the followed chart. */
function TwoChartOrderWindow({ store, publish }: { store: OpenChartsStore; publish: (reach: MountedReach) => void }) {
  const charts = useOpenCharts();
  return (
    <>
      {charts.map((chart) => (
        <OpenChartScope key={chart.key} chart={chart}>
          <HarnessChartSurface />
        </OpenChartScope>
      ))}
      <OrderTicketProvider>
        <OpenChartLifecycles />
        <AppLifecycle />
        <AccountSwitchGuard />
        <SymbolChangeTicketReset />
        <MountedReachPublisher store={store} publish={publish} />
      </OrderTicketProvider>
    </>
  );
}

/** The probe the specs drive: each call waits for the mounted tree's reach, then answers out of it. */
function probeOver(reach: Promise<MountedReach>): TwoChartOrderProbe {
  return {
    activate: async (key) => {
      (await reach).store.setState({ activeKey: key });
    },
    // Staged from a filled geometry, the way the ticket's own controls stage it.
    stage: async (side) => {
      const { ticketStores, ticketActions } = await reach;
      ticketStores.draft.setState({
        entry: STAGED_ENTRY,
        stopLoss: STAGED_STOP_LOSS,
        takeProfit: STAGED_TAKE_PROFIT,
        slOn: true,
        tpOn: true,
      });
      ticketActions.stageOrderDraft(side, true);
    },
    shownWindowOf: async (key) => {
      const chart = chartOf((await reach).store, key);
      const { symbol, timeframe } = chart.session.stores.market.getState().snapshot;
      return symbol && timeframe ? { symbol, timeframe } : null;
    },
    chooseSymbol: async (key, symbol) => {
      await chartOf((await reach).store, key).session.actions.chooseSymbolByName(symbol);
    },
    chooseInterval: async (key, code) => {
      await chartOf((await reach).store, key).session.actions.requestInterval(code);
    },
    draft: async () => {
      const { entry, stopLoss, takeProfit, stagedOnChart } = (await reach).ticketStores.draft.getState();
      return { entry, stopLoss, takeProfit, stagedOnChart };
    },
    stagedOrderOf: async (key) => chartOf((await reach).store, key).workspace.stagedOrderState.current.order ?? null,
    setPendingSwap: async () => {
      (await reach).ticketStores.coordination.submitSwapPendingRef.current = true;
    },
    pendingSwap: async () => (await reach).ticketStores.coordination.submitSwapPendingRef.current,
    pendingModificationOf: async (key) =>
      chartOf((await reach).store, key).workspace.fieldStore.getState().pendingModification ?? null,
    setPendingModification: async (key) => {
      chartOf((await reach).store, key).workspace.setPendingModification(CHART_MODIFICATION);
    },
    rerender: async () => {
      const workspace = activeChartOf((await reach).store.getState()).workspace;
      // Bumping the followed chart's sync tick re-renders its scope; the frame wait lets that pass commit.
      workspace.fieldStore.setters.setTradingSyncTick(workspace.fieldStore.getState().tradingSyncTick + 1);
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    },
  };
}

/** Mounts the window with two charts, answering the probe the specs drive it with. */
export function mountTwoChartOrderHarness(container: HTMLElement): TwoChartOrderProbe {
  let publish: (reach: MountedReach) => void = () => undefined;
  // A spec's first probe call races the mount, so every call waits for the reach this promise resolves.
  const reach = new Promise<MountedReach>((resolve) => {
    publish = resolve;
  });
  createRoot(container).render(
    <HarnessProviderShell createOpenCharts={createTwoChartStore}>
      {(openCharts) => <TwoChartOrderWindow store={openCharts} publish={publish} />}
    </HarnessProviderShell>,
  );
  return probeOver(reach);
}
