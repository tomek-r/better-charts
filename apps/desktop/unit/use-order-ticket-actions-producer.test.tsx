// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { ExecutionProvider } from '../src/features/execution/ExecutionProvider';
import type { TicketActions } from '../src/features/order-ticket/draft/orderTicketContext';
import { createOrderTicketStores, type OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketActionsProducer } from '../src/features/order-ticket/lifecycle/useOrderTicketActionsProducer';
import type { BrokerSymbol, Candle, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { createTicketTree } from './helpers/ticketTree';
import { candleOf, marketSnapshotOf, quoteOf, testSymbolOf } from './helpers/tradingData';

/** The symbol the ticket trades: three decimals, so the chart's digits ref decides the text of an entry. */
const INSTRUMENT: BrokerSymbol = testSymbolOf({
  digits: 3,
  tickSize: '0.001',
  pointSize: '0.001',
  volumeMin: '0.10',
  fillingMode: 1,
  tradeMode: 4,
});

/** The one quote the bridge publishes: Buy enters at the ask, Sell at the bid. */
const QUOTE: QuoteSnapshot = quoteOf('TEST', '1.0845', '1.085', { last: '1.0848', volume: 10, volumeReal: '1.00000' });

/** The one closed bar the snapshot carries, so a staging command has a chart to put the draft on. */
const CANDLE: Candle = candleOf({
  open: '1.0840',
  high: '1.0855',
  low: '1.0830',
  close: '1.0845',
  tickVolume: 12,
  spread: 1,
  realVolume: 0,
});

/** Every command the producer hands out: the pricing, draft, sizing and broker hooks' own, sorted. */
const TICKET_COMMANDS = [
  'applyExitTicks',
  'applyUnitsMode',
  'clearStagedWidget',
  'enableRiskStopLoss',
  'priceToTicks',
  'requestOrderCheck',
  'resetOrderDraft',
  'resetTicketToDefaults',
  'setRiskAmountFromInput',
  'stageFromQuote',
  'stageOrderDraft',
  'startOneClickOrder',
  'startOrderReview',
  'submitOneClickOrder',
  'submitOrder',
  'swapExitUnit',
  'ticksToPrice',
  'toggleExit',
  'togglePriceMode',
  'unstageOrderDraft',
];

type ProducerScopeProps = { workspace: ChartWorkspace; session: BridgeSession; children: ReactNode };

/** The providers the producer reads: error notices, the chart's refs, the bridge session and execution. */
function ProducerScope({ workspace, session, children }: ProducerScopeProps) {
  return (
    <ErrorNotificationsProvider>
      <ChartWorkspaceScope workspace={workspace}>
        <BridgeSessionScope session={session}>
          <ExecutionProvider>{children}</ExecutionProvider>
        </BridgeSessionScope>
      </ChartWorkspaceScope>
    </ErrorNotificationsProvider>
  );
}

/** One mounted producer beside the stores, the refs and the chart its commands act on. */
interface ProducerRig {
  readonly stores: OrderTicketStores;
  readonly bridgeStores: BridgeSessionStores;
  readonly workspace: ChartWorkspace;
  /** How many times the producer asked the chart to repaint its overlays. */
  readonly repaints: { count: number };
  /** The commands of the render that committed last. */
  actions(): TicketActions;
}

function renderProducerRig(): ProducerRig {
  const { workspace, session } = createTicketTree();
  const repaints = { count: 0 };
  workspace.chart.current = {
    refreshOverlays: () => {
      repaints.count += 1;
    },
  } as unknown as ChartController;
  const stores = createOrderTicketStores();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ProducerScope workspace={workspace} session={session}>
      {children}
    </ProducerScope>
  );
  const hook = renderHook(
    () =>
      useOrderTicketActionsProducer({
        stores,
        bridgeStores: session.stores,
        chart: workspace.chart,
        stagedOrderState: workspace.stagedOrderState,
        instrumentDigitsRef: workspace.instrumentDigitsRef,
        stagedActiveRef: workspace.stagedActiveRef,
      }),
    { wrapper },
  );
  return { stores, bridgeStores: session.stores, workspace, repaints, actions: () => hook.result.current };
}

/** Gives the bridge its symbol, one closed bar and a quote, and the chart the symbol's digits. */
function openMarket(rig: ProducerRig): void {
  act(() => {
    rig.bridgeStores.market.setState({
      instrument: INSTRUMENT,
      snapshot: marketSnapshotOf({ symbol: 'TEST', candles: [CANDLE], timeframe: undefined }),
    });
    rig.bridgeStores.quote.setState({ quote: QUOTE });
    rig.workspace.instrumentDigitsRef.current = INSTRUMENT.digits;
  });
}

afterEach(cleanup);

test('the producer returns every command of the pricing, draft, sizing and broker hooks', () => {
  const rig = renderProducerRig();

  expect(Object.keys(rig.actions()).sort()).toEqual(TICKET_COMMANDS);

  act(() => {
    rig.actions().toggleExit('sl', true);
  });
  expect(rig.stores.draft.getState().slOn).toBe(true);
});

test('the staging commands take the chart refs and the bridge stores they were handed', () => {
  const rig = renderProducerRig();
  openMarket(rig);

  act(() => {
    rig.actions().stageOrderDraft('buy');
  });
  expect(rig.stores.draft.getState().entry).toBe('1.085');
  expect(rig.stores.draft.getState().stagedOnChart).toBe(true);

  act(() => {
    rig.workspace.stagedOrderState.current.currentPrice = 1.086;
    rig.actions().clearStagedWidget();
  });
  expect(rig.workspace.stagedOrderState.current.currentPrice).toBeUndefined();
  expect(rig.repaints.count).toBe(1);
});

test('the side flip starts the draft it builds on its staging commands and reads the live quote', () => {
  const rig = renderProducerRig();
  openMarket(rig);
  act(() => {
    rig.stores.draft.setState({ slOn: true, stopLoss: '1.0800', tpOn: true, takeProfit: '1.0900' });
  });

  act(() => {
    rig.actions().stageFromQuote('buy');
  });

  const draft = rig.stores.draft.getState();
  expect(draft.riskSide).toBe('buy');
  expect(draft.priceReference).toBe('ask');
  expect(draft.entry).toBe('1.085');
  expect(draft.stagedOnChart).toBe(true);
  expect(draft.slOn).toBe(false);
  expect(draft.stopLoss).toBe('');
  expect(draft.tpOn).toBe(false);
  expect(draft.takeProfit).toBe('');
});

test('risk sizing enables the stop loss through the draft command the producer built', () => {
  const rig = renderProducerRig();
  act(() => {
    rig.stores.draft.setState({
      riskSide: 'buy',
      entry: '1.085',
      stopLoss: '1.080',
      unitsMode: 'money',
      stagedOnChart: true,
    });
  });

  act(() => {
    rig.actions().setRiskAmountFromInput('100');
  });

  const draft = rig.stores.draft.getState();
  expect(draft.riskAmount).toBe('100');
  expect(draft.slOn).toBe(true);
  expect(draft.stopLoss).toBe('1.080');
});
