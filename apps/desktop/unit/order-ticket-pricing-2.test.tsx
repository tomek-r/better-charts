// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createBridgeSession } from '../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { createChartWorkspace } from '../src/features/chart/workspace/chartWorkspace';
import { OrderTicketStoresContext, type TicketActions } from '../src/features/order-ticket/draft/orderTicketContext';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketPricing } from '../src/features/order-ticket/pricing/OrderTicketPricing';
import type { BrokerSymbol, OrderKind, QuoteSnapshot } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';
import { brokerSymbolOf, quoteOf } from './helpers/tradingData';

afterEach(cleanup);

/** An instrument whose tick size is all the pricing row reads of it. */
function instrumentWithTickSize(tickSize: string): BrokerSymbol {
  return brokerSymbolOf({
    digits: 4,
    tickSize,
    pointSize: tickSize,
    contractSize: '10000',
    volumeMin: '0.1',
    volumeMax: '20',
    volumeStep: '0.1',
    stopsLevel: 2,
    freezeLevel: 1,
    orderMode: 3,
    expirationMode: 1,
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
  });
}

/** A live quote, so the row has a market to convert an offset against. */
const LIVE_QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.0846', '1.0850', { last: '1.0848', volume: 10 });

/** The ticket's actions bundle: the row reads the mode toggle, which no case here presses. */
const TICKET_ACTIONS = { togglePriceMode: () => undefined } as unknown as TicketActions;

/** The draft, quote and instrument a case mounts the pricing row over. */
interface PricingSetup {
  readonly draft?: Partial<OrderTicketDraftStore>;
  readonly instrument?: BrokerSymbol;
  readonly quote?: QuoteSnapshot;
}

/** Mounts the row over its own real ticket and bridge stores; returns the ticket stores it reads. */
function renderPricing(setup: PricingSetup = {}): OrderTicketStores {
  const stores = createOrderTicketStores();
  if (setup.draft) {
    stores.draft.setState(setup.draft);
  }
  const session = createBridgeSession({
    shared: { stores: createSharedBridgeStores(), startup: createBridgeStartup() },
    workspace: createChartWorkspace(),
  });
  session.setInstrument(setup.instrument);
  session.setQuote(setup.quote);
  render(
    <ErrorNotificationsProvider>
      <BridgeSessionScope session={session}>
        <OrderTicketStoresContext value={{ stores, actions: TICKET_ACTIONS }}>
          <OrderTicketPricing />
        </OrderTicketStoresContext>
      </BridgeSessionScope>
    </ErrorNotificationsProvider>,
  );
  return stores;
}

// jscpd:ignore-start
// Restates the tab labels from the source on purpose, so a changed label fails this test.
const ORDER_TYPE_TABS: readonly { readonly kind: OrderKind; readonly label: string }[] = [
  { kind: 'market', label: 'Market' },
  { kind: 'limit', label: 'Limit' },
  { kind: 'stop', label: 'Stop' },
  { kind: 'stop_limit', label: 'Stop Limit' },
];
// jscpd:ignore-end

/** The order type the tabs show pressed, and the class it wears alone. */
const PRESSED_ORDER_KIND: OrderKind = 'limit';

test('the order type tabs press and mark only the draft order kind', () => {
  renderPricing({ draft: { orderKind: PRESSED_ORDER_KIND } });

  for (const tab of ORDER_TYPE_TABS) {
    const button = screen.getByRole('button', { name: tab.label });
    const isPressed = tab.kind === PRESSED_ORDER_KIND;
    expect(button.className, tab.label).toBe(isPressed ? 'ticket-type-tab active' : 'ticket-type-tab');
    expect(button.getAttribute('aria-pressed'), tab.label).toBe(isPressed ? 'true' : 'false');
  }
});

test('pressing an order type tab sets the draft order kind and presses that tab', () => {
  const stores = renderPricing();

  for (const tab of ORDER_TYPE_TABS) {
    fireEvent.click(screen.getByRole('button', { name: tab.label }));
    expect(stores.draft.getState().orderKind, tab.label).toBe(tab.kind);
    expect(screen.getByRole('button', { name: tab.label }).getAttribute('aria-pressed'), tab.label).toBe('true');
  }
});

interface SwapTitleCase extends PricingSetup {
  readonly name: string;
  readonly title: string;
}

