// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketEntryEffectsInput } from '../src/features/order-ticket/pricing/useOrderTicketEntryEffects';
import { useOrderTicketEntryRuntime } from '../src/features/order-ticket/pricing/useOrderTicketEntryRuntime';
import type { QuoteSnapshot } from '../src/shared/bridge/types';
import { TicketAppProviders } from './helpers/ticketAppProviders';

/** A live quote the runtime forwards untouched. */
const QUOTE: QuoteSnapshot = {
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  bid: '1.08500',
  ask: '1.08520',
  last: '1.08510',
  volume: 12,
  volumeReal: '0.00',
  flags: 0,
};

/** A second quote for rerenders, so a stale prop cannot pass for the fresh one. */
const NEXT_QUOTE: QuoteSnapshot = {
  ...QUOTE,
  symbol: 'GBPUSD',
  timeMs: 1_700_000_001_000,
  bid: '1.27000',
  ask: '1.27020',
  last: '1.27010',
  volume: 4,
};

const TICK_SIZE = 0.00001;

const readCurrentQuote = (): QuoteSnapshot => QUOTE;

/** The staged draft the runtime selects, with values unlike the store defaults. */
const DRAFT_BASE: Partial<OrderTicketDraftStore> = {
  riskSide: 'sell',
  entry: '1.08500',
  orderKind: 'limit',
  stopLoss: '1.09000',
  takeProfit: '1.08000',
  stagedOnChart: true,
  ticketStage: 'review',
  priceMode: 'absolute',
  stagedDragging: false,
};

/** Every field the runtime returns, including the optional ones it always sets. */
const RUNTIME_KEYS = [
  'riskSide',
  'entry',
  'orderKind',
  'stopLoss',
  'takeProfit',
  'stagedOnChart',
  'ticketStage',
  'priceMode',
  'stagedDragging',
  'quote',
  'tickSize',
  'getCurrentQuote',
  'setEntry',
  'setStopLoss',
  'setTakeProfit',
] as const;

const RUNTIME_SETTER_NAMES = ['setEntry', 'setStopLoss', 'setTakeProfit'] as const;

/** The selected draft fields at mount, and after the staged draft is written. */
const DRAFT_FIELD_CASES: readonly {
  readonly name: keyof OrderTicketEntryEffectsInput;
  readonly initial: unknown;
  readonly staged: unknown;
}[] = [
  { name: 'riskSide', initial: '', staged: 'sell' },
  { name: 'entry', initial: '', staged: '1.08500' },
  { name: 'orderKind', initial: 'market', staged: 'limit' },
  { name: 'stopLoss', initial: '', staged: '1.09000' },
  { name: 'takeProfit', initial: '', staged: '1.08000' },
  { name: 'stagedOnChart', initial: false, staged: true },
  { name: 'ticketStage', initial: 'edit', staged: 'review' },
  { name: 'priceMode', initial: 'absolute', staged: 'absolute' },
  { name: 'stagedDragging', initial: false, staged: false },
];

interface SelectedDraftWrite {
  readonly name: string;
  readonly write: (stores: OrderTicketStores) => void;
  readonly read: (runtime: OrderTicketEntryEffectsInput) => unknown;
  readonly expected: unknown;
}

