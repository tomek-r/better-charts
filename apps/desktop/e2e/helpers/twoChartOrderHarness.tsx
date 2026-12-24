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

/** The window one chart shows, null until its snapshot has named both a symbol and a time frame. */
function shownWindowOn(store: OpenChartsStore, key: ChartKey): ShownWindow | null {
  const { symbol, timeframe } = chartOf(store, key).session.stores.market.getState().snapshot;
  return symbol && timeframe ? { symbol, timeframe } : null;
}

/** Makes one chart pick a symbol, as the app's symbol picker does, so the chart expects that window. */
async function chooseSymbolOn(store: OpenChartsStore, key: ChartKey, symbol: SymbolName): Promise<void> {
  await chartOf(store, key).session.actions.chooseSymbolByName(symbol);
}

/** Makes one chart request a time frame, as the app's interval picker does, so the chart expects that window. */
async function chooseIntervalOn(store: OpenChartsStore, key: ChartKey, code: IntervalCode): Promise<void> {
  await chartOf(store, key).session.actions.requestInterval(code);
}

function pendingModificationOn(store: OpenChartsStore, key: ChartKey): unknown {
  return chartOf(store, key).workspace.fieldStore.getState().pendingModification ?? null;
}

function markPendingModification(store: OpenChartsStore, key: ChartKey): void {
  chartOf(store, key).workspace.setPendingModification(CHART_MODIFICATION);
}

/** Adds one to the trading sync tick of the chart the window follows, which re-renders that chart's scope. */
function bumpTradingSyncTick(store: OpenChartsStore): void {
  const workspace = activeChartOf(store.getState()).workspace;
  workspace.fieldStore.setters.setTradingSyncTick(workspace.fieldStore.getState().tradingSyncTick + 1);
}

function markSwapPending(stores: OrderTicketStores): void {
  stores.coordination.submitSwapPendingRef.current = true;
}

function swapPending(stores: OrderTicketStores): boolean {
  return stores.coordination.submitSwapPendingRef.current;
}

/** What one chart paints of the draft, null while it paints nothing. */
function paintedOrderOf(store: OpenChartsStore, key: ChartKey): unknown {
  return chartOf(store, key).workspace.stagedOrderState.current.order ?? null;
}

function draftSnapshot(stores: OrderTicketStores): TicketDraftSnapshot {
  const draft = stores.draft.getState();
  return {
    entry: draft.entry,
    stopLoss: draft.stopLoss,
    takeProfit: draft.takeProfit,
    stagedOnChart: draft.stagedOnChart,
  };
}

/** Fills the ticket's geometry and stages it on the chart the ticket follows, as the ticket's stage button does. */
function stageDraft(stores: OrderTicketStores, actions: TicketActions, side: OrderSide): void {
  stores.draft.setState({
    entry: STAGED_ENTRY,
    stopLoss: STAGED_STOP_LOSS,
    takeProfit: STAGED_TAKE_PROFIT,
    slOn: true,
    tpOn: true,
  });
  actions.stageOrderDraft(side, true);
}

/** The app as the harness tree reaches it, which the probe drives the specs through. */
interface TwoChartOrderHost {
  activate(key: ChartKey): void;
  stage(side: OrderSide): void;
  shownWindowOf(key: ChartKey): ShownWindow | null;
  chooseSymbol(key: ChartKey, symbol: SymbolName): Promise<void>;
  chooseInterval(key: ChartKey, code: IntervalCode): Promise<void>;
  draft(): TicketDraftSnapshot;
  stagedOrderOf(key: ChartKey): unknown;
  setPendingSwap(): void;
  pendingSwap(): boolean;
  pendingModificationOf(key: ChartKey): unknown;
  setPendingModification(key: ChartKey): void;
  rerender(): void;
}

