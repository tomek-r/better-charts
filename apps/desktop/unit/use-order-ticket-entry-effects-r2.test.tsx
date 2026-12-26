// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketEntryEffects } from '../src/features/order-ticket/pricing/useOrderTicketEntryEffects';
import type { OrderTicketEntryEffectsInput } from '../src/features/order-ticket/pricing/useOrderTicketEntryEffects';
import type { QuoteSnapshot, RiskSide } from '../src/shared/bridge/types';

afterEach(cleanup);

const ASK_TEXT = '101.00';
const BID_TEXT = '100.00';

/** The two-decimal quote every shift is measured against unless a case needs other digits. */
const QUOTE: QuoteSnapshot = {
  symbol: 'TEST',
  timeMs: 1_700_000_000_000,
  bid: BID_TEXT,
  ask: ASK_TEXT,
  last: '100.50',
  volume: 12,
  volumeReal: '12.00',
  flags: 0,
};

interface EntryEffectsOverrides {
  readonly quote?: QuoteSnapshot;
  readonly riskSide?: RiskSide;
  readonly entry?: string;
  readonly stopLoss?: string;
  readonly takeProfit?: string;
  readonly tickSize?: number;
}

interface EntryEffectsRig {
  /** The real draft store the hook's setters write to. */
  readonly stores: OrderTicketStores;
  /** The draft fields the effect wrote, in write order. */
  readonly writes: readonly string[];
  unmount(): void;
}

/** Records which draft fields each store write changed, in order. */
function recordDraftWrites(stores: OrderTicketStores): string[] {
  const writes: string[] = [];
  let previous = stores.draft.getState();
  stores.draft.subscribe((state) => {
    for (const field of Object.keys(state) as Array<keyof OrderTicketDraftStore>) {
      if (state[field] !== previous[field]) {
        writes.push(field);
      }
    }
    previous = state;
  });
  return writes;
}

/** Mounts an edited, staged market ticket so the market-follow effect runs on the first commit. */
function renderEntryEffects(overrides: EntryEffectsOverrides = {}): EntryEffectsRig {
  const stores = createOrderTicketStores();
  const ticket: OrderTicketEntryEffectsInput = {
    quote: overrides.quote ?? QUOTE,
    riskSide: overrides.riskSide ?? 'buy',
    entry: overrides.entry ?? '100',
    orderKind: 'market',
    priceMode: 'absolute',
    stagedOnChart: true,
    stagedDragging: false,
    ticketStage: 'edit',
    stopLoss: overrides.stopLoss ?? '99',
    takeProfit: overrides.takeProfit ?? '102',
    setEntry: stores.setters.draft.setEntry,
    setStopLoss: stores.setters.draft.setStopLoss,
    setTakeProfit: stores.setters.draft.setTakeProfit,
  };
  if (overrides.tickSize !== undefined) {
    ticket.tickSize = overrides.tickSize;
  }
  stores.draft.setState({
    riskSide: ticket.riskSide,
    entry: ticket.entry,
    orderKind: ticket.orderKind,
    priceMode: ticket.priceMode,
    stagedOnChart: ticket.stagedOnChart,
    stagedDragging: ticket.stagedDragging,
    ticketStage: ticket.ticketStage,
    stopLoss: ticket.stopLoss,
    takeProfit: ticket.takeProfit,
  });
  const writes = recordDraftWrites(stores);
  const hook = renderHook(() => useOrderTicketEntryEffects(ticket));
  return { stores, writes, unmount: hook.unmount };
}

test('a staged market edit shifts both positive exits by the quote delta and reseeds the entry', () => {
  const rig = renderEntryEffects();
  const draft = rig.stores.draft.getState();

  expect(draft.stopLoss).toBe('100');
  expect(draft.takeProfit).toBe('103');
  expect(draft.entry).toBe(ASK_TEXT);
  expect(rig.writes).toEqual(['stopLoss', 'takeProfit', 'entry']);
});

test('a positive level with surrounding whitespace still shifts by the delta', () => {
  const rig = renderEntryEffects({ stopLoss: ' 99 ', takeProfit: '0.01' });
  const draft = rig.stores.draft.getState();

  expect(draft.stopLoss).toBe('100');
  expect(draft.takeProfit).toBe('1.01');
  expect(draft.entry).toBe(ASK_TEXT);
  expect(rig.writes).toEqual(['stopLoss', 'takeProfit', 'entry']);
});

test('the shifted exits round to the quote digits', () => {
  const quote: QuoteSnapshot = { ...QUOTE, bid: '1.2000', ask: '1.2010', last: '1.2005' };
  const rig = renderEntryEffects({ quote, entry: '1.2000', stopLoss: '1.1900', takeProfit: '1.2100' });
  const draft = rig.stores.draft.getState();

  expect(draft.stopLoss).toBe('1.191');
  expect(draft.takeProfit).toBe('1.211');
  expect(draft.entry).toBe('1.2010');
  expect(rig.writes).toEqual(['stopLoss', 'takeProfit', 'entry']);
});