/** One write per selected draft field, each moving the value away from DRAFT_BASE. */
const SELECTED_DRAFT_WRITES: readonly SelectedDraftWrite[] = [
  {
    name: 'riskSide',
    write: (stores) => stores.setters.draft.setRiskSide('buy'),
    read: (runtime) => runtime.riskSide,
    expected: 'buy',
  },
  {
    name: 'entry',
    write: (stores) => stores.setters.draft.setEntry('1.08600'),
    read: (runtime) => runtime.entry,
    expected: '1.08600',
  },
  {
    name: 'orderKind',
    write: (stores) => stores.setters.draft.setOrderKind('stop'),
    read: (runtime) => runtime.orderKind,
    expected: 'stop',
  },
  {
    name: 'stopLoss',
    write: (stores) => stores.setters.draft.setStopLoss('1.08800'),
    read: (runtime) => runtime.stopLoss,
    expected: '1.08800',
  },
  {
    name: 'takeProfit',
    write: (stores) => stores.setters.draft.setTakeProfit('1.09200'),
    read: (runtime) => runtime.takeProfit,
    expected: '1.09200',
  },
  {
    name: 'stagedOnChart',
    write: (stores) => stores.setters.draft.setStagedOnChart(false),
    read: (runtime) => runtime.stagedOnChart,
    expected: false,
  },
  {
    name: 'ticketStage',
    write: (stores) => stores.setters.draft.setTicketStage('edit'),
    read: (runtime) => runtime.ticketStage,
    expected: 'edit',
  },
  {
    name: 'priceMode',
    write: (stores) => stores.setters.draft.setPriceMode('offset'),
    read: (runtime) => runtime.priceMode,
    expected: 'offset',
  },
  {
    name: 'stagedDragging',
    write: (stores) => stores.setters.draft.setStagedDragging(true),
    read: (runtime) => runtime.stagedDragging,
    expected: true,
  },
];

interface UnselectedDraftWrite {
  readonly name: string;
  readonly write: (stores: OrderTicketStores) => void;
  readonly read: (draft: OrderTicketDraftStore) => unknown;
  readonly expected: unknown;
}

/** Every draft field outside the runtime's selection, each written to a value unlike its base. */
const UNSELECTED_DRAFT_WRITES: readonly UnselectedDraftWrite[] = [
  {
    name: 'draftVersion',
    write: (stores) => stores.setters.draft.setDraftVersion(1),
    read: (draft) => draft.draftVersion,
    expected: 1,
  },
  {
    name: 'equityAllocationPercent',
    write: (stores) => stores.setters.draft.setEquityAllocationPercent('35'),
    read: (draft) => draft.equityAllocationPercent,
    expected: '35',
  },
  {
    name: 'riskAmount',
    write: (stores) => stores.setters.draft.setRiskAmount('100.00'),
    read: (draft) => draft.riskAmount,
    expected: '100.00',
  },
  {
    name: 'timeInForce',
    write: (stores) => stores.setters.draft.setTimeInForce('day'),
    read: (draft) => draft.timeInForce,
    expected: 'day',
  },
  {
    name: 'limitPrice',
    write: (stores) => stores.setters.draft.setLimitPrice('1.08400'),
    read: (draft) => draft.limitPrice,
    expected: '1.08400',
  },
  {
    name: 'priceReference',
    write: (stores) => stores.setters.draft.setPriceReference('bid'),
    read: (draft) => draft.priceReference,
    expected: 'bid',
  },
  {
    name: 'priceOffset',
    write: (stores) => stores.setters.draft.setPriceOffset('25'),
    read: (draft) => draft.priceOffset,
    expected: '25',
  },
  {
    name: 'unitsMode',
    write: (stores) => stores.setters.draft.setUnitsMode('money'),
    read: (draft) => draft.unitsMode,
    expected: 'money',
  },
  {
    name: 'tpOn',
    write: (stores) => stores.setters.draft.setTpOn(true),
    read: (draft) => draft.tpOn,
    expected: true,
  },
  {
    name: 'slOn',
    write: (stores) => stores.setters.draft.setSlOn(true),
    read: (draft) => draft.slOn,
    expected: true,
  },
  {
    name: 'slUnit',
    write: (stores) => stores.setters.draft.setSlUnit('price'),
    read: (draft) => draft.slUnit,
    expected: 'price',
  },
  {
    name: 'tpUnit',
    write: (stores) => stores.setters.draft.setTpUnit('price'),
    read: (draft) => draft.tpUnit,
    expected: 'price',
  },
  {
    name: 'dragSlMoney',
    write: (stores) => stores.setters.draft.setDragSlMoney('-$10.00'),
    read: (draft) => draft.dragSlMoney,
    expected: '-$10.00',
  },
  {
    name: 'stopLossEditing',
    write: (stores) => stores.setters.draft.setStopLossEditing(true),
    read: (draft) => draft.stopLossEditing,
    expected: true,
  },
  {
    name: 'orderVolume',
    write: (stores) => stores.setters.draft.setOrderVolume('0.50'),
    read: (draft) => draft.orderVolume,
    expected: '0.50',
  },
  {
    name: 'volumeManual',
    write: (stores) => stores.setters.draft.setVolumeManual(true),
    read: (draft) => draft.volumeManual,
    expected: true,
  },
];

