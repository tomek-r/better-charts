// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { memo, useEffect, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotifications } from '../src/shared/ui/notification/ErrorNotifications';
import { createTicketTree, type TicketTree } from './helpers/ticketTree';
import { candleOf, quoteOf, testSymbolOf } from './helpers/tradingData';

/** The symbol metadata the bridge publishes for the ticket's instrument: four digits on a ten-point tick. */
const INSTRUMENT = testSymbolOf({
  digits: 4,
  tickSize: '0.0001',
  pointSize: '0.0001',
  volumeMin: '0.10',
  volumeMax: '100.00',
  fillingMode: 1,
  orderMode: 1,
  tradeExecution: 2,
  tradeMode: 4,
});

/** The forming bar of the symbol: a draft landed on the chart needs a bar to land on. */
const CANDLE = candleOf({
  open: '1.0850',
  high: '1.0860',
  low: '1.0840',
  close: '1.0850',
  tickVolume: 12,
  spread: 15,
  realVolume: 6,
});

/** A live quote of the symbol, whose last price the bid carried. */
function liveQuoteOf(bid: string, ask: string): QuoteSnapshot {
  return quoteOf('TEST', bid, ask, { volume: 1, volumeReal: '1' });
}

/** The ticket tree a case mounts, with the consumer below its providers. */
interface TicketRig extends Pick<TicketTree, 'workspace' | 'session'> {
  /** The consumer below the ticket: its result carries the context of the render that committed last. */
  readonly hook: TicketHook;
}

/** What the consumer below the ticket read from the context in the render that committed last. */
interface TicketRead {
  readonly revision: number;
  readonly stores: OrderTicketStores;
  readonly actions: TicketActions;
  readonly draft: OrderTicketDraftStore;
}

/** The consumer mounted under the ticket: re-rendering it re-renders the provider around it. */
interface TicketHook {
  readonly result: { readonly current: TicketRead };
  rerender(props: { revision: number }): void;
}

afterEach(cleanup);

function renderTicketRig(content?: ReactNode): TicketRig {
  const tree = createTicketTree();
  return { workspace: tree.workspace, session: tree.session, hook: renderTicketConsumer(tree, content) };
}

/** Mounts a consumer of the ticket context beside the notices the provider shows, so both are observable. */
function renderTicketConsumer(tree: TicketTree, content: ReactNode): TicketHook {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <tree.Providers>
      <ErrorNotifications />
      {content}
      {children}
    </tree.Providers>
  );
  return renderHook(
    (props: { revision: number }) => {
      const stores = useOrderTicketStores();
      const actions = useOrderTicketActions();
      return { revision: props.revision, stores, actions, draft: stores.draft.getState() };
    },
    { wrapper, initialProps: { revision: 0 } },
  );
}

/** Puts the test instrument and a live quote of 100.4975 / 100.5000 on the bridge in one commit, then writes the draft. */
function arrangeQuotedDraft(
  session: TicketRig['session'],
  hook: TicketHook,
  draft: Partial<OrderTicketDraftStore>,
): void {
  act(() => {
    session.stores.market.setState({ instrument: INSTRUMENT });
    session.stores.quote.setState({ quote: liveQuoteOf('100.4975', '100.5000') });
    hook.result.current.stores.draft.setState(draft);
  });
}

/** A memoised consumer of the ticket context: it renders again only when the context value it reads changes. */
const TicketContextConsumer = memo(function TicketContextConsumer({ onRender }: { onRender: () => void }) {
  useOrderTicketStores();
  useEffect(() => {
    onRender();
  });
  return null;
});

test('the provider renders the children it is handed', () => {
  const tree = createTicketTree();

  render(
    <tree.Providers>
      <p>Order ticket panel</p>
    </tree.Providers>,
  );

  expect(screen.getByText('Order ticket panel').tagName).toBe('P');
});

