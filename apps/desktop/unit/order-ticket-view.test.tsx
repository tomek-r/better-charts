// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { OrderTicketView } from '../src/features/order-ticket/OrderTicketView';
import type {
  OrderTicketBrokerStore,
  OrderTicketDraftStore,
  OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type { AccountSnapshot, OrderCheckResult } from '../src/shared/bridge/types';
import { ErrorNotifications } from '../src/shared/ui/notification/ErrorNotifications';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, orderCheckOf } from './helpers/tradingData';

const SYMBOL = 'EURUSD';

/** The account the bridge published: three decimals and percent thresholds, so a digit or unit slip shows. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'EUR',
  currencyDigits: 3,
  marginCallLevel: '50',
  stopOutLevel: '20',
  marginLevelsUnit: 'percent',
});

/** The accepted OrderCheck of the review stage: the draft of `REVIEW_DRAFT`, echoed in the account currency. */
const ACCEPTED_CHECK: OrderCheckResult = orderCheckOf({
  draftVersion: 3,
  draftId: 'draft-3',
  accountLogin: ACCOUNT.accountLogin,
  brokerServer: ACCOUNT.brokerServer,
  orderKind: 'market',
  volume: '0.10',
  checkPrice: '1.08510',
  stopLoss: null,
  takeProfit: null,
  timeInForce: 'gtc',
  limitPrice: null,
  marginAtFill: '500.5',
  freeMarginAfterFill: '9500.25',
  marginLevelAfterFill: '2000.5',
  marginRisk: 'ok',
});

/** The draft the review stage reads: a staged market Buy whose volume and entry `ACCEPTED_CHECK` echoes. */
const REVIEW_DRAFT: Partial<OrderTicketDraftStore> = {
  draftVersion: 3,
  ticketStage: 'review',
  riskSide: 'buy',
  orderKind: 'market',
  entry: '1.08500',
  orderVolume: '0.10',
  stagedOnChart: true,
  unitsMode: 'units',
};

interface TicketRig {
  /** The ticket stores of the mounted provider. */
  readonly stores: OrderTicketStores;
  /** The bridge session of the chart the ticket lives on. */
  readonly session: BridgeSession;
  /** The rendered page. */
  readonly container: HTMLElement;
}

/** The host each case runs against; drawing the ticket never reaches it. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the ticket view inside the providers the app mounts it in, on a workspace and session of its own. */
function mountTicket(): TicketRig {
  const tree = createTicketTree();
  const { container } = render(
    <>
      <OrderTicketView />
      <ErrorNotifications />
    </>,
    { wrapper: tree.Providers },
  );
  return { stores: tree.stores, session: tree.session, container };
}

/** A bridge that is connected, trading an open market on `SYMBOL` under `ACCOUNT`. */
function connectBridge(session: BridgeSession): void {
  session.stores.connection.setField('status', {
    state: 'connected',
    marketSession: { symbol: SYMBOL, isOpen: true, tradeMode: 4, serverTimeMs: 1_700_000_000_000 },
  });
  session.stores.market.setField('snapshot', { complete: true, candles: [], symbol: SYMBOL });
  session.stores.account.setField('account', ACCOUNT);
}

/** Puts the mounted ticket on the review stage, with the draft and broker fields a case varies. */
function stageReview(
  rig: TicketRig,
  draft: Partial<OrderTicketDraftStore> = {},
  broker: Partial<OrderTicketBrokerStore> = {},
): void {
  act(() => {
    connectBridge(rig.session);
    rig.stores.draft.setState({ ...REVIEW_DRAFT, ...draft });
    rig.stores.broker.setState(broker);
  });
}

/** One cell of the MT5 OrderCheck block: the bold value of the row its label names, or null when unshown. */
function checkCell(container: HTMLElement, label: string): string | null {
  const cells = [...container.querySelectorAll('.order-check-grid div')];
  const cell = cells.find((node) => node.querySelector('small')?.textContent === label);
  return cell?.querySelector('b')?.textContent ?? null;
}

/** The margin-call / stop-out note, its separator icon dropped and its runs of space collapsed to one. */
function marginNote(container: HTMLElement): string {
  const note = container.querySelector('.order-check-margin-note small')?.textContent ?? '';
  return note.replace(/\s+/g, ' ').trim();
}

/** The review head: the side, the order kind and the volume the send is waiting on. */
function reviewHead(container: HTMLElement): string {
  const head = container.querySelector('.ticket-review-head span')?.textContent ?? '';
  return head.replace(/\s+/g, ' ').trim();
}

/** The symbol the ticket header names. */
function headerSymbol(container: HTMLElement): string {
  return container.querySelector('.ticket-title strong')?.textContent ?? '';
}

