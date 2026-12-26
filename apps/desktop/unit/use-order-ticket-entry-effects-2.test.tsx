// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
} from '../src/features/order-ticket/draft/orderTicketStores';
import { useOrderTicketEntryEffects } from '../src/features/order-ticket/pricing/useOrderTicketEntryEffects';
import type { QuoteSnapshot } from '../src/shared/bridge/types';

afterEach(cleanup);

/** A live tick of the ticket's symbol: a buy entry reads the ask, a sell entry the bid. */
const QUOTE: QuoteSnapshot = {
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  bid: '1.10050',
  ask: '1.10100',
  last: '1.10050',
  volume: 3,
  volumeReal: '0',
  flags: 0,
};

/** The three prices the hook writes into the draft. */
type TicketPrices = Pick<OrderTicketDraftStore, 'entry' | 'stopLoss' | 'takeProfit'>;

/** A staged market ticket in edit: the one shape whose exits follow the quote tick. */
const STAGED_EDIT_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  orderKind: 'market',
  priceMode: 'absolute',
  ticketStage: 'edit',
  stagedOnChart: true,
  stagedDragging: false,
  entry: '1.085',
  stopLoss: '1.08000',
  takeProfit: '1.12000',
};

/** The prices the staged edit draft holds before any tick reaches the hook. */
const DRAFT_PRICES: TicketPrices = { entry: '1.085', stopLoss: '1.08000', takeProfit: '1.12000' };

/** The entry rewritten to the ask text while both exits keep the draft's own text. */
const RESEEDED_PRICES: TicketPrices = { entry: '1.10100', stopLoss: '1.08000', takeProfit: '1.12000' };

/**
 * What the staged edit draft holds after the ask at 1.10100 ticks it: the entry takes the ask's text and each
 * exit moves by 1.101 - 1.085 = 0.016, written at the quote's five digits (1.08 -> 1.096, 1.12 -> 1.136).
 */
const SHIFTED_PRICES: TicketPrices = { entry: '1.10100', stopLoss: '1.096', takeProfit: '1.136' };

interface EntryEffectsOptions {
  /** The draft fields the ticket holds when the hook mounts. */
  draft: Partial<OrderTicketDraftStore>;
  /** The tick the ticket sees; absent = no quote has arrived. */
  quote?: QuoteSnapshot;
  /** The symbol's tick size, which the shifted exits snap to. */
  tickSize?: number;
}

interface EntryEffectsRig {
  /** The prices the draft holds after the last commit. */
  prices(): TicketPrices;
  /** Replaces the tick the mounted hook reads and commits a render. */
  setQuote(quote: QuoteSnapshot): void;
  /** Writes draft fields and commits a render, as the ticket's own actions would. */
  applyDraft(patch: Partial<OrderTicketDraftStore>): void;
  /** Unmounts the hook, as closing the ticket does. */
  close(): void;
}

/** Mounts the entry effects over a real ticket draft, feeding the hook the fields the ticket reads. */
function mountEntryEffects(options: EntryEffectsOptions): EntryEffectsRig {
  const stores = createOrderTicketStores();
  stores.draft.setState(options.draft);
  const tick: { quote: QuoteSnapshot | undefined } = { quote: options.quote };
  let revision = 0;
  const hook = renderHook(
    ({ revision: committed }: { revision: number }) => {
      const draft = stores.draft.getState();
      useOrderTicketEntryEffects({
        riskSide: draft.riskSide,
        entry: draft.entry,
        orderKind: draft.orderKind,
        priceMode: draft.priceMode,
        stagedOnChart: draft.stagedOnChart,
        stagedDragging: draft.stagedDragging,
        ticketStage: draft.ticketStage,
        stopLoss: draft.stopLoss,
        takeProfit: draft.takeProfit,
        tickSize: options.tickSize,
        quote: tick.quote,
        setEntry: stores.setters.draft.setEntry,
        setStopLoss: stores.setters.draft.setStopLoss,
        setTakeProfit: stores.setters.draft.setTakeProfit,
      });
      return committed;
    },
    { initialProps: { revision } },
  );
  const commit = () => {
    revision += 1;
    act(() => {
      hook.rerender({ revision });
    });
  };
  return {
    prices: () => {
      const { entry, stopLoss, takeProfit } = stores.draft.getState();
      return { entry, stopLoss, takeProfit };
    },
    setQuote: (quote) => {
      tick.quote = quote;
      commit();
    },
    applyDraft: (patch) => {
      stores.draft.setState(patch);
      commit();
    },
    close: () => {
      act(() => {
        hook.unmount();
      });
    },
  };
}

