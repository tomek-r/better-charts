// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { createOrderTicketStores, type OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketEntryEffects,
  type OrderTicketEntryEffectsInput,
} from '../src/features/order-ticket/pricing/useOrderTicketEntryEffects';
import type { QuoteSnapshot } from '../src/shared/bridge/types';

afterEach(cleanup);

/** The draft setters of the real store, so every write the hook asks for lands in real ticket state. */
type DraftSetters = OrderTicketStores['setters']['draft'];

/** The draft fields this runtime writes; it owns nothing else. */
type EntryField = 'entry' | 'stopLoss' | 'takeProfit';

/** One write the hook asked for, read back from the draft store after the setter ran. */
interface EntryWrite {
  readonly field: EntryField;
  readonly value: string;
}

/** Everything the hook reads but the three setters the rig hands it. */
type EntryTicket = Omit<OrderTicketEntryEffectsInput, 'setEntry' | 'setStopLoss' | 'setTakeProfit'>;

interface EntryEffectsRig {
  /** Every write the hook asked for, oldest first. */
  readonly writes: EntryWrite[];
  /** Re-renders the hook with those ticket fields changed, the way a store update does. */
  rerender(overrides: Partial<EntryTicket>): void;
  unmount(): void;
}

/** A quote of the simulated symbol; the hook reads only its two prices. */
function quoteOf(bid: string, ask: string): QuoteSnapshot {
  return { symbol: 'EURUSD', timeMs: 1_700_000_000_000, bid, ask, last: bid, volume: 0, volumeReal: '0', flags: 0 };
}

/** The live quote: ask 100.75 for a buy, bid 100.25 for a sell or an unset side. */
const QUOTE = quoteOf('100.25', '100.75');
/** The same bid with the ask on the staged entry, so a tick to QUOTE moves the entry by exactly a quarter. */
const QUIET_QUOTE = quoteOf('100.25', '100.50');
/** What the lazy reader answers: an ask of its own, so a fallback read is told from a held quote. */
const LAZY_QUOTE = quoteOf('99.25', '99.75');
/** Another tick, which no quiet ticket may follow. */
const NEXT_QUOTE = quoteOf('100.20', '100.80');

/** The lazy quote reader of an unstaged ticket that subscribes to no tick. */
function readLazyQuote(): QuoteSnapshot {
  return LAZY_QUOTE;
}

/** A ticket with every field the hook reads: idle, unstaged, an absolute market order with no entry. */
function ticketOf(overrides: Partial<EntryTicket>): EntryTicket {
  return {
    riskSide: 'buy',
    entry: '',
    orderKind: 'market',
    priceMode: 'absolute',
    stagedOnChart: false,
    stagedDragging: false,
    ticketStage: 'edit',
    stopLoss: '',
    takeProfit: '',
    quote: undefined,
    ...overrides,
  };
}

/** A staged market ticket being edited, its stop loss and take profit a quarter below and above the entry. */
const STAGED_MARKET: Partial<EntryTicket> = {
  quote: QUIET_QUOTE,
  riskSide: 'buy',
  orderKind: 'market',
  priceMode: 'absolute',
  ticketStage: 'edit',
  stagedOnChart: true,
  stagedDragging: false,
  entry: '100.50',
  stopLoss: '100.25',
  takeProfit: '101',
};

/**
 * What the tick from QUIET_QUOTE to QUOTE moves: the entry 100.50 → 100.75, so the stop loss 100.25 → 100.50
 * and the take profit 101 → 101.25, each at the quote's two digits, the exits first and the entry last.
 */
const TICK_WRITES: readonly EntryWrite[] = [
  { field: 'stopLoss', value: '100.5' },
  { field: 'takeProfit', value: '101.25' },
  { field: 'entry', value: '100.75' },
];

/** Mounts the hook over a real draft store and records every write it asks for, in order. */
function renderEntryEffects(overrides: Partial<EntryTicket> = {}): EntryEffectsRig {
  const draft = createOrderTicketStores().draft;
  const writes: EntryWrite[] = [];
  const recorded = (field: EntryField, write: DraftSetters['setEntry']): DraftSetters['setEntry'] => {
    return (action) => {
      write(action);
      writes.push({ field, value: draft.getState()[field] });
    };
  };
  const setEntry = recorded('entry', draft.setters.setEntry);
  const setStopLoss = recorded('stopLoss', draft.setters.setStopLoss);
  const setTakeProfit = recorded('takeProfit', draft.setters.setTakeProfit);
  let ticket = ticketOf(overrides);
  const hook = renderHook(
    ({ held }: { held: EntryTicket }) => useOrderTicketEntryEffects({ ...held, setEntry, setStopLoss, setTakeProfit }),
    { initialProps: { held: ticket } },
  );
  return {
    writes,
    rerender(next) {
      ticket = { ...ticket, ...next };
      hook.rerender({ held: ticket });
    },
    unmount: () => hook.unmount(),
  };
}

