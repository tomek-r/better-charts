// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { OrderKind } from '../src/shared/bridge/types';
import { renderPricingTicket, type PricingTicket } from './helpers/pricingTicket';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { quoteOf, testSymbolOf } from './helpers/tradingData';

/** A two-digit instrument of known tick, so an offset on this ticket always converts to a price. */
const TEST_INSTRUMENT = testSymbolOf();

/** The live quote the ticket sees once one has arrived; its bid and ask are prices the reference reads. */
const LIVE_QUOTE = quoteOf('TEST', '1.0846', '1.0850', { last: '1.0848', volume: 10 });

/** The swap button of one ticket: what it explains, and whether the swap can be pressed. */
interface SwapCase {
  /** The expectation, as the name of the test that pins it. */
  readonly name: string;
  readonly orderKind: OrderKind;
  readonly priceMode: 'offset' | 'absolute';
  readonly hasQuote: boolean;
  readonly title: string;
  readonly disabled: boolean;
}

const SWAP_CASES: readonly SwapCase[] = [
  {
    name: 'an offset ticket is told the swap enters an absolute price',
    orderKind: 'limit',
    priceMode: 'offset',
    hasQuote: true,
    title: 'Enter an absolute price',
    disabled: false,
  },
  {
    name: 'a market ticket is told it follows the quote and cannot swap',
    orderKind: 'market',
    priceMode: 'absolute',
    hasQuote: true,
    title: 'Market orders follow the quote — no offset',
    disabled: true,
  },
  {
    name: 'an absolute ticket is told the swap needs a live quote',
    orderKind: 'limit',
    priceMode: 'absolute',
    hasQuote: false,
    title: 'Offset needs a live quote',
    disabled: true,
  },
];

/** The host each case runs against; the pricing controls alone send it nothing. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the pricing controls inside the ticket they belong to, on a chart of their own. */
function renderPricing(): PricingTicket {
  return renderPricingTicket({ instrument: TEST_INSTRUMENT });
}

test('the order price input keeps spellcheck off and writes what is typed into the draft', () => {
  const rig = renderPricing();
  act(() => {
    rig.stores.draft.setState({ orderKind: 'limit', priceMode: 'absolute' });
  });
  const input = screen.getByLabelText('Order price') as HTMLInputElement;

  expect(input.getAttribute('spellcheck')).toBe('false');

  fireEvent.change(input, { target: { value: '1.25' } });

  expect(rig.stores.draft.getState().entry).toBe('1.25');
  expect((screen.getByLabelText('Order price') as HTMLInputElement).value).toBe('1.25');
});

for (const swapCase of SWAP_CASES) {
  test(swapCase.name, () => {
    const rig = renderPricing();
    act(() => {
      rig.session.setQuote(swapCase.hasQuote ? LIVE_QUOTE : undefined);
      rig.stores.draft.setState({ orderKind: swapCase.orderKind, priceMode: swapCase.priceMode });
    });
    const swap = screen.getByText('⇄');

    expect(swap.getAttribute('title')).toBe(swapCase.title);
    expect(swap.hasAttribute('disabled')).toBe(swapCase.disabled);
  });
}
