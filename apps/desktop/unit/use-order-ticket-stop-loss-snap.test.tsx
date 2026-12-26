// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import { useOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { StopLossBand } from '../src/features/order-ticket/stagedOrder/stopLossBand';
import { useOrderTicketStopLossSnap } from '../src/features/order-ticket/stagedOrder/useOrderTicketStopLossSnap';
import { createTicketTree } from './helpers/ticketTree';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

/** The buy band the ticket sizes against: stops sit between the far 0.98 and the near 1.09 edge. */
const BUY_BAND: StopLossBand = {
  nearPrice: 1.09,
  farPrice: 0.98,
  empty: false,
  emptyHint: 'Risk is too low for 0.01 units at any allowed SL distance',
};

/** The same band with no price satisfying both edges. */
const EMPTY_BAND: StopLossBand = { ...BUY_BAND, empty: true };

/** A band whose near edge needs three digits to show its exact price. */
const FORMAT_BAND: StopLossBand = { ...BUY_BAND, nearPrice: 1.088 };

/** A band whose near edge is not on the 0.25 tick grid. */
const TICK_BAND: StopLossBand = { ...BUY_BAND, nearPrice: 1.4, farPrice: 1 };

/** A staged buy ticket whose 1.2 stop sits above the band and is free to snap. */
const STAGED_TICKET: Partial<OrderTicketDraftStore> = {
  slOn: true,
  riskSide: 'buy',
  ticketStage: 'edit',
  stagedDragging: false,
  stopLossEditing: false,
  stopLoss: '1.2',
};

interface SnapProps {
  readonly slBand: StopLossBand | undefined;
  readonly digits: number | undefined;
  readonly tickSize?: number | undefined;
}

const DEFAULT_PROPS: SnapProps = { slBand: BUY_BAND, digits: 2 };

interface SnapRig {
  readonly stores: OrderTicketStores;
  rerender(props: SnapProps): void;
}

/** Each case runs against its own simulated host; the ticket talks to it only through its commands. */
installTauriHostPerTest();

function useSnapProbe({ slBand, digits, tickSize }: SnapProps): OrderTicketStores {
  const stores = useOrderTicketStores();
  useOrderTicketStopLossSnap(slBand, digits, tickSize);
  return stores;
}

function renderSnap(props: SnapProps = DEFAULT_PROPS, draft: Partial<OrderTicketDraftStore> = STAGED_TICKET): SnapRig {
  const tree = createTicketTree();
  const hook = renderHook((input: SnapProps) => useSnapProbe(input), {
    wrapper: tree.Providers,
    initialProps: props,
  });
  const stores = hook.result.current;
  act(() => {
    stores.draft.setState(draft);
  });
  return {
    stores,
    rerender: (next) => hook.rerender(next),
  };
}

function patchDraft(rig: SnapRig, patch: Partial<OrderTicketDraftStore>): void {
  act(() => {
    rig.stores.draft.setState(patch);
  });
}

function stopLossOf(rig: SnapRig): string {
  return rig.stores.draft.getState().stopLoss;
}

test('snaps a stop above the band to the near edge and leaves the rest of the draft alone', () => {
  const rig = renderSnap();

  expect(rig.stores.draft.getState()).toMatchObject({
    stopLoss: '1.09',
    stopLossEditing: false,
    slOn: true,
    riskSide: 'buy',
  });
});

test('snaps a stop below the band to the far edge', () => {
  const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, stopLoss: '0.9' });

  expect(stopLossOf(rig)).toBe('0.98');
});

test('formats the snapped stop on the tick size when one is supplied', () => {
  const rig = renderSnap({ slBand: TICK_BAND, digits: 2, tickSize: 0.25 }, { ...STAGED_TICKET, stopLoss: '1.6' });

  expect(stopLossOf(rig)).toBe('1.5');
});

const INSIDE_BAND_STOPS = ['0.980', '1.050', '1.090'] as const;

for (const stopLoss of INSIDE_BAND_STOPS) {
  test(`does not rewrite a stop inside the band (${stopLoss})`, () => {
    const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, stopLoss });

    expect(stopLossOf(rig)).toBe(stopLoss);
  });
}

interface GuardCase {
  readonly name: string;
  readonly props?: SnapProps;
  readonly draft?: Partial<OrderTicketDraftStore>;
}

const GUARD_CASES: readonly GuardCase[] = [
  { name: 'the band is undefined', props: { ...DEFAULT_PROPS, slBand: undefined } },
  { name: 'the band is empty', props: { ...DEFAULT_PROPS, slBand: EMPTY_BAND } },
  { name: 'the digits are undefined', props: { ...DEFAULT_PROPS, digits: undefined } },
  { name: 'the risk side is empty', draft: { riskSide: '' } },
  { name: 'the ticket is in review', draft: { ticketStage: 'review' } },
  { name: 'the staged widget is being dragged', draft: { stagedDragging: true } },
];

