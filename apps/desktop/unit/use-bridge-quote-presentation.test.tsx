// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { useBridgeQuotePresentation } from '../src/features/bridge/useBridgeQuotePresentation';
import type { QuoteSnapshot } from '../src/shared/bridge/types';
import type { QuotePresentation } from '../src/shared/format';
import { bridgeSessionWrapperOf, createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';
import { quoteOf } from './helpers/tradingData';

/** The quote the bridge publishes for EURUSD: four price decimals and a two-point spread. */
const LIVE_QUOTE: QuoteSnapshot = quoteOf('EURUSD', '1.085', '1.0852', {
  last: '1.0851',
  volume: 12,
  volumeReal: '12.00',
});

/** The live quote with the given prices replaced. */
function quoteWith(prices: Partial<Pick<QuoteSnapshot, 'bid' | 'ask' | 'last'>>): QuoteSnapshot {
  return { ...LIVE_QUOTE, ...prices };
}

/** The quote whose integer prices carry no decimal point, so the default two decimals apply. */
const WHOLE_QUOTE = quoteWith({ bid: '100', ask: '105', last: '100' });

/** What the hook presents while no quote has arrived. */
const EMPTY_PRESENTATION: QuotePresentation = {
  precision: 2,
  bidText: '—',
  askText: '—',
  spreadText: '—',
  spreadPoints: null,
};

/** What the hook presents for the live quote at a point size of 0.0001. */
const LIVE_PRESENTATION: QuotePresentation = {
  precision: 4,
  bidText: '1.0850',
  askText: '1.0852',
  spreadText: '0.0002',
  spreadPoints: 2,
};

interface PointSizeCase {
  readonly name: string;
  readonly pointSize: string | undefined;
  readonly spreadPoints: number | null;
}

/** Both sides of every point-size guard: absent, empty, zero, negative, non-numeric, infinite and positive. */
const POINT_SIZE_CASES: readonly PointSizeCase[] = [
  { name: 'no point size', pointSize: undefined, spreadPoints: null },
  { name: 'an empty point size', pointSize: '', spreadPoints: null },
  { name: 'a zero point size', pointSize: '0', spreadPoints: null },
  { name: 'a negative point size', pointSize: '-0.0001', spreadPoints: null },
  { name: 'a non-numeric point size', pointSize: 'banana', spreadPoints: null },
  { name: 'an infinite point size', pointSize: 'Infinity', spreadPoints: null },
  { name: 'the symbol point', pointSize: '0.0001', spreadPoints: 2 },
  { name: 'a point half the spread', pointSize: '0.00005', spreadPoints: 4 },
  { name: 'a point five times the spread', pointSize: '0.001', spreadPoints: 0 },
  { name: 'a point between two spread ticks', pointSize: '0.0003', spreadPoints: 1 },
];

interface NonFiniteQuoteCase {
  readonly name: string;
  readonly prices: Pick<QuoteSnapshot, 'bid' | 'ask' | 'last'>;
  readonly expected: QuotePresentation;
}

/** A quote whose bid or ask is not a number, with the exact text, spread and point count left. */
const NON_FINITE_QUOTE_CASES: readonly NonFiniteQuoteCase[] = [
  {
    name: 'a bid that is not a number',
    prices: { bid: 'oops', ask: '1.0852', last: '1.0851' },
    expected: { precision: 4, bidText: '—', askText: '1.0852', spreadText: '—', spreadPoints: null },
  },
  {
    name: 'an ask that is not a number',
    prices: { bid: '1.085', ask: 'oops', last: '1.0851' },
    expected: { precision: 4, bidText: '1.0850', askText: '—', spreadText: '—', spreadPoints: null },
  },
  {
    name: 'a bid and an ask that are not numbers',
    prices: { bid: 'oops', ask: 'nope', last: '1.0851' },
    expected: { precision: 4, bidText: '—', askText: '—', spreadText: '—', spreadPoints: null },
  },
];

interface QuoteRig {
  /** The session whose quote store drives the hook. */
  readonly session: BridgeSession;
  /** The presentation the committed render returned. */
  presentation(): QuotePresentation;
  /** Re-renders the hook with another point size. */
  rerender(pointSize: string | undefined): void;
}

/** Mounts the presentation hook inside a bridge session whose quote store the test writes. */
function renderQuotePresentation(pointSize: string | undefined): QuoteRig {
  const session = createIsolatedBridgeSession();
  const wrapper = bridgeSessionWrapperOf(session);
  const hook = renderHook(({ size }: { size: string | undefined }) => useBridgeQuotePresentation(size), {
    wrapper,
    initialProps: { size: pointSize },
  });
  return {
    session,
    presentation: () => hook.result.current,
    rerender: (nextPointSize) => hook.rerender({ size: nextPointSize }),
  };
}

/** Publishes a quote to the session's quote store the way the bridge does. */
function publishQuote(session: BridgeSession, quote: QuoteSnapshot | undefined): void {
  act(() => {
    session.setQuote(quote);
  });
}

afterEach(() => {
  cleanup();
});

test('presents em dashes and two decimals while the quote store is empty', () => {
  const rig = renderQuotePresentation('0.0001');

  expect(rig.presentation()).toStrictEqual(EMPTY_PRESENTATION);
});

test('presents the live quote bid, ask and last precision with the spread in points', () => {
  const rig = renderQuotePresentation('0.0001');

  publishQuote(rig.session, LIVE_QUOTE);

  expect(rig.presentation()).toStrictEqual(LIVE_PRESENTATION);
});

test('a quote tick that changes only fields outside the projection keeps the presentation identity', () => {
  const rig = renderQuotePresentation('0.0001');
  publishQuote(rig.session, LIVE_QUOTE);
  const presented = rig.presentation();

  act(() => {
    rig.session.setQuote({ ...LIVE_QUOTE, timeMs: LIVE_QUOTE.timeMs + 1_000 });
  });

  expect(rig.presentation()).toBe(presented);
});

test('a quote tick that changes only last widens the precision and replaces the presentation', () => {
  const rig = renderQuotePresentation('0.0001');
  publishQuote(rig.session, LIVE_QUOTE);
  const presented = rig.presentation();

  publishQuote(rig.session, quoteWith({ last: '1.085123' }));

  expect(rig.presentation()).not.toBe(presented);
  expect(rig.presentation()).toStrictEqual({
    precision: 6,
    bidText: '1.085000',
    askText: '1.085200',
    spreadText: '0.000200',
    spreadPoints: 2,
  });
});

test('rounds the point spread and uses two decimals when the quote prices carry no fraction', () => {
  const rig = renderQuotePresentation('2');

  publishQuote(rig.session, WHOLE_QUOTE);

  expect(rig.presentation()).toStrictEqual({
    precision: 2,
    bidText: '100.00',
    askText: '105.00',
    spreadText: '5.00',
    spreadPoints: 3,
  });
});

test('recomputes spread points when the point size changes across rerenders', () => {
  const rig = renderQuotePresentation('0.0001');
  publishQuote(rig.session, LIVE_QUOTE);
  expect(rig.presentation().spreadPoints).toBe(2);

  rig.rerender('0.0003');
  expect(rig.presentation()).toStrictEqual({ ...LIVE_PRESENTATION, spreadPoints: 1 });

  rig.rerender(undefined);
  expect(rig.presentation().spreadPoints).toBeNull();
});

for (const pointSizeCase of POINT_SIZE_CASES) {
  test(`presents ${pointSizeCase.spreadPoints} spread points with ${pointSizeCase.name}`, () => {
    const rig = renderQuotePresentation(pointSizeCase.pointSize);
    publishQuote(rig.session, LIVE_QUOTE);

    expect(rig.presentation().spreadPoints).toBe(pointSizeCase.spreadPoints);
  });
}

for (const nonFiniteCase of NON_FINITE_QUOTE_CASES) {
  test(`shows an em dash with ${nonFiniteCase.name}`, () => {
    const rig = renderQuotePresentation('0.0001');
    publishQuote(rig.session, quoteWith(nonFiniteCase.prices));

    expect(rig.presentation()).toStrictEqual(nonFiniteCase.expected);
  });
}
