// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createOrderTicketStores, type OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { usePassedStopEntry } from '../src/features/order-ticket/pricing/usePassedStopEntry';
import type { OrderKind, QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';
import { createTicketTree } from './helpers/ticketTree';
import { quoteOf } from './helpers/tradingData';

/** The EA's rejection of a Stop trigger the market has reached: the one wording that earns guidance. */
const PASSED_STOP_REJECTION = 'Stop entry must be below the current price.';

/** The quote the session publishes first: its ask is above a buy entry of 1.08000, its bid below a sell one. */
const LIVE_QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.08490', '1.08500', {
  last: '1.08495',
  volume: 3,
  volumeReal: '0.30',
});

/** The tick after it: a stop whose market passed must follow the price to 1.08510. */
const NEXT_QUOTE: QuoteSnapshot = { ...LIVE_QUOTE, timeMs: 1_700_000_000_500, bid: '1.08500', ask: '1.08510' };

/** What a buy entry of 1.08000 reads once the ask reaches LIVE_QUOTE's 1.08500. */
const BUY_GUIDANCE = 'Price moved past your stop entry (Ask 1.08500). Move the entry above Ask or switch to Market.';

/** What the same buy entry reads once NEXT_QUOTE lifts the ask to 1.08510. */
const NEXT_BUY_GUIDANCE =
  'Price moved past your stop entry (Ask 1.08510). Move the entry above Ask or switch to Market.';

/** What a sell entry of 1.08500 reads once the bid falls to LIVE_QUOTE's 1.08490. */
const SELL_GUIDANCE = 'Price moved past your stop entry (Bid 1.08490). Move the entry below Bid or switch to Market.';

/** One ticket the hook is mounted on. */
interface PassedStopTicket {
  orderKind: OrderKind;
  side: RiskSide;
  entry: string;
  /** The OrderCheck error the broker store holds; undefined when the ticket shows none. */
  orderCheckError?: string;
  /** The quote the caller already holds; undefined when the hook reads the session's live one. */
  quote?: QuoteSnapshot;
  /** The live quote the session publishes when the hook mounts. */
  liveQuote?: QuoteSnapshot;
}

/** A buy stop at 1.08000, rejected because the market reached its trigger, on the live ask. */
const BUY_STOP_TICKET: PassedStopTicket = {
  orderKind: 'stop',
  side: 'buy',
  entry: '1.08000',
  orderCheckError: PASSED_STOP_REJECTION,
  liveQuote: LIVE_QUOTE,
};

/** The same rejected buy trigger as a Stop Limit. */
const BUY_STOP_LIMIT_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, orderKind: 'stop_limit' };

/** A sell stop at 1.08500, whose trigger the same quote's bid has already fallen past. */
const SELL_STOP_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, side: 'sell', entry: '1.08500' };

/** The same rejected sell trigger as a Stop Limit. */
const SELL_STOP_LIMIT_TICKET: PassedStopTicket = { ...SELL_STOP_TICKET, orderKind: 'stop_limit' };

/** The buy stop above, mounted by a caller that already holds the quote the session publishes. */
const CALLER_QUOTE_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, quote: LIVE_QUOTE };

/** A market ticket the EA rejected: only a Stop / Stop Limit rejection needs live prices. */
const MARKET_REJECTED_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, orderKind: 'market' };

/** A limit ticket the EA rejected: it reads no passed-entry guidance, so no quote either. */
const LIMIT_REJECTED_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, orderKind: 'limit' };

/** A stop ticket with no check error: no rejection has to be re-read against live prices yet. */
const UNCHECKED_STOP_TICKET: PassedStopTicket = { ...BUY_STOP_TICKET, orderCheckError: undefined };

/** One case: its name, the ticket, the guidance it reads and the renders one live quote tick costs it. */
type PassedStopCase = readonly [
  name: string,
  ticket: PassedStopTicket,
  expected: string | undefined,
  renderCount: number,
];