/** Publishes the host once the ticket's own stores and actions are in reach. */
function TwoChartOrderProbeBridge({
  store,
  publish,
}: {
  store: OpenChartsStore;
  publish: (host: TwoChartOrderHost) => void;
}) {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  useEffect(() => {
    publish({
      activate: (key) => store.setState({ activeKey: key }),
      stage: (side) => stageDraft(stores, actions, side),
      shownWindowOf: (key) => shownWindowOn(store, key),
      chooseSymbol: (key, symbol) => chooseSymbolOn(store, key, symbol),
      chooseInterval: (key, code) => chooseIntervalOn(store, key, code),
      draft: () => draftSnapshot(stores),
      stagedOrderOf: (key) => paintedOrderOf(store, key),
      setPendingSwap: () => markSwapPending(stores),
      pendingSwap: () => swapPending(stores),
      pendingModificationOf: (key) => pendingModificationOn(store, key),
      setPendingModification: (key) => markPendingModification(store, key),
      rerender: () => bumpTradingSyncTick(store),
    });
  }, [actions, publish, store, stores]);
  return null;
}

/**
 * The harness window: each chart's own pane, then the lifecycles and the ticket surfaces the app runs for
 * the chart the window follows.
 */
function TwoChartOrderWindow({
  store,
  publish,
}: {
  store: OpenChartsStore;
  publish: (host: TwoChartOrderHost) => void;
}) {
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
        <TwoChartOrderProbeBridge store={store} publish={publish} />
      </OrderTicketProvider>
    </>
  );
}

/**
 * The slot the mounted harness fills with its host, so a spec's first probe call waits for the tree
 * instead of racing its mount.
 */
function mountedHostSlot(): { host: Promise<TwoChartOrderHost>; publish: (host: TwoChartOrderHost) => void } {
  let publish: (host: TwoChartOrderHost) => void = () => undefined;
  const host = new Promise<TwoChartOrderHost>((resolve) => {
    publish = resolve;
  });
  return { host, publish };
}

/** One probe call, made once the harness tree has published its host, answering once its own answer settles. */
function throughHost<Args extends unknown[], Answer>(
  host: Promise<TwoChartOrderHost>,
  call: (mounted: TwoChartOrderHost, ...args: Args) => Answer | Promise<Answer>,
): (...args: Args) => Promise<Answer> {
  return async (...args) => call(await host, ...args);
}

/** Forces one re-render of the active chart's scope and waits a frame, so the pass has committed when it returns. */
async function rerenderAndSettle(mounted: TwoChartOrderHost): Promise<void> {
  mounted.rerender();
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function probeOver(host: Promise<TwoChartOrderHost>): TwoChartOrderProbe {
  return {
    activate: throughHost(host, (mounted, key: ChartKey) => mounted.activate(key)),
    stage: throughHost(host, (mounted, side: OrderSide) => mounted.stage(side)),
    shownWindowOf: throughHost(host, (mounted, key: ChartKey) => mounted.shownWindowOf(key)),
    chooseSymbol: throughHost(host, (mounted, key: ChartKey, symbol: SymbolName) => mounted.chooseSymbol(key, symbol)),
    chooseInterval: throughHost(host, (mounted, key: ChartKey, code: IntervalCode) =>
      mounted.chooseInterval(key, code),
    ),
    draft: throughHost(host, (mounted) => mounted.draft()),
    stagedOrderOf: throughHost(host, (mounted, key: ChartKey) => mounted.stagedOrderOf(key)),
    setPendingSwap: throughHost(host, (mounted) => mounted.setPendingSwap()),
    pendingSwap: throughHost(host, (mounted) => mounted.pendingSwap()),
    pendingModificationOf: throughHost(host, (mounted, key: ChartKey) => mounted.pendingModificationOf(key)),
    setPendingModification: throughHost(host, (mounted, key: ChartKey) => mounted.setPendingModification(key)),
    rerender: async () => rerenderAndSettle(await host),
  };
}

/** Mounts the window with two charts, answering the probe the specs drive it with. */
export function mountTwoChartOrderHarness(container: HTMLElement): TwoChartOrderProbe {
  const mounted = mountedHostSlot();
  createRoot(container).render(
    <HarnessProviderShell createOpenCharts={createTwoChartStore}>
      {(openCharts) => <TwoChartOrderWindow store={openCharts} publish={mounted.publish} />}
    </HarnessProviderShell>,
  );
  return probeOver(mounted.host);
}