interface ReseedCase {
  readonly name: string;
  readonly ticket: Partial<EntryTicket>;
  readonly expected: readonly EntryWrite[];
}

const ASK_WRITE: readonly EntryWrite[] = [{ field: 'entry', value: '100.75' }];
const BID_WRITE: readonly EntryWrite[] = [{ field: 'entry', value: '100.25' }];

/** When the quote reseeds an empty entry, and when it must leave the draft alone. */
const RESEED_CASES: readonly ReseedCase[] = [
  { name: 'fills an empty buy entry with the ask', ticket: { quote: QUOTE, entry: '' }, expected: ASK_WRITE },
  {
    name: 'fills an empty sell entry with the bid',
    ticket: { quote: QUOTE, entry: '', riskSide: 'sell' },
    expected: BID_WRITE,
  },
  {
    name: 'fills an empty entry of an unset side with the bid',
    ticket: { quote: QUOTE, entry: '', riskSide: '' },
    expected: BID_WRITE,
  },
  { name: 'leaves a filled entry alone', ticket: { quote: QUOTE, entry: '100.50' }, expected: [] },
  {
    name: 'leaves an empty entry alone while the ticket is dragged',
    ticket: { quote: QUOTE, entry: '', stagedDragging: true },
    expected: [],
  },
  { name: 'leaves an empty entry alone without a quote', ticket: { quote: undefined, entry: '' }, expected: [] },
  {
    name: 'leaves the empty entry of an offset limit order alone',
    ticket: { quote: QUOTE, entry: '', priceMode: 'offset', orderKind: 'limit' },
    expected: [],
  },
  {
    name: 'fills the empty entry of an absolute limit order',
    ticket: { quote: QUOTE, entry: '', priceMode: 'absolute', orderKind: 'limit' },
    expected: ASK_WRITE,
  },
  {
    name: 'fills the empty entry of an offset market order',
    ticket: { quote: QUOTE, entry: '', priceMode: 'offset', orderKind: 'market' },
    expected: ASK_WRITE,
  },
];

for (const reseed of RESEED_CASES) {
  test(`the quote reseed ${reseed.name}`, () => {
    const rig = renderEntryEffects(reseed.ticket);

    expect(rig.writes).toStrictEqual(reseed.expected);
  });
}

/** A ticket that starts quiet and must reseed once the named field changes after mount. */
const RESEED_REPLAY_CASES: readonly {
  readonly name: string;
  readonly initial: Partial<EntryTicket>;
  readonly changed: Partial<EntryTicket>;
}[] = [
  { name: 'the entry is cleared again', initial: { entry: '100.50' }, changed: { entry: '' } },
  { name: 'the quote arrives', initial: { quote: undefined }, changed: { quote: QUOTE } },
  {
    name: 'the price mode leaves offset',
    initial: { priceMode: 'offset', orderKind: 'limit' },
    changed: { priceMode: 'absolute' },
  },
  { name: 'the drag is released', initial: { stagedDragging: true }, changed: { stagedDragging: false } },
];

for (const replay of RESEED_REPLAY_CASES) {
  test(`the quote reseed catches up when ${replay.name}`, () => {
    const rig = renderEntryEffects({ quote: QUOTE, entry: '', ...replay.initial });
    expect(rig.writes).toStrictEqual([]);

    rig.rerender(replay.changed);

    expect(rig.writes).toStrictEqual(ASK_WRITE);
  });
}

test('a quote tick moves the entry and both exits of a staged market ticket by the same delta', () => {
  const rig = renderEntryEffects(STAGED_MARKET);
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ quote: QUOTE });

  expect(rig.writes).toStrictEqual(TICK_WRITES);
});

test('a dragged staged ticket holds its entry and exits until the drag is released', () => {
  const rig = renderEntryEffects({ ...STAGED_MARKET, quote: QUOTE, stagedDragging: true });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ stagedDragging: false });

  expect(rig.writes).toStrictEqual(TICK_WRITES);
});

test('a staged market ticket with no entry takes the quote without moving the exits', () => {
  const rig = renderEntryEffects({ ...STAGED_MARKET, quote: QUOTE, entry: '' });

  // The reseed fills the entry and the follow finds no entry to measure a delta against, so both write it.
  expect(rig.writes).toStrictEqual([
    { field: 'entry', value: '100.75' },
    { field: 'entry', value: '100.75' },
  ]);
});