test('a staged edit market ticket follows the quote and moves both exits by the same delta', () => {
  const rig = mountEntryEffects({ draft: STAGED_EDIT_DRAFT, quote: QUOTE });

  expect(rig.prices()).toStrictEqual(SHIFTED_PRICES);
});

/** Tickets outside the staged edit path, whose draft a tick may reseed only when the selection changed. */
const STAGED_OFF_CASES: readonly { name: string; draft: Partial<OrderTicketDraftStore> }[] = [
  { name: 'an unstaged edit ticket', draft: { stagedOnChart: false, ticketStage: 'edit' } },
  { name: 'a staged review ticket', draft: { stagedOnChart: true, ticketStage: 'review' } },
];

for (const ticketCase of STAGED_OFF_CASES) {
  test(`${ticketCase.name} keeps its draft when its selection did not change`, () => {
    const rig = mountEntryEffects({ draft: { ...STAGED_EDIT_DRAFT, ...ticketCase.draft }, quote: QUOTE });

    expect(rig.prices()).toStrictEqual(DRAFT_PRICES);
  });
}

test('an unstaged ticket whose side changed moves the entry to the new side price and keeps its exits', () => {
  const rig = mountEntryEffects({
    draft: { ...STAGED_EDIT_DRAFT, riskSide: 'sell', stagedOnChart: false },
    quote: QUOTE,
  });

  expect(rig.prices()).toStrictEqual(DRAFT_PRICES);

  rig.applyDraft({ riskSide: 'buy' });

  expect(rig.prices()).toStrictEqual(RESEEDED_PRICES);
});

/** Previous entries that are no usable price: the seed rewrites the entry and leaves both exits alone. */
const SEED_REPLACED_ENTRY_CASES: readonly { name: string; entry: string }[] = [
  { name: 'a zero entry', entry: '0' },
  { name: 'a negative entry', entry: '-1' },
  { name: 'a non-numeric entry', entry: 'abc' },
];

for (const entryCase of SEED_REPLACED_ENTRY_CASES) {
  test(`a staged edit ticket with ${entryCase.name} seeds the entry at the ask and keeps its exits`, () => {
    const rig = mountEntryEffects({
      draft: { ...STAGED_EDIT_DRAFT, entry: entryCase.entry },
      quote: QUOTE,
    });

    expect(rig.prices()).toStrictEqual(RESEEDED_PRICES);
  });
}

test('a staged edit ticket already at the ask leaves its exits as they stand', () => {
  const rig = mountEntryEffects({ draft: { ...STAGED_EDIT_DRAFT, entry: '1.10100' }, quote: QUOTE });

  expect(rig.prices()).toStrictEqual(RESEEDED_PRICES);
});

test('a staged edit ticket keeps an exit at zero or below while the entry follows the ask', () => {
  const rig = mountEntryEffects({
    draft: { ...STAGED_EDIT_DRAFT, stopLoss: '0', takeProfit: '-1' },
    quote: QUOTE,
  });

  expect(rig.prices()).toStrictEqual({ entry: '1.10100', stopLoss: '0', takeProfit: '-1' });
});

test('a later quote tick moves the entry and both exits again', () => {
  const rig = mountEntryEffects({ draft: STAGED_EDIT_DRAFT, quote: QUOTE });
  expect(rig.prices()).toStrictEqual(SHIFTED_PRICES);

  rig.setQuote({ ...QUOTE, ask: '1.10150' });

  expect(rig.prices()).toStrictEqual({ entry: '1.10150', stopLoss: '1.0965', takeProfit: '1.1365' });
});

test('the shifted exits snap to the tick size the ticket passes', () => {
  const rig = mountEntryEffects({ draft: STAGED_EDIT_DRAFT, quote: QUOTE, tickSize: 0.005 });

  expect(rig.prices()).toStrictEqual({ entry: '1.10100', stopLoss: '1.095', takeProfit: '1.135' });
});

test('unmounting the ticket writes nothing more to the draft', () => {
  const rig = mountEntryEffects({ draft: STAGED_EDIT_DRAFT, quote: QUOTE });
  expect(rig.prices()).toStrictEqual(SHIFTED_PRICES);

  rig.close();

  expect(rig.prices()).toStrictEqual(SHIFTED_PRICES);
});
