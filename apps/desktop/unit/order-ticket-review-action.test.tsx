// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { setOneClickTrading } from '../src/features/execution/oneClickTrading';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketReviewAction } from '../src/features/order-ticket/review/OrderTicketReviewAction';
import type { AccountSnapshot, BrokerSymbol, RiskSide } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, testSymbolOf } from './helpers/tradingData';

/** The connected account a ready ticket checks against. */
const REVIEW_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});

/** The instrument TEST sizes the ready volume 0.10 as ten whole steps inside 0.01–100. */
const REVIEW_INSTRUMENT: BrokerSymbol = testSymbolOf({ stopsLevel: 10 });

/** The ticket state one CTA render starts from. */
interface ReviewState {
  readonly oneClick: boolean;
  readonly side: RiskSide;
  /** Whether the bridge and draft make the ticket checkable, so the CTA is enabled. */
  readonly ready: boolean;
  readonly checking: boolean;
  readonly submitting: boolean;
}

/** The mounted ticket: its bridge session and the stores its provider created. */
interface ReviewRig {
  readonly session: BridgeSession;
  readonly stores: OrderTicketStores;
}

/** One CTA draw: the state under test and the text and attributes the current code gives it. */
interface CtaCase {
  readonly name: string;
  readonly state: ReviewState;
  readonly label: string;
  readonly disabled: boolean;
  readonly busy: 'true' | 'false';
  readonly className: string;
}

/** Both sides of every condition the CTA reads, hand-computed from the component. */
const CTA_CASES: readonly CtaCase[] = [
  {
    name: 'a ready ticket with one-click off',
    state: { oneClick: false, side: 'buy', ready: true, checking: false, submitting: false },
    label: 'Start creating order',
    disabled: false,
    busy: 'false',
    className: 'ticket-cta side-buy',
  },
  {
    name: 'one-click off while MT5 checks the order',
    state: { oneClick: false, side: 'buy', ready: true, checking: true, submitting: false },
    label: 'Checking with MT5…',
    disabled: true,
    busy: 'true',
    className: 'ticket-cta side-buy',
  },
  {
    name: 'one-click off while its own order submits',
    state: { oneClick: false, side: 'sell', ready: true, checking: false, submitting: true },
    label: 'Start creating order',
    disabled: false,
    busy: 'false',
    className: 'ticket-cta side-sell',
  },
  {
    name: 'one-click off checking a ticket that cannot check',
    state: { oneClick: false, side: 'sell', ready: false, checking: true, submitting: true },
    label: 'Checking with MT5…',
    disabled: true,
    busy: 'true',
    className: 'ticket-cta side-sell',
  },
  {
    name: 'a blocked ticket with no side and one-click off',
    state: { oneClick: false, side: '', ready: false, checking: false, submitting: false },
    label: 'Start creating order',
    disabled: true,
    busy: 'false',
    className: 'ticket-cta side-',
  },
  {
    name: 'one-click on a ready Buy',
    state: { oneClick: true, side: 'buy', ready: true, checking: false, submitting: false },
    label: 'Buy',
    disabled: false,
    busy: 'false',
    className: 'ticket-cta side-buy',
  },
  {
    name: 'one-click on a ready Sell',
    state: { oneClick: true, side: 'sell', ready: true, checking: false, submitting: false },
    label: 'Sell',
    disabled: false,
    busy: 'false',
    className: 'ticket-cta side-sell',
  },
  {
    name: 'one-click with no side staged',
    state: { oneClick: true, side: '', ready: true, checking: false, submitting: false },
    label: 'Buy / Sell',
    disabled: false,
    busy: 'false',
    className: 'ticket-cta side-',
  },
  {
    name: 'one-click while MT5 checks the order',
    state: { oneClick: true, side: 'buy', ready: true, checking: true, submitting: false },
    label: 'Checking with MT5…',
    disabled: true,
    busy: 'true',
    className: 'ticket-cta side-buy',
  },
  {
    name: 'one-click while its order sends',
    state: { oneClick: true, side: 'buy', ready: true, checking: false, submitting: true },
    label: 'Sending…',
    disabled: true,
    busy: 'true',
    className: 'ticket-cta side-buy',
  },
  {
    name: 'one-click sending while MT5 still checks',
    state: { oneClick: true, side: 'sell', ready: true, checking: true, submitting: true },
    label: 'Sending…',
    disabled: true,
    busy: 'true',
    className: 'ticket-cta side-sell',
  },
  {
    name: 'one-click on a ticket that cannot check',
    state: { oneClick: true, side: 'sell', ready: false, checking: false, submitting: false },
    label: 'Sell',
    disabled: true,
    busy: 'false',
    className: 'ticket-cta side-sell',
  },
];

/** The host each case runs against; one-click off is the CTA's starting state. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
  setOneClickTrading(false);
});

afterEach(() => {
  cleanup();
  setOneClickTrading(false);
  host.restore();
});

/** Writes the bridge and ticket stores the subscription in the provider hands the CTA. */
function applyReviewState(rig: ReviewRig, state: ReviewState): void {
  const { session, stores } = rig;
  if (state.ready) {
    session.setStatus({ state: 'connected' });
    session.setAccount(REVIEW_ACCOUNT);
    session.setInstrument(REVIEW_INSTRUMENT);
    session.setSnapshot({ symbol: 'TEST', complete: false, candles: [] });
  }
  stores.draft.setState({ riskSide: state.side, stagedOnChart: true, entry: '100', orderVolume: '0.10' });
  stores.broker.setState({
    orderCheckLoading: state.checking,
    submittingSide: state.submitting ? 'buy' : undefined,
  });
}

/** Mounts the ticket the app wraps the CTA in, wired to the state under test. */
function openReview(state: ReviewState): ReviewRig {
  setOneClickTrading(state.oneClick);
  const tree = createTicketTree();
  render(<OrderTicketReviewAction />, { wrapper: tree.Providers });
  const rig: ReviewRig = { session: tree.session, stores: tree.stores };
  act(() => {
    applyReviewState(rig, state);
  });
  return rig;
}

for (const cta of CTA_CASES) {
  test(`the review CTA renders ${cta.name}`, () => {
    openReview(cta.state);

    const button = screen.getByRole<HTMLButtonElement>('button');

    expect(button.textContent).toBe(cta.label);
    expect(button.disabled).toBe(cta.disabled);
    expect(button.getAttribute('aria-busy')).toBe(cta.busy);
    expect(button.className).toBe(cta.className);
  });
}

test('a press with one-click off moves the ticket to review and asks MT5 to check it', async () => {
  host.replies.request_order_check = () => undefined;
  const rig = openReview({ oneClick: false, side: 'buy', ready: true, checking: false, submitting: false });

  await act(async () => {
    fireEvent.click(screen.getByRole('button'));
  });

  expect(rig.stores.draft.getState().ticketStage).toBe('review');
  expect(rig.stores.broker.getState().submitStatus).toBeUndefined();
  expect(host.calls.map((sent) => sent.command)).toEqual(['request_order_check']);
});

test('a press with one-click on arms one-click instead of opening the review', () => {
  const rig = openReview({ oneClick: true, side: 'buy', ready: true, checking: false, submitting: false });

  act(() => {
    fireEvent.click(screen.getByRole('button'));
  });

  expect(rig.stores.draft.getState().ticketStage).toBe('edit');
  // The queue is unknown to this harness, so the one-click gate holds the order and tells the trader.
  expect(rig.stores.broker.getState().submitStatus).toEqual({
    kind: 'error',
    text: 'Order not sent — another command is already in flight.',
  });
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
  expect(host.calls).toEqual([]);
});