test('a blank exit stays blank while the other one follows the tick', () => {
  const rig = renderEntryEffects({ ...STAGED_MARKET, quote: QUOTE, stopLoss: '' });

  expect(rig.writes).toStrictEqual([
    { field: 'takeProfit', value: '101.25' },
    { field: 'entry', value: '100.75' },
  ]);
});

test('a limit ticket never follows a quote tick', () => {
  const rig = renderEntryEffects({ ...STAGED_MARKET, orderKind: 'limit' });

  rig.rerender({ quote: NEXT_QUOTE });

  expect(rig.writes).toStrictEqual([]);
});

/** A staged market ticket whose stage does not allow following: an unstaged one, and a reviewed one. */
const QUIET_TICKET_CASES: readonly { readonly name: string; readonly ticket: Partial<EntryTicket> }[] = [
  { name: 'an unstaged market ticket', ticket: { stagedOnChart: false } },
  { name: 'a review-stage market ticket', ticket: { ticketStage: 'review' } },
];

for (const quiet of QUIET_TICKET_CASES) {
  test(`${quiet.name} does not follow the quote tick`, () => {
    const rig = renderEntryEffects({ ...STAGED_MARKET, ...quiet.ticket });

    rig.rerender({ quote: NEXT_QUOTE });

    expect(rig.writes).toStrictEqual([]);
  });
}

/** Quotes a staged market ticket cannot price an entry from: nothing, and not a number. */
const UNUSABLE_QUOTE_CASES: readonly { readonly name: string; readonly quote: QuoteSnapshot }[] = [
  { name: 'a zero quote', quote: quoteOf('0.00', '0.00') },
  { name: 'a quote whose ask is not a number', quote: quoteOf('100.25', 'n/a') },
];

for (const unusable of UNUSABLE_QUOTE_CASES) {
  test(`a staged market ticket holds its entry and exits on ${unusable.name}`, () => {
    const rig = renderEntryEffects({ ...STAGED_MARKET, quote: unusable.quote });

    expect(rig.writes).toStrictEqual([]);
  });
}

test('a selection change on an unstaged ticket takes the quote it already holds', () => {
  const rig = renderEntryEffects({ orderKind: 'limit', entry: '99', quote: QUOTE });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ orderKind: 'market' });

  expect(rig.writes).toStrictEqual(ASK_WRITE);
});

test('a selection change with no held quote reads the lazy quote reader', () => {
  const rig = renderEntryEffects({ orderKind: 'limit', entry: '99', getCurrentQuote: readLazyQuote });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ orderKind: 'market' });

  expect(rig.writes).toStrictEqual([{ field: 'entry', value: '99.75' }]);
});

test('a riskSide change alone counts as a selection change', () => {
  const rig = renderEntryEffects({ riskSide: 'buy', entry: '99', getCurrentQuote: readLazyQuote });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ riskSide: 'sell' });

  // A sell enters at the bid, and the lazy quote's bid is 99.25.
  expect(rig.writes).toStrictEqual([{ field: 'entry', value: '99.25' }]);
});

test('a held quote wins over the lazy quote reader on a selection change', () => {
  const rig = renderEntryEffects({ orderKind: 'limit', entry: '99', getCurrentQuote: readLazyQuote });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ orderKind: 'market', quote: QUOTE });

  expect(rig.writes).toStrictEqual(ASK_WRITE);
});

test('a selection change with neither quote nor lazy reader leaves the entry alone', () => {
  const rig = renderEntryEffects({ orderKind: 'limit', entry: '99' });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ orderKind: 'market' });

  expect(rig.writes).toStrictEqual([]);
});

test('the lazy quote reader is not read while the selection stays put', () => {
  const lazyReader = vi.fn(readLazyQuote);
  const rig = renderEntryEffects({ entry: '99', getCurrentQuote: lazyReader });
  expect(rig.writes).toStrictEqual([]);

  rig.rerender({ entry: '98' });

  expect(lazyReader).not.toHaveBeenCalled();
  expect(rig.writes).toStrictEqual([]);
});

test('unmounting a staged market ticket writes nothing more', () => {
  const rig = renderEntryEffects({ ...STAGED_MARKET, quote: QUOTE });
  expect(rig.writes).toStrictEqual(TICK_WRITES);

  rig.unmount();

  expect(rig.writes).toStrictEqual(TICK_WRITES);
});