/** Why the swap cannot reach the offset mode the title names, as the draft, quote and tick size leave it. */
const SWAP_TITLE_CASES: readonly SwapTitleCase[] = [
  {
    name: 'an absolute limit order whose tick size is known offers an offset',
    draft: { orderKind: 'limit', priceMode: 'absolute' },
    instrument: instrumentWithTickSize('0.5'),
    quote: LIVE_QUOTE,
    title: 'Enter a price offset from the reference',
  },
  {
    name: 'an absolute limit order whose instrument reports no tick size names the missing tick size',
    draft: { orderKind: 'limit', priceMode: 'absolute' },
    quote: LIVE_QUOTE,
    title: 'Tick size unknown — offset conversion unavailable',
  },
];

for (const scenario of SWAP_TITLE_CASES) {
  test(`the swap button titles ${scenario.name}`, () => {
    renderPricing(scenario);
    expect(screen.getByText('⇄').getAttribute('title')).toBe(scenario.title);
  });
}

interface PriceModeCase {
  readonly name: string;
  readonly setup: PricingSetup;
  /** Whether the row prices the entry in absolute price rather than in ticks. */
  readonly absolute: boolean;
  /** The reference the select shows, which the market order takes from its side. */
  readonly reference: 'Ask' | 'Bid';
}

const PRICE_MODE_CASES: readonly PriceModeCase[] = [
  {
    name: 'a market buy ticket prices absolutely at the ask, whatever the draft reference',
    setup: { draft: { orderKind: 'market', priceMode: 'offset', riskSide: 'buy', priceReference: 'bid' } },
    absolute: true,
    reference: 'Ask',
  },
  {
    name: 'a limit buy ticket in offset mode prices in ticks at its own bid reference',
    setup: { draft: { orderKind: 'limit', priceMode: 'offset', riskSide: 'buy', priceReference: 'bid' } },
    absolute: false,
    reference: 'Bid',
  },
  {
    name: 'a limit ticket in absolute mode prices absolutely at its own bid reference',
    setup: { draft: { orderKind: 'limit', priceMode: 'absolute', riskSide: 'buy', priceReference: 'bid' } },
    absolute: true,
    reference: 'Bid',
  },
  {
    name: 'a market sell ticket prices absolutely at the bid',
    setup: { draft: { orderKind: 'market', priceMode: 'offset', riskSide: 'sell', priceReference: 'ask' } },
    absolute: true,
    reference: 'Bid',
  },
];

for (const scenario of PRICE_MODE_CASES) {
  test(scenario.name, () => {
    renderPricing(scenario.setup);
    const priceLabel = scenario.absolute ? 'Order price' : 'Price offset in ticks';
    const swapLabel = scenario.absolute ? 'Enter price as an offset from the reference' : 'Enter an absolute price';
    const priceField = screen.getByLabelText(priceLabel);

    expect(screen.getByText(scenario.absolute ? 'price' : 'ticks').className).toBe('ticket-unit');
    expect(priceField.getAttribute('placeholder')).toBe(scenario.absolute ? 'Price' : 'Ticks');
    expect(screen.getByLabelText(swapLabel).textContent).toBe('⇄');
    expect(screen.getByLabelText('Price reference').textContent).toBe(scenario.reference);
  });
}

interface TickHintCase extends PricingSetup {
  readonly name: string;
  /** The hint the row shows, or null when the limit price snaps to the tick grid. */
  readonly hint: string | null;
}

const TICK_HINT_CASES: readonly TickHintCase[] = [
  {
    name: 'stays hidden for a limit price on the tick grid',
    draft: { orderKind: 'stop_limit', limitPrice: '2' },
    instrument: instrumentWithTickSize('0.5'),
    hint: null,
  },
  {
    name: 'names the step a limit price between two ticks misses',
    draft: { orderKind: 'stop_limit', limitPrice: '2.25' },
    instrument: instrumentWithTickSize('0.5'),
    hint: 'Limit price is not tick-aligned (step 0.5).',
  },
  {
    name: 'stays hidden for a limit price exactly one millionth of a tick off the grid',
    draft: { orderKind: 'stop_limit', limitPrice: '0.000001' },
    instrument: instrumentWithTickSize('1'),
    hint: null,
  },
  {
    name: 'stays hidden for a negative limit price, which is no price at all',
    draft: { orderKind: 'stop_limit', limitPrice: '-1.005' },
    instrument: instrumentWithTickSize('0.01'),
    hint: null,
  },
];

for (const scenario of TICK_HINT_CASES) {
  test(`the tick-alignment hint ${scenario.name}`, () => {
    renderPricing(scenario);
    const hint = screen.queryByText(/^Limit price is not tick-aligned/)?.textContent ?? null;
    expect(hint).toBe(scenario.hint);
  });
}
