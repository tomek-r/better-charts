// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, expect, test } from 'vitest';
import { useStore } from 'zustand';
import { OrderTicketView } from '../src/features/order-ticket/OrderTicketView';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf } from './helpers/tradingData';

/** An account snapshot that names its currency and carries percent margin thresholds. */
const PERCENT_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '900001',
  brokerServer: 'Fixture Broker',
  balance: '2500.00',
  equity: '2600.00',
  margin: '100.00',
  freeMargin: '2500.00',
  marginLevel: '2600.00',
  leverage: 30,
  marginCallLevel: '40',
  stopOutLevel: '20',
  marginLevelsUnit: 'percent',
});

/** A snapshot that reached the store without the currency its type requires, while its thresholds did arrive. */
const CURRENCY_LESS_ACCOUNT = {
  ...PERCENT_ACCOUNT,
  currency: undefined,
  marginCallLevel: '50',
  stopOutLevel: '25',
} as unknown as AccountSnapshot;

interface ReviewAccountCase {
  readonly account: AccountSnapshot | undefined;
  readonly label: string;
  readonly marginNote: string;
  readonly renderedNote: string;
}

const REVIEW_ACCOUNT_CASES: readonly ReviewAccountCase[] = [
  {
    account: undefined,
    label: 'no account yet',
    marginNote: 'Margin call — Stop out —',
    renderedNote: 'Margin call —  Stop out —',
  },
  {
    account: CURRENCY_LESS_ACCOUNT,
    label: 'an account whose snapshot has no currency',
    marginNote: 'Margin call — Stop out —',
    renderedNote: 'Margin call —  Stop out —',
  },
  {
    account: PERCENT_ACCOUNT,
    label: 'an account with percent thresholds',
    marginNote: 'Margin call 40% Stop out 20%',
    renderedNote: 'Margin call 40%  Stop out 20%',
  },
];

let host: TauriHost | undefined;

afterEach(() => {
  cleanup();
  host?.restore();
  host = undefined;
});

/** Opens the review stage, the stage that reads the account snapshot. */
function ReviewTicket() {
  const stores = useOrderTicketStores();
  const stage = useStore(stores.draft, (state) => state.ticketStage);
  useEffect(() => {
    stores.setters.draft.setTicketStage('review');
  }, [stores]);
  return stage === 'review' ? <OrderTicketView /> : null;
}

function renderReview(account: AccountSnapshot | undefined): void {
  host = createTauriHost();
  const tree = createTicketTree();
  tree.session.stores.account.setters.setAccount(account);
  tree.session.stores.market.setters.setSnapshot({ symbol: 'EURUSD', timeframe: 'H1', complete: true, candles: [] });
  render(<ReviewTicket />, { wrapper: tree.Providers });
}

for (const reviewCase of REVIEW_ACCOUNT_CASES) {
  test(`the review shows ${reviewCase.marginNote} for ${reviewCase.label}`, () => {
    renderReview(reviewCase.account);

    const marginNote = screen.getByText(reviewCase.marginNote);
    // Separated puts one space on each side of its separator icon.
    expect(marginNote.textContent).toBe(reviewCase.renderedNote);
  });
}