interface RuntimeSetterCall {
  readonly name: (typeof RUNTIME_SETTER_NAMES)[number];
  readonly value: string;
  readonly draftField: 'entry' | 'stopLoss' | 'takeProfit';
}

const RUNTIME_SETTER_CALLS: readonly RuntimeSetterCall[] = [
  { name: 'setEntry', value: '1.08700', draftField: 'entry' },
  { name: 'setStopLoss', value: '1.08400', draftField: 'stopLoss' },
  { name: 'setTakeProfit', value: '1.09400', draftField: 'takeProfit' },
];

interface RuntimeProps {
  readonly quote: QuoteSnapshot | undefined;
  readonly tickSize?: number;
  readonly getCurrentQuote?: () => QuoteSnapshot | undefined;
}

interface EntryRuntimeView {
  readonly runtime: OrderTicketEntryEffectsInput;
  readonly stores: OrderTicketStores;
}

function renderEntryRuntime(initialProps: RuntimeProps) {
  return renderHook(
    (props: RuntimeProps): EntryRuntimeView => ({
      runtime: useOrderTicketEntryRuntime(props),
      stores: useOrderTicketStores(),
    }),
    { wrapper: TicketAppProviders, initialProps },
  );
}

/** Mounts the runtime on a ticket already holding DRAFT_BASE, so a case starts from the draft it selects. */
function renderStagedEntryRuntime(initialProps: RuntimeProps) {
  const hook = renderEntryRuntime(initialProps);
  act(() => {
    hook.result.current.stores.draft.setState(DRAFT_BASE);
  });
  return hook;
}

function expectRuntimeKeys(runtime: OrderTicketEntryEffectsInput): void {
  expect(runtime).toBeDefined();
  expect(Object.keys(runtime).sort()).toEqual([...RUNTIME_KEYS].sort());
}

function expectDraftFields(runtime: OrderTicketEntryEffectsInput, state: 'initial' | 'staged'): void {
  for (const fieldCase of DRAFT_FIELD_CASES) {
    expect(runtime[fieldCase.name], fieldCase.name).toBe(fieldCase[state]);
  }
}

function expectRuntimeSetters(runtime: OrderTicketEntryEffectsInput, stores: OrderTicketStores): void {
  for (const setterName of RUNTIME_SETTER_NAMES) {
    expect(runtime[setterName], setterName).toBe(stores.setters.draft[setterName]);
  }
}

afterEach(cleanup);

test('returns the selected draft geometry with the inputs and draft setters', () => {
  const hook = renderEntryRuntime({ quote: QUOTE, tickSize: TICK_SIZE, getCurrentQuote: readCurrentQuote });
  const { stores } = hook.result.current;
  const initial = hook.result.current.runtime;

  expectRuntimeKeys(initial);
  expectDraftFields(initial, 'initial');
  expectRuntimeSetters(initial, stores);
  expect(initial.quote).toBe(QUOTE);
  expect(initial.tickSize).toBe(TICK_SIZE);
  expect(initial.getCurrentQuote).toBe(readCurrentQuote);
  expect(initial.getCurrentQuote?.()).toBe(QUOTE);

  act(() => {
    stores.draft.setState(DRAFT_BASE);
  });

  const staged = hook.result.current.runtime;
  expect(staged).not.toBe(initial);
  expectDraftFields(staged, 'staged');
  expectRuntimeSetters(staged, stores);
  expect(staged.quote).toBe(QUOTE);
  expect(staged.tickSize).toBe(TICK_SIZE);
  expect(staged.getCurrentQuote).toBe(readCurrentQuote);
});