test('the ticket hooks read the stores and the actions the provider created', () => {
  const { hook } = renderTicketRig();

  expect(hook.result.current.draft.orderKind).toBe('market');
  expect(hook.result.current.draft.equityAllocationPercent).toBe('100');

  act(() => {
    hook.result.current.actions.toggleExit('sl', true);
  });

  // The action came from the context and wrote to the stores the context hands out: one pair, not two.
  expect(hook.result.current.stores.draft.getState().slOn).toBe(true);
});

test('a memoised consumer of the ticket context renders once while the provider re-renders', () => {
  const renders = { count: 0 };
  const registerRender = () => {
    renders.count += 1;
  };
  const { hook } = renderTicketRig(<TicketContextConsumer onRender={registerRender} />);

  hook.rerender({ revision: 1 });

  // The context value kept its identity, so the memoised consumer was not rendered again.
  expect(renders.count).toBe(1);
});

test('the provider hands its stores, the bridge session and the chart refs to the ticket actions', () => {
  const { hook, workspace, session } = renderTicketRig();
  workspace.instrumentDigitsRef.current = 1;
  workspace.stagedOrderState.current.currentPrice = 1.085;
  act(() => {
    session.stores.market.setState({ instrument: INSTRUMENT, latestCandle: CANDLE });
    session.stores.quote.setState({ quote: liveQuoteOf('1.0840', '1.0855') });
  });

  act(() => {
    hook.result.current.actions.stageOrderDraft('buy', true);
  });

  // The quote's ask (1.0855) at the chart's one-digit precision rather than the instrument's four.
  expect(hook.result.current.stores.draft.getState().entry).toBe('1.1');
  expect(hook.result.current.stores.draft.getState().stagedOnChart).toBe(true);

  workspace.stagedActiveRef.current = true;
  act(() => {
    hook.result.current.actions.unstageOrderDraft();
  });

  // The staged widget the ref points at was cleared, and the staged flag opened the draft's levels up.
  expect(workspace.stagedOrderState.current.currentPrice).toBeUndefined();
  expect(hook.result.current.stores.draft.getState().entry).toBe('');
  expect(hook.result.current.stores.draft.getState().stagedOnChart).toBe(false);
});

test('the provider shows the broker notices its stores raise, in the order the broker wrote them', () => {
  const { hook } = renderTicketRig();

  act(() => {
    hook.result.current.stores.broker.setState({
      riskError: 'Risk preview failed.',
      orderCheckError: 'OrderCheck failed.',
      submitStatus: { kind: 'error', text: 'Order not sent.' },
    });
  });

  const alerts = screen.getAllByRole('alert');
  expect(alerts.map((alert) => alert.textContent)).toEqual([
    'Risk preview failed.',
    'OrderCheck failed.',
    'Order not sent.',
  ]);
});

test('the provider keeps the offset entry in step with the live quote while the ticket edits', () => {
  const { hook, session } = renderTicketRig();
  const draft = () => hook.result.current.stores.draft.getState();

  arrangeQuotedDraft(session, hook, {
    orderKind: 'limit',
    ticketStage: 'edit',
    priceMode: 'offset',
    priceReference: 'ask',
    priceOffset: '25',
  });

  // The ask's 1005000 ticks plus the 25-tick offset, at the instrument's four digits.
  expect(draft().entry).toBe('100.5025');

  act(() => {
    session.stores.quote.setState({ quote: liveQuoteOf('100.4975', '100.5100') });
  });

  expect(draft().entry).toBe('100.5125');
});

test('the provider leaves the entry alone while the ticket is not editing an offset order', () => {
  const { hook, session } = renderTicketRig();

  arrangeQuotedDraft(session, hook, {
    orderKind: 'limit',
    ticketStage: 'review',
    priceMode: 'offset',
    priceOffset: '25',
    entry: '100.10',
  });

  expect(hook.result.current.stores.draft.getState().entry).toBe('100.10');
});
