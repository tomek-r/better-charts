// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketQuotes } from '../src/features/order-ticket/quotes/OrderTicketQuotes';
import type { BrokerSymbol, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { createTicketTree } from './helpers/ticketTree';
import { brokerSymbolOf, quoteOf } from './helpers/tradingData';

afterEach(cleanup);

const POINT_SIZE = '0.01';

const INSTRUMENT: BrokerSymbol = brokerSymbolOf({
  description: 'Euro / US Dollar',
  digits: 2,
  tickSize: '0.01',
  pointSize: POINT_SIZE,
  volumeMax: '100',
  fillingMode: 0,
  orderMode: 0,
  tradeExecution: 0,
  tradeMode: 0,
  tickValueProfit: undefined,
  tickValueLoss: undefined,
  tickValueCurrency: undefined,
});

const QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.20', '1.25', { last: '1.22', volume: 10 });

const RAW_SPREAD_TITLE = 'Instrument point size unknown — raw price spread';
const POINT_SPREAD_TITLE = '5 pts, 0.05 price units';

type QuoteCase = readonly [string, BrokerSymbol | undefined, QuoteSnapshot | undefined, string, string, string, string];

/** Name, instrument, quote, bid text, ask text, spread text and spread title hand-computed from the source. */
const QUOTE_CASES: readonly QuoteCase[] = [
  ['a known point size', INSTRUMENT, QUOTE, '1.20', '1.25', '0.05', POINT_SPREAD_TITLE],
  ['no instrument point size', undefined, QUOTE, '1.20', '1.25', '0.05', RAW_SPREAD_TITLE],
  ['no quote', INSTRUMENT, undefined, '—', '—', '—', RAW_SPREAD_TITLE],
];

interface SideAppearance {
  readonly sellClass: string;
  readonly buyClass: string;
  readonly sellPressed: string;
  readonly buyPressed: string;
}

function expectedAppearance(sellActive: boolean, buyActive: boolean): SideAppearance {
  return {
    sellClass: sellActive ? 'ticket-quote-side sell active' : 'ticket-quote-side sell',
    buyClass: buyActive ? 'ticket-quote-side buy active' : 'ticket-quote-side buy',
    sellPressed: sellActive ? 'true' : 'false',
    buyPressed: buyActive ? 'true' : 'false',
  };
}

const NEITHER_SIDE_ACTIVE = expectedAppearance(false, false);
const SELL_SIDE_ACTIVE = expectedAppearance(true, false);
const BUY_SIDE_ACTIVE = expectedAppearance(false, true);

const SIDE_CASES: readonly { name: string; side: RiskSide; appearance: SideAppearance }[] = [
  { name: 'no side chosen', side: '', appearance: NEITHER_SIDE_ACTIVE },
  { name: 'the sell side', side: 'sell', appearance: SELL_SIDE_ACTIVE },
  { name: 'the buy side', side: 'buy', appearance: BUY_SIDE_ACTIVE },
];

const CLICK_CASES: readonly { clicked: 'Sell' | 'Buy'; appearance: SideAppearance }[] = [
  { clicked: 'Sell', appearance: SELL_SIDE_ACTIVE },
  { clicked: 'Buy', appearance: BUY_SIDE_ACTIVE },
];

interface QuoteSetup {
  readonly instrument?: BrokerSymbol;
  readonly quote?: QuoteSnapshot;
}

/** Mounts the quote panel in the ticket's real providers and returns the stores its draft writes to. */
function renderQuotes(setup: QuoteSetup = {}): OrderTicketStores {
  const tree = createTicketTree();
  if (setup.instrument !== undefined) {
    tree.session.stores.market.setState({ instrument: setup.instrument });
  }
  if (setup.quote !== undefined) {
    tree.session.stores.quote.setState({ quote: setup.quote });
  }
  render(<OrderTicketQuotes />, { wrapper: tree.Providers });
  return tree.stores;
}

function sideButton(label: 'Sell' | 'Buy'): HTMLButtonElement {
  const labelNode = screen.getByText(label);
  const button = labelNode.closest('button');
  if (!button) {
    throw new Error(`${label} quote is not a button`);
  }
  return button;
}

function sidePrice(label: 'Sell' | 'Buy'): string {
  const price = sideButton(label).querySelector('b');
  if (!price) {
    throw new Error(`${label} quote has no price`);
  }
  return price.textContent ?? '';
}

function spreadElement(): HTMLElement {
  const spread = document.querySelector<HTMLElement>('.ticket-spread');
  if (!spread) {
    throw new Error('the spread element is missing');
  }
  return spread;
}

function expectSideAppearance(expected: SideAppearance): void {
  const sell = sideButton('Sell');
  const buy = sideButton('Buy');
  expect(sell.className).toBe(expected.sellClass);
  expect(buy.className).toBe(expected.buyClass);
  expect(sell.getAttribute('aria-pressed')).toBe(expected.sellPressed);
  expect(buy.getAttribute('aria-pressed')).toBe(expected.buyPressed);
}

for (const [name, instrument, quote, bidText, askText, spreadText, title] of QUOTE_CASES) {
  test(`the quote shows bid, ask and spread with ${name}`, () => {
    renderQuotes({ instrument, quote });
    expect(sidePrice('Sell')).toBe(bidText);
    expect(sidePrice('Buy')).toBe(askText);
    const spread = spreadElement();
    expect(spread.textContent).toBe(spreadText);
    expect(spread.getAttribute('title')).toBe(title);
  });
}

for (const sideCase of SIDE_CASES) {
  test(`the quote side classes and pressed state follow ${sideCase.name}`, () => {
    const stores = renderQuotes();
    act(() => {
      stores.draft.setState({ riskSide: sideCase.side });
    });
    expectSideAppearance(sideCase.appearance);
  });
}

for (const clickCase of CLICK_CASES) {
  test(`pressing ${clickCase.clicked} stages that quote side`, () => {
    renderQuotes();
    fireEvent.click(sideButton(clickCase.clicked));
    expectSideAppearance(clickCase.appearance);
  });
}