test('the review shows the check figures the broker echoed and an enabled send', () => {
  const rig = mountTicket();
  stageReview(rig, {}, { orderCheck: ACCEPTED_CHECK });

  expect(screen.getByText('Review order').textContent).toBe('Review order');
  expect(reviewHead(rig.container)).toBe('Buy market 0.10');
  const send = screen.getByRole('button', { name: 'Send order' });
  expect(send.className).toBe('ticket-cta side-buy send');
  expect(send.hasAttribute('disabled')).toBe(false);
  expect(send.getAttribute('aria-busy')).toBe('false');
  expect(checkCell(rig.container, 'Used price')).toBe('1.08510');
  expect(checkCell(rig.container, 'Requested entry')).toBe('1.08500');
  expect(checkCell(rig.container, 'Units')).toBe('0.10');
  expect(checkCell(rig.container, 'Margin level after fill')).toBe('2000.50%');
});

test('the review formats the check money and the margin thresholds in the account currency', () => {
  const rig = mountTicket();
  stageReview(rig, {}, { orderCheck: ACCEPTED_CHECK });

  expect(checkCell(rig.container, 'Margin at fill')).toBe('500.500 EUR');
  expect(checkCell(rig.container, 'Free margin after fill')).toBe('9,500.250 EUR');
  expect(marginNote(rig.container)).toBe('Margin call 50% Stop out 20%');
});

test('the review reads the account fields safely while no account snapshot has landed', () => {
  const rig = mountTicket();
  stageReview(rig, {}, { orderCheck: ACCEPTED_CHECK });
  act(() => {
    rig.session.stores.account.setField('account', undefined);
  });

  expect(checkCell(rig.container, 'Margin at fill')).toBe('—');
  expect(checkCell(rig.container, 'Free margin after fill')).toBe('—');
  expect(marginNote(rig.container)).toBe('Margin call — Stop out —');
});

test('the review shows the ticket own levels until the check echoes them', () => {
  const rig = mountTicket();
  stageReview(rig, { slOn: true, stopLoss: '1.08000', tpOn: true, takeProfit: '1.09000' });

  expect(checkCell(rig.container, 'Used price')).toBe('—');
  expect(checkCell(rig.container, 'Requested entry')).toBe('1.08500');
  expect(checkCell(rig.container, 'Stop loss')).toBe('1.08000');
  expect(checkCell(rig.container, 'Take profit')).toBe('1.09000');
  expect(checkCell(rig.container, 'Units')).toBe('0.10');
});

/** The two ways a check in flight ends: still waiting for MT5, and answered with a failure. */
const CHECK_IN_FLIGHT_CASES: readonly {
  name: string;
  broker: Partial<OrderTicketBrokerStore>;
  label: string;
  busy: string;
}[] = [
  {
    name: 'while MT5 has not answered',
    broker: { orderCheckLoading: true },
    label: 'Checking with MT5…',
    busy: 'true',
  },
  {
    name: 'once the request itself failed',
    broker: { orderCheckLoading: true, orderCheckError: 'OrderCheck could not be requested.' },
    label: 'Send order',
    busy: 'false',
  },
];

for (const flight of CHECK_IN_FLIGHT_CASES) {
  test(`the send button reads ${flight.label} ${flight.name}`, () => {
    const rig = mountTicket();
    stageReview(rig, {}, flight.broker);

    const send = screen.getByRole('button', { name: flight.label });
    expect(send.getAttribute('aria-busy')).toBe(flight.busy);
  });
}

test('the send button reads Sending… while the submission of the buy is in flight', () => {
  const rig = mountTicket();
  stageReview(rig, {}, { orderCheck: ACCEPTED_CHECK, submittingSide: 'buy' });

  const send = screen.getByRole('button', { name: 'Sending…' });
  expect(send.className).toBe('ticket-cta side-buy send');
  expect(send.hasAttribute('disabled')).toBe(true);
  expect(send.getAttribute('aria-busy')).toBe('true');
});

test('the blocked reason stays hidden while a submit failure already explains the stop', () => {
  const rig = mountTicket();
  stageReview(
    rig,
    { orderVolume: '' },
    { orderCheck: ACCEPTED_CHECK, submitStatus: { kind: 'error', text: 'Order not sent.' } },
  );

  expect(screen.queryByText('Volume is required.')).toBeNull();

  act(() => {
    rig.stores.broker.setField('submitStatus', undefined);
  });
  expect(screen.getByText('Volume is required.').textContent).toBe('Volume is required.');
});

test('the ticket starts in the editor and swaps to the review once the draft reaches it', () => {
  const rig = mountTicket();

  expect(screen.getByRole('button', { name: 'Start creating order' }).textContent).toBe('Start creating order');
  expect(screen.queryByText('Review order')).toBeNull();

  act(() => {
    rig.stores.draft.setField('ticketStage', 'review');
  });

  expect(screen.getByText('Review order').textContent).toBe('Review order');
  expect(screen.queryByRole('button', { name: 'Start creating order' })).toBeNull();
});

test('the header names the charted symbol and an em dash before one lands', () => {
  const rig = mountTicket();

  expect(headerSymbol(rig.container)).toBe('—');

  act(() => {
    rig.session.stores.market.setField('snapshot', { complete: true, candles: [], symbol: SYMBOL });
  });
  expect(headerSymbol(rig.container)).toBe(SYMBOL);
});
