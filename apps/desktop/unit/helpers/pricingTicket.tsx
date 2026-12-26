import { render } from '@testing-library/react';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import type { OrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketPricing } from '../../src/features/order-ticket/pricing/OrderTicketPricing';
import type { BrokerSymbol, QuoteSnapshot } from '../../src/shared/bridge/types';
import { ErrorNotifications } from '../../src/shared/ui/notification/ErrorNotifications';
import { createTicketTree } from './ticketTree';

/** What the chart holds when the pricing screen mounts: the symbol's info and the live quote, each optional. */
export interface PricingTicketSetup {
  readonly instrument?: BrokerSymbol;
  readonly quote?: QuoteSnapshot;
}

export interface PricingTicket {
  /** The ticket stores the mounted provider created. */
  readonly stores: OrderTicketStores;
  /** The bridge session the ticket reads its instrument and live quote from. */
  readonly session: BridgeSession;
  /** The page the pricing screen rendered into. */
  readonly container: HTMLElement;
}

/** Mounts the pricing screen and the error notices in the ticket the app mounts them in, over the setup given. */
export function renderPricingTicket(setup: PricingTicketSetup = {}): PricingTicket {
  const tree = createTicketTree();
  tree.session.setInstrument(setup.instrument);
  tree.session.setQuote(setup.quote);
  const { container } = render(
    <>
      <OrderTicketPricing />
      <ErrorNotifications />
    </>,
    { wrapper: tree.Providers },
  );
  return { stores: tree.stores, session: tree.session, container };
}