for (const guard of GUARD_CASES) {
  test(`leaves the stop alone while ${guard.name}`, () => {
    const rig = renderSnap(guard.props ?? DEFAULT_PROPS, { ...STAGED_TICKET, ...(guard.draft ?? {}) });

    expect(stopLossOf(rig)).toBe('1.2');
  });
}

test('holds the stop while its input is being edited and snaps once editing ends', () => {
  const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, stopLossEditing: true });

  expect(stopLossOf(rig)).toBe('1.2');

  patchDraft(rig, { stopLossEditing: false });
  expect(stopLossOf(rig)).toBe('1.09');
});

test('clears the editing hold when the stop loss is disabled without snapping the stop', () => {
  const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, slOn: false, stopLossEditing: true });

  expect(rig.stores.draft.getState().stopLossEditing).toBe(false);
  expect(stopLossOf(rig)).toBe('1.2');
});

test('does not snap the stop while the stop loss is disabled', () => {
  const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, slOn: false });

  expect(rig.stores.draft.getState().stopLossEditing).toBe(false);
  expect(stopLossOf(rig)).toBe('1.2');
});

interface InvalidStopCase {
  readonly name: string;
  readonly stopLoss: string;
}

const INVALID_STOPS: readonly InvalidStopCase[] = [
  { name: 'an empty stop', stopLoss: '' },
  { name: 'a blank stop', stopLoss: '   ' },
  { name: 'a zero stop', stopLoss: '0' },
  { name: 'a negative stop', stopLoss: '-1' },
  { name: 'an infinite stop', stopLoss: 'Infinity' },
  { name: 'a NaN stop', stopLoss: 'NaN' },
];

for (const invalid of INVALID_STOPS) {
  test(`does not snap ${invalid.name}`, () => {
    const rig = renderSnap(DEFAULT_PROPS, { ...STAGED_TICKET, stopLoss: invalid.stopLoss });

    expect(stopLossOf(rig)).toBe(invalid.stopLoss);
  });
}

interface DependencyCase {
  readonly name: string;
  readonly props?: SnapProps;
  readonly draft?: Partial<OrderTicketDraftStore>;
  change(rig: SnapRig): void;
  readonly expected: string;
}

const DEPENDENCY_CASES: readonly DependencyCase[] = [
  {
    name: 'the band arrives',
    props: { slBand: undefined, digits: 2 },
    change: (rig) => rig.rerender({ slBand: BUY_BAND, digits: 2 }),
    expected: '1.09',
  },
  {
    name: 'the digits arrive',
    props: { slBand: BUY_BAND, digits: undefined },
    change: (rig) => rig.rerender({ slBand: BUY_BAND, digits: 2 }),
    expected: '1.09',
  },
  {
    name: 'the digits change precision',
    props: { slBand: FORMAT_BAND, digits: 2 },
    change: (rig) => rig.rerender({ slBand: FORMAT_BAND, digits: 3 }),
    expected: '1.088',
  },
  {
    name: 'the tick size changes',
    props: { slBand: TICK_BAND, digits: 2, tickSize: 0.25 },
    draft: { stopLoss: '1.6' },
    change: (rig) => rig.rerender({ slBand: TICK_BAND, digits: 2, tickSize: undefined }),
    expected: '1.4',
  },
  {
    name: 'the stop-loss switch turns on',
    draft: { slOn: false },
    change: (rig) => patchDraft(rig, { slOn: true }),
    expected: '1.09',
  },
  {
    name: 'the risk side is chosen',
    draft: { riskSide: '' },
    change: (rig) => patchDraft(rig, { riskSide: 'buy' }),
    expected: '1.09',
  },
  {
    name: 'the ticket returns to edit',
    draft: { ticketStage: 'review' },
    change: (rig) => patchDraft(rig, { ticketStage: 'edit' }),
    expected: '1.09',
  },
  {
    name: 'the staged drag ends',
    draft: { stagedDragging: true },
    change: (rig) => patchDraft(rig, { stagedDragging: false }),
    expected: '1.09',
  },
  {
    name: 'the stop text moves out of the band',
    draft: { stopLoss: '1.050' },
    change: (rig) => patchDraft(rig, { stopLoss: '1.2' }),
    expected: '1.09',
  },
  {
    name: 'the editing hold is released',
    draft: { stopLossEditing: true },
    change: (rig) => patchDraft(rig, { stopLossEditing: false }),
    expected: '1.09',
  },
];

for (const dependency of DEPENDENCY_CASES) {
  test(`re-snaps after ${dependency.name}`, () => {
    const rig = renderSnap(dependency.props ?? DEFAULT_PROPS, { ...STAGED_TICKET, ...(dependency.draft ?? {}) });

    dependency.change(rig);

    expect(stopLossOf(rig)).toBe(dependency.expected);
  });
}
