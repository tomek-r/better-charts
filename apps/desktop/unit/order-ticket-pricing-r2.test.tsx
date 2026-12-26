// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { BrokerSymbol, OrderKind } from '../src/shared/bridge/types';
import { renderPricingTicket } from './helpers/pricingTicket';
import { testSymbolOf } from './helpers/tradingData';

/** The one symbol the ticket prices: a tenth of a unit per tick, so a quarter is off its tick grid. */
const INSTRUMENT = testSymbolOf({ tickSize: '0.1', pointSize: '0.1' });

/** The hint a stop limit price off the grid raises, quoting the broker's own step text. */
const MISALIGNED_HINT = 'Limit price is not tick-aligned (step 0.1).';

/** The notice the ticket raises while a stop limit order carries no limit price. */
const STOP_LIMIT_REQUIRED = 'Stop_limit requires limit price — enter the resting limit price after the trigger.';

afterEach(cleanup);

/** Mounts the pricing screen in the ticket the app mounts it in, over the instrument given or none. */
function renderPricing(instrument: BrokerSymbol | undefined): OrderTicketStores {
  return renderPricingTicket({ instrument }).stores;
}

/** One absolute-price ticket: only a market order has no price to type, so its input is locked. */
interface AbsolutePriceCase {
  readonly name: string;
  readonly orderKind: OrderKind;
  readonly disabled: boolean;
}

const ABSOLUTE_PRICE_CASES: readonly AbsolutePriceCase[] = [
  { name: 'a market order locks the order price input', orderKind: 'market', disabled: true },
  { name: 'a limit order types the order price input', orderKind: 'limit', disabled: false },
];

for (const absolutePrice of ABSOLUTE_PRICE_CASES) {
  test(absolutePrice.name, () => {
    const stores = renderPricing(INSTRUMENT);
    act(() => {
      stores.draft.setState({ orderKind: absolutePrice.orderKind, priceMode: 'absolute' });
    });
    const orderPrice = screen.getByLabelText('Order price');

    expect(orderPrice.hasAttribute('disabled'), 'order price disabled').toBe(absolutePrice.disabled);
  });
}

/** One ticket with a limit price in the draft: what the ticket says about it, on which instrument. */
interface LimitPriceCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly draft: Pick<OrderTicketDraftStore, 'orderKind' | 'priceMode' | 'limitPrice'>;
  readonly hints: readonly string[];
  readonly notices: readonly string[];
}

const LIMIT_PRICE_CASES: readonly LimitPriceCase[] = [
  {
    name: 'a stop limit price off the tick grid names the step it misses',
    instrument: INSTRUMENT,
    draft: { orderKind: 'stop_limit', priceMode: 'absolute', limitPrice: '1.25' },
    hints: [MISALIGNED_HINT],
    notices: [],
  },
  {
    name: 'a stop limit price padded with spaces still misses the tick grid',
    instrument: INSTRUMENT,
    draft: { orderKind: 'stop_limit', priceMode: 'absolute', limitPrice: ' 1.25 ' },
    hints: [MISALIGNED_HINT],
    notices: [],
  },
  {
    name: 'a stop limit price on the tick grid shows no hint',
    instrument: INSTRUMENT,
    draft: { orderKind: 'stop_limit', priceMode: 'absolute', limitPrice: '1.2' },
    hints: [],
    notices: [],
  },
  {
    name: 'a stop limit order with no limit price asks for one and shows no hint',
    instrument: INSTRUMENT,
    draft: { orderKind: 'stop_limit', priceMode: 'absolute', limitPrice: '' },
    hints: [],
    notices: [STOP_LIMIT_REQUIRED],
  },
  {
    name: 'a limit order keeps a misaligned limit price to itself',
    instrument: INSTRUMENT,
    draft: { orderKind: 'limit', priceMode: 'absolute', limitPrice: '1.25' },
    hints: [],
    notices: [],
  },
  {
    name: 'a limit order with no limit price needs none',
    instrument: INSTRUMENT,
    draft: { orderKind: 'limit', priceMode: 'absolute', limitPrice: '' },
    hints: [],
    notices: [],
  },
  {
    name: 'a ticket whose instrument is unknown shows no hint',
    instrument: undefined,
    draft: { orderKind: 'stop_limit', priceMode: 'absolute', limitPrice: '1.25' },
    hints: [],
    notices: [],
  },
];

for (const limitPrice of LIMIT_PRICE_CASES) {
  test(limitPrice.name, () => {
    const stores = renderPricing(limitPrice.instrument);
    act(() => {
      stores.draft.setState(limitPrice.draft);
    });
    const hints = Array.from(document.body.querySelectorAll('.ticket-hint'), (hint) => hint.textContent);
    const notices = screen.queryAllByRole('alert').map((alert) => alert.textContent);

    expect(hints, 'hints').toEqual(limitPrice.hints);
    expect(notices, 'notices').toEqual(limitPrice.notices);
  });
}