test('the shifted exits snap to the symbol tick size', () => {
  const quote: QuoteSnapshot = { ...QUOTE, bid: '10.00', ask: '11.00', last: '10.50' };
  const rig = renderEntryEffects({
    quote,
    entry: '10',
    stopLoss: '99.12',
    takeProfit: '99.13',
    tickSize: 0.25,
  });
  const draft = rig.stores.draft.getState();

  expect(draft.stopLoss).toBe('100');
  expect(draft.takeProfit).toBe('100.25');
  expect(draft.entry).toBe('11.00');
});

interface UnusableLevelCase {
  readonly name: string;
  readonly stopLoss: string;
  readonly takeProfit: string;
}

/** Exit texts that are not a finite price above zero, so neither exit may be rewritten. */
const UNUSABLE_LEVEL_CASES: readonly UnusableLevelCase[] = [
  { name: 'empty text', stopLoss: '', takeProfit: '' },
  { name: 'space-only text', stopLoss: '   ', takeProfit: ' \t\n\u00a0' },
  { name: 'zero', stopLoss: '0', takeProfit: '0.00' },
  { name: 'negative zero', stopLoss: '-0', takeProfit: '-0.00' },
  { name: 'a negative price', stopLoss: '-1', takeProfit: '-101.50' },
  { name: 'non-numeric text', stopLoss: 'abc', takeProfit: '12px' },
  { name: 'positive infinity', stopLoss: 'Infinity', takeProfit: '1e999' },
  { name: 'negative infinity', stopLoss: '-Infinity', takeProfit: '-1e999' },
  { name: 'not a number', stopLoss: 'NaN', takeProfit: 'NaN' },
  { name: 'a value that underflows to zero', stopLoss: '1e-999', takeProfit: '0e5' },
];

for (const levelCase of UNUSABLE_LEVEL_CASES) {
  test(`an unusable exit level is left untouched: ${levelCase.name}`, () => {
    const rig = renderEntryEffects({ stopLoss: levelCase.stopLoss, takeProfit: levelCase.takeProfit });
    const draft = rig.stores.draft.getState();

    expect(draft.stopLoss).toBe(levelCase.stopLoss);
    expect(draft.takeProfit).toBe(levelCase.takeProfit);
    expect(draft.entry).toBe(ASK_TEXT);
    expect(rig.writes).toEqual(['entry']);
  });
}

interface PartialLevelCase {
  readonly name: string;
  readonly stopLoss: string;
  readonly takeProfit: string;
  readonly expectedStopLoss: string;
  readonly expectedTakeProfit: string;
  readonly expectedWrites: readonly string[];
}

/** One unusable exit must not stop the other exit from shifting. */
const PARTIAL_LEVEL_CASES: readonly PartialLevelCase[] = [
  {
    name: 'a whitespace-only stop-loss leaves a priced take-profit free to shift',
    stopLoss: '  ',
    takeProfit: '102',
    expectedStopLoss: '  ',
    expectedTakeProfit: '103',
    expectedWrites: ['takeProfit', 'entry'],
  },
  {
    name: 'an empty take-profit leaves a priced stop-loss free to shift',
    stopLoss: '99',
    takeProfit: '',
    expectedStopLoss: '100',
    expectedTakeProfit: '',
    expectedWrites: ['stopLoss', 'entry'],
  },
];

for (const levelCase of PARTIAL_LEVEL_CASES) {
  test(levelCase.name, () => {
    const rig = renderEntryEffects({ stopLoss: levelCase.stopLoss, takeProfit: levelCase.takeProfit });
    const draft = rig.stores.draft.getState();

    expect(draft.stopLoss).toBe(levelCase.expectedStopLoss);
    expect(draft.takeProfit).toBe(levelCase.expectedTakeProfit);
    expect(draft.entry).toBe(ASK_TEXT);
    expect(rig.writes).toEqual(levelCase.expectedWrites);
  });
}

interface NonPositiveShiftCase {
  readonly name: string;
  readonly entry: string;
}

/** Entries that pull the shifted stop-loss down to zero or below while the level itself stays positive. */
const NON_POSITIVE_SHIFT_CASES: readonly NonPositiveShiftCase[] = [
  { name: 'zero', entry: '100.5' },
  { name: 'negative', entry: '101' },
];

for (const shiftCase of NON_POSITIVE_SHIFT_CASES) {
  test(`a shifted stop-loss price that is ${shiftCase.name} is written as the empty price`, () => {
    const rig = renderEntryEffects({
      riskSide: 'sell',
      entry: shiftCase.entry,
      stopLoss: '0.5',
      takeProfit: '',
    });
    const draft = rig.stores.draft.getState();

    expect(draft.stopLoss).toBe('');
    expect(draft.takeProfit).toBe('');
    expect(draft.entry).toBe(BID_TEXT);
    expect(rig.writes).toEqual(['stopLoss', 'entry']);
  });
}

test('unmounting the ticket after the shift writes nothing more', () => {
  const rig = renderEntryEffects();
  const writesAfterMount = [...rig.writes];

  rig.unmount();

  expect(rig.writes).toEqual(writesAfterMount);
  expect(rig.stores.draft.getState().stopLoss).toBe('100');
});