test('keeps absent optional inputs as own undefined fields', () => {
  const hook = renderEntryRuntime({ quote: undefined });
  const runtime = hook.result.current.runtime;

  expectRuntimeKeys(runtime);
  expect(runtime.quote).toBeUndefined();
  expect(runtime.tickSize).toBeUndefined();
  expect(runtime.getCurrentQuote).toBeUndefined();
  expectDraftFields(runtime, 'initial');
});

test('forwards new inputs on rerender and clears optional inputs omitted next time', () => {
  const hook = renderEntryRuntime({ quote: QUOTE, tickSize: TICK_SIZE, getCurrentQuote: readCurrentQuote });
  const first = hook.result.current.runtime;

  hook.rerender({ quote: NEXT_QUOTE, tickSize: 0.5, getCurrentQuote: readCurrentQuote });
  const changed = hook.result.current.runtime;
  expect(changed).not.toBe(first);
  expect(changed.quote).toBe(NEXT_QUOTE);
  expect(changed.tickSize).toBe(0.5);
  expect(changed.getCurrentQuote).toBe(readCurrentQuote);

  hook.rerender({ quote: undefined });
  const cleared = hook.result.current.runtime;
  expect(cleared).not.toBe(changed);
  expectRuntimeKeys(cleared);
  expect(cleared.quote).toBeUndefined();
  expect(cleared.tickSize).toBeUndefined();
  expect(cleared.getCurrentQuote).toBeUndefined();
});

for (const selected of SELECTED_DRAFT_WRITES) {
  test(`re-renders with the new draft ${selected.name} when it changes`, () => {
    const hook = renderStagedEntryRuntime({ quote: QUOTE });
    const { stores } = hook.result.current;
    const before = hook.result.current.runtime;

    act(() => {
      selected.write(stores);
    });

    const after = hook.result.current.runtime;
    expect(after).not.toBe(before);
    expect(selected.read(after), selected.name).toBe(selected.expected);
  });
}

test('keeps the runtime identity when only draft fields it does not select change', () => {
  const hook = renderStagedEntryRuntime({ quote: QUOTE, tickSize: TICK_SIZE });
  const { stores } = hook.result.current;
  const before = hook.result.current.runtime;

  for (const unselected of UNSELECTED_DRAFT_WRITES) {
    act(() => {
      unselected.write(stores);
    });
    expect(unselected.read(stores.draft.getState()), unselected.name).toBe(unselected.expected);
    expect(hook.result.current.runtime, unselected.name).toBe(before);
  }

  expectRuntimeKeys(hook.result.current.runtime);
  expectDraftFields(hook.result.current.runtime, 'staged');
});

test('writes entry and exits through the draft store setters it forwards', () => {
  const hook = renderStagedEntryRuntime({ quote: QUOTE });
  const { stores } = hook.result.current;

  for (const setterCall of RUNTIME_SETTER_CALLS) {
    const before = hook.result.current.runtime;
    act(() => {
      hook.result.current.runtime[setterCall.name](setterCall.value);
    });
    const after = hook.result.current.runtime;
    expect(after, setterCall.name).not.toBe(before);
    expect(stores.draft.getState()[setterCall.draftField], setterCall.name).toBe(setterCall.value);
    expect(after[setterCall.draftField], setterCall.name).toBe(setterCall.value);
    expectRuntimeSetters(after, stores);
  }
});

test('stops watching the draft after unmount', () => {
  const hook = renderStagedEntryRuntime({ quote: QUOTE });
  const { stores } = hook.result.current;
  const last = hook.result.current.runtime;

  hook.unmount();
  act(() => {
    stores.setters.draft.setEntry('1.09900');
  });

  expect(stores.draft.getState().entry).toBe('1.09900');
  expect(hook.result.current.runtime).toBe(last);
});