/** Every ticket the hook serves: what it renders, and whether a quote tick renders it again. */
const PASSED_STOP_CASES: readonly PassedStopCase[] = [
  ['a buy stop the market passed reads the live ask on every tick', BUY_STOP_TICKET, BUY_GUIDANCE, 2],
  ['a buy stop limit the market passed reads the live ask on every tick', BUY_STOP_LIMIT_TICKET, BUY_GUIDANCE, 2],
  ['a sell stop the market passed reads the live bid on every tick', SELL_STOP_TICKET, SELL_GUIDANCE, 2],
  ['a sell stop limit the market passed reads the live bid on every tick', SELL_STOP_LIMIT_TICKET, SELL_GUIDANCE, 2],
  ['a caller holding its own quote reads it and ignores a live tick', CALLER_QUOTE_TICKET, BUY_GUIDANCE, 1],
  ['a market rejection reads no guidance and no live quote tick', MARKET_REJECTED_TICKET, undefined, 1],
  ['a limit rejection reads no guidance and no live quote tick', LIMIT_REJECTED_TICKET, undefined, 1],
  ['a stop with no check error reads no guidance and no live tick', UNCHECKED_STOP_TICKET, undefined, 1],
];

/** What one mounted hook offers: the ticket stores it reads, its committed guidance and its render count. */
interface PassedStopRig {
  readonly stores: OrderTicketStores;
  /** How many commits the component that calls the hook made. */
  readonly renders: { count: number };
  /** The guidance of the committed render. */
  guidance(): string | undefined;
  /** Publishes the next live quote, as the bridge does on a tick. */
  tickQuote(next: QuoteSnapshot): void;
}

afterEach(cleanup);

/** Mounts the hook in a bridge session of its own, on the ticket the case describes. */
function renderPassedStopEntry(ticket: PassedStopTicket): PassedStopRig {
  const stores = createOrderTicketStores();
  stores.draft.setState({ riskSide: ticket.side, orderKind: ticket.orderKind, entry: ticket.entry });
  if (ticket.orderCheckError !== undefined) {
    stores.broker.setState({ orderCheckError: ticket.orderCheckError });
  }
  const { session } = createTicketTree();
  session.setQuote(ticket.liveQuote);
  const renders = { count: 0 };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BridgeSessionScope session={session}>{children}</BridgeSessionScope>
  );
  const hook = renderHook(
    () => {
      const guidance = usePassedStopEntry(stores, ticket.quote);
      // One count per commit of the component the hook renders in, so a tick that redraws it shows up.
      useEffect(() => {
        renders.count += 1;
      });
      return guidance;
    },
    { wrapper },
  );
  return {
    stores,
    renders,
    guidance: () => hook.result.current,
    tickQuote: (next) => {
      act(() => {
        session.setQuote(next);
      });
    },
  };
}

for (const [caseName, ticket, expected, renderCount] of PASSED_STOP_CASES) {
  test(caseName, () => {
    const rig = renderPassedStopEntry(ticket);

    expect(rig.guidance()).toBe(expected);

    rig.tickQuote(NEXT_QUOTE);

    expect(rig.renders.count).toBe(renderCount);
  });
}

test('a live buy stop rejection is rewritten with the ask every quote tick carries', () => {
  const rig = renderPassedStopEntry(BUY_STOP_TICKET);

  rig.tickQuote(NEXT_QUOTE);

  expect(rig.guidance()).toBe(NEXT_BUY_GUIDANCE);
});

test('a caller holding its own quote keeps it while the session publishes another', () => {
  const rig = renderPassedStopEntry({ ...BUY_STOP_TICKET, quote: LIVE_QUOTE, liveQuote: NEXT_QUOTE });

  expect(rig.guidance()).toBe(BUY_GUIDANCE);
});

test('a stop rejection that lands after mount reads the live quote the ticket ignored before', () => {
  const rig = renderPassedStopEntry(UNCHECKED_STOP_TICKET);
  expect(rig.guidance()).toBeUndefined();

  act(() => {
    rig.stores.broker.setState({ orderCheckError: PASSED_STOP_REJECTION });
  });

  expect(rig.guidance()).toBe(BUY_GUIDANCE);
});
