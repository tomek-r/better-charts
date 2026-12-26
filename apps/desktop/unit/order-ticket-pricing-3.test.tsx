// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import { renderPricingTicket, type PricingTicket } from './helpers/pricingTicket';
import { quoteOf, testSymbolOf } from './helpers/tradingData';

/** The one symbol the ticket prices: a tenth of a unit per tick, so a twentieth off is not tick-aligned. */
const INSTRUMENT = testSymbolOf({ tickSize: '0.1', pointSize: '0.1' });

/** The live quote the ticket prices against; its presence alone enables the offset price reference. */
const QUOTE = quoteOf('TEST', '1.1', '1.2');

/** The swap's tooltip while an absolute price is shown: pressing it enters an offset from the reference. */
const OFFSET_LABEL = 'Enter price as an offset from the reference';

/** The swap's tooltip while an offset is shown: pressing it enters an absolute price. */
const ABSOLUTE_LABEL = 'Enter an absolute price';

/** The notice the ticket raises while a stop limit order carries no limit price. */
const STOP_LIMIT_REQUIRED = 'Stop_limit requires limit price — enter the resting limit price after the trigger.';

/** The hint a limit price off the instrument's tick grid raises. */
const MISALIGNED_HINT = 'Limit price is not tick-aligned (step 0.1).';

/** The box observer the reference list builds; the simulated page lays nothing out, so it observes nothing. */
class PageResizeObserver {
  observe = (): void => undefined;
  disconnect = (): void => undefined;
}

// The simulated page implements neither the observer nor scrolling into view, and the price reference list
// reads both the moment it opens.
vi.stubGlobal('ResizeObserver', PageResizeObserver);
Element.prototype.scrollIntoView = () => undefined;

afterEach(cleanup);

/** The element a query found; a missing one fails the case with what it looked for. */
function found<T>(element: T | null, what: string): T {
  if (element === null) {
    throw new Error(`the pricing screen rendered no ${what}`);
  }
  return element;
}

/** The button the accessible name points at, typed so its disabled state can be read. */
function buttonNamed(name: string): HTMLButtonElement {
  const button = screen.getByRole('button', { name });
  if (button instanceof HTMLButtonElement) {
    return button;
  }
  throw new Error(`${name} is not a button`);
}

/** The input the accessible label points at, typed so its placeholder can be read. */
function inputLabelled(label: string): HTMLInputElement {
  const input = screen.getByLabelText(label);
  if (input instanceof HTMLInputElement) {
    return input;
  }
  throw new Error(`${label} is not an input`);
}

/** Mounts the pricing screen in the ticket the app mounts it in, over the live quote of the one symbol. */
function renderPricing(): PricingTicket {
  return renderPricingTicket({ instrument: INSTRUMENT, quote: QUOTE });
}

/** What the pricing screen shows for one ticket state; every value is hand-computed from the component. */
interface PricingCase {
  readonly name: string;
  readonly draft: Pick<OrderTicketDraftStore, 'orderKind' | 'priceMode' | 'limitPrice'>;
  readonly rowClass: string;
  readonly rowLabel: string;
  readonly priceInput: string;
  readonly placeholder: string;
  readonly unit: string;
  readonly swapLabel: string;
  readonly referenceDisabled: boolean;
  readonly limitRow: boolean;
  readonly notices: readonly string[];
  readonly hints: readonly string[];
}

const PRICING_CASES: readonly PricingCase[] = [
  {
    name: 'a market order',
    draft: { orderKind: 'market', priceMode: 'offset', limitPrice: '' },
    rowClass: 'ticket-row disabled',
    rowLabel: 'Price offset',
    priceInput: 'Order price',
    placeholder: 'Price',
    unit: 'price',
    swapLabel: OFFSET_LABEL,
    referenceDisabled: true,
    limitRow: false,
    notices: [],
    hints: [],
  },
  {
    name: 'a limit order in offset mode',
    draft: { orderKind: 'limit', priceMode: 'offset', limitPrice: '' },
    rowClass: 'ticket-row',
    rowLabel: 'Price offset',
    priceInput: 'Price offset in ticks',
    placeholder: 'Ticks',
    unit: 'ticks',
    swapLabel: ABSOLUTE_LABEL,
    referenceDisabled: false,
    limitRow: false,
    notices: [],
    hints: [],
  },
  {
    name: 'a stop limit order whose limit price is off the tick grid',
    draft: { orderKind: 'stop_limit', priceMode: 'offset', limitPrice: '1.25' },
    rowClass: 'ticket-row',
    rowLabel: 'Trigger price',
    priceInput: 'Price offset in ticks',
    placeholder: 'Ticks',
    unit: 'ticks',
    swapLabel: ABSOLUTE_LABEL,
    referenceDisabled: false,
    limitRow: true,
    notices: [],
    hints: [MISALIGNED_HINT],
  },
  {
    name: 'a stop limit order with no limit price',
    draft: { orderKind: 'stop_limit', priceMode: 'offset', limitPrice: '' },
    rowClass: 'ticket-row',
    rowLabel: 'Trigger price',
    priceInput: 'Price offset in ticks',
    placeholder: 'Ticks',
    unit: 'ticks',
    swapLabel: ABSOLUTE_LABEL,
    referenceDisabled: false,
    limitRow: true,
    notices: [STOP_LIMIT_REQUIRED],
    hints: [],
  },
];

for (const pricing of PRICING_CASES) {
  test(`the pricing screen of ${pricing.name}`, () => {
    const { stores, container } = renderPricing();
    act(() => {
      stores.draft.setState(pricing.draft);
    });

    const row = found(container.querySelector('.ticket-row'), 'price row');
    expect(row.className, 'price row class').toBe(pricing.rowClass);
    const label = found(row.querySelector('.ticket-row-label'), 'price row label');
    expect(label.textContent, 'row label').toBe(pricing.rowLabel);
    expect(inputLabelled(pricing.priceInput).placeholder, 'price placeholder').toBe(pricing.placeholder);
    const unit = found(row.querySelector('.ticket-unit'), 'price unit');
    expect(unit.textContent, 'price unit').toBe(pricing.unit);
    const swap = found(row.querySelector('button.ticket-swap'), 'swap button');
    expect(swap.getAttribute('aria-label'), 'swap label').toBe(pricing.swapLabel);
    expect(buttonNamed('Price reference').disabled, 'price reference disabled').toBe(pricing.referenceDisabled);
    expect(screen.queryByLabelText('Limit price') !== null, 'limit price row').toBe(pricing.limitRow);
    const notices = screen.queryAllByRole('alert').map((alert) => alert.textContent);
    expect(notices, 'notices').toEqual(pricing.notices);
    const hints = Array.from(container.querySelectorAll('.ticket-hint')).map((hint) => hint.textContent);
    expect(hints, 'hints').toEqual(pricing.hints);
  });
}

test('picking a price reference stores it on the draft and shows it', () => {
  const { stores } = renderPricing();
  act(() => {
    stores.draft.setState({ orderKind: 'limit', priceMode: 'offset' });
  });
  const reference = buttonNamed('Price reference');
  expect(reference.textContent, 'shown reference').toBe('Ask');

  fireEvent.click(reference);
  fireEvent.click(screen.getByRole('option', { name: 'Bid' }));

  expect(stores.draft.getState().priceReference, 'stored reference').toBe('bid');
  expect(reference.textContent, 'shown reference').toBe('Bid');
});
