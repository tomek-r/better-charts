// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useMemo, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import {
  OrderTicketStoresContext,
  useOrderTicketActions,
  useOrderTicketStores,
  type TicketActions,
} from '../src/features/order-ticket/draft/orderTicketContext';
import type { OrderTicketDraftStore, OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import { OrderTicketExits } from '../src/features/order-ticket/exits/OrderTicketExits';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { createTicketTree } from './helpers/ticketTree';
import { marketSnapshotOf, testSymbolOf } from './helpers/tradingData';

/**
 * The instrument the exits read: two digits and a tick that is also its point, so the twenty-tick
 * stop-distance floor is exactly 5.00 price units and every distance below lands on a clean value.
 */
const INSTRUMENT = testSymbolOf({ tickSize: '0.25', pointSize: '0.25' });

const SYMBOL = INSTRUMENT.symbol;

/** The hint the body shows while the instrument carries no usable tick size. */
const TICK_SIZE_HINT = 'Tick size unknown — ticks⇄price conversion disabled.';

/** The title a swap button carries while the tick size is unknown. */
const SWAP_DISABLED_TITLE = 'Tick size unknown — conversion disabled';

/** One exit row of the section, with the draft fields its own two callbacks write. */
const EXIT_ROWS = [
  {
    label: 'Take profit',
    kind: 'tp',
    onField: 'tpOn',
    otherOnField: 'slOn',
    unitField: 'tpUnit',
    otherUnitField: 'slUnit',
  },
  {
    label: 'Stop loss',
    kind: 'sl',
    onField: 'slOn',
    otherOnField: 'tpOn',
    unitField: 'slUnit',
    otherUnitField: 'tpUnit',
  },
] as const;

interface ExitsRig {
  /** The real ticket stores the mounted provider created. */
  readonly stores: OrderTicketStores;
  /** The bridge stores the section reads the instrument and the quote from. */
  readonly bridge: BridgeSessionStores;
  /** Every exit action the section reached, as `name(args)` strings, oldest first. */
  readonly calls: string[];
}

/** Wraps the ticket's real exit actions, recording the exact kind and value each call carries. */
function recordingActions(actions: TicketActions, calls: string[]): TicketActions {
  return {
    ...actions,
    toggleExit: (kind: 'sl' | 'tp', on: boolean) => {
      calls.push(`toggleExit(${kind}, ${on})`);
      actions.toggleExit(kind, on);
    },
    applyExitTicks: (kind: 'sl' | 'tp', text: string) => {
      calls.push(`applyExitTicks(${kind}, ${text})`);
      actions.applyExitTicks(kind, text);
    },
    swapExitUnit: (kind: 'sl' | 'tp') => {
      calls.push(`swapExitUnit(${kind})`);
      actions.swapExitUnit(kind);
    },
  };
}

/** Hands the section the real stores with recording actions, so its callbacks still write the draft. */
function RecordingActions({ calls, children }: { calls: string[]; children: ReactNode }) {
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const injection = useMemo(() => ({ stores, actions: recordingActions(actions, calls) }), [stores, actions, calls]);

  return <OrderTicketStoresContext value={injection}>{children}</OrderTicketStoresContext>;
}

/** Mounts the exits section inside the providers the ticket mounts it in. */
function renderExits(): ExitsRig {
  const tree = createTicketTree();
  const calls: string[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => (
    <tree.Providers>
      <RecordingActions calls={calls}>{children}</RecordingActions>
    </tree.Providers>
  );
  render(<OrderTicketExits />, { wrapper });
  return { stores: tree.stores, bridge: tree.session.stores, calls };
}

/**
 * Puts the ticket in a known state: the instrument the guards measure against, a Buy market entry of
 * 100 and price-denominated exits, then the ticket's own fields for the case at hand.
 */
function seedTicket(rig: ExitsRig, draft: Partial<OrderTicketDraftStore>, instrument: BrokerSymbol | undefined): void {
  act(() => {
    rig.bridge.market.setState({
      instrument,
      snapshot: marketSnapshotOf({ symbol: instrument?.symbol ?? SYMBOL, timeframe: undefined }),
    });
    rig.stores.draft.setState({
      riskSide: 'buy',
      entry: '100',
      orderKind: 'market',
      orderVolume: '0.10',
      tpUnit: 'price',
      slUnit: 'price',
      ...draft,
    });
  });
}

afterEach(cleanup);

/** `ticks` or `price` on each row: the tick view needs both the row's unit and a known tick size. */
interface TickModeCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly tpUnit: 'ticks' | 'price';
  readonly slUnit: 'ticks' | 'price';
  readonly tpInTicks: boolean;
  readonly slInTicks: boolean;
}

const TICK_MODE_CASES: readonly TickModeCase[] = [
  {
    name: 'a known tick size and both units in ticks',
    instrument: INSTRUMENT,
    tpUnit: 'ticks',
    slUnit: 'ticks',
    tpInTicks: true,
    slInTicks: true,
  },
  {
    name: 'a known tick size and both units in price',
    instrument: INSTRUMENT,
    tpUnit: 'price',
    slUnit: 'price',
    tpInTicks: false,
    slInTicks: false,
  },
  {
    name: 'a known tick size, the take profit in ticks and the stop loss in price',
    instrument: INSTRUMENT,
    tpUnit: 'ticks',
    slUnit: 'price',
    tpInTicks: true,
    slInTicks: false,
  },
  {
    name: 'a known tick size, the take profit in price and the stop loss in ticks',
    instrument: INSTRUMENT,
    tpUnit: 'price',
    slUnit: 'ticks',
    tpInTicks: false,
    slInTicks: true,
  },
  {
    name: 'a tick size that is not a positive number and both units in ticks',
    instrument: { ...INSTRUMENT, tickSize: '0' },
    tpUnit: 'ticks',
    slUnit: 'ticks',
    tpInTicks: false,
    slInTicks: false,
  },
];

for (const ticket of TICK_MODE_CASES) {
  test(`the exit rows read ticks with ${ticket.name}`, () => {
    const rig = renderExits();
    seedTicket(rig, { tpOn: true, slOn: true, tpUnit: ticket.tpUnit, slUnit: ticket.slUnit }, ticket.instrument);

    for (const exit of EXIT_ROWS) {
      const inTicks = exit.kind === 'tp' ? ticket.tpInTicks : ticket.slInTicks;
      expect(screen.queryByLabelText(`${exit.label} ticks`) !== null, `${exit.label} ticks field`).toBe(inTicks);
      expect(screen.queryByLabelText(`${exit.label} price`) !== null, `${exit.label} price field`).toBe(!inTicks);
      const swapTo = inTicks ? 'price' : 'ticks';
      expect(screen.queryByLabelText(`Swap ${exit.label} input to ${swapTo}`) !== null).toBe(true);
    }
  });
}

/** The swap button of a row: enabled only while the instrument's tick size is known. */
interface SwapCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly swapDisabled: boolean;
}

const SWAP_CASES: readonly SwapCase[] = [
  { name: 'a known tick size', instrument: INSTRUMENT, swapDisabled: false },
  {
    name: 'a tick size that is not a positive number',
    instrument: { ...INSTRUMENT, tickSize: '0' },
    swapDisabled: true,
  },
];

for (const ticket of SWAP_CASES) {
  test(`the swap buttons are ${ticket.swapDisabled ? 'disabled' : 'enabled'} with ${ticket.name}`, () => {
    const rig = renderExits();
    seedTicket(rig, { tpOn: true, slOn: true }, ticket.instrument);

    for (const exit of EXIT_ROWS) {
      const swap = screen.getByLabelText(`Swap ${exit.label} input to ticks`);
      expect(swap.hasAttribute('disabled'), `${exit.label} swap disabled`).toBe(ticket.swapDisabled);
      const title = ticket.swapDisabled ? SWAP_DISABLED_TITLE : `Edit ${exit.label} in ticks`;
      expect(swap.getAttribute('title')).toBe(title);
    }
  });
}

/** One guarded ticket: both exits priced against the instrument's twenty-tick stop-distance floor. */
interface StopDistanceCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly stagedOnChart: boolean;
  readonly stopLoss: string;
  readonly takeProfit: string;
  readonly tpInvalid: boolean;
  readonly slInvalid: boolean;
}

const STOP_DISTANCE_CASES: readonly StopDistanceCase[] = [
  {
    name: 'both exits exactly at the minimum distance',
    instrument: INSTRUMENT,
    stagedOnChart: true,
    stopLoss: '95',
    takeProfit: '105',
    tpInvalid: true,
    slInvalid: true,
  },
  {
    name: 'both exits a quarter beyond the minimum distance',
    instrument: INSTRUMENT,
    stagedOnChart: true,
    stopLoss: '94.75',
    takeProfit: '105.25',
    tpInvalid: false,
    slInvalid: false,
  },
  {
    name: 'both exits too close on an unstaged ticket',
    instrument: INSTRUMENT,
    stagedOnChart: false,
    stopLoss: '95',
    takeProfit: '105',
    tpInvalid: false,
    slInvalid: false,
  },
  {
    name: 'both exits too close on an instrument whose point size is zero',
    instrument: { ...INSTRUMENT, pointSize: '0' },
    stagedOnChart: true,
    stopLoss: '95',
    takeProfit: '105',
    tpInvalid: false,
    slInvalid: false,
  },
  {
    name: 'both exits too close on a symbol with no instrument yet',
    instrument: undefined,
    stagedOnChart: true,
    stopLoss: '95',
    takeProfit: '105',
    tpInvalid: false,
    slInvalid: false,
  },
];

for (const ticket of STOP_DISTANCE_CASES) {
  test(`the stop-distance guard marks prices invalid for ${ticket.name}`, () => {
    const rig = renderExits();
    seedTicket(
      rig,
      {
        slOn: true,
        tpOn: true,
        stopLoss: ticket.stopLoss,
        takeProfit: ticket.takeProfit,
        stagedOnChart: ticket.stagedOnChart,
      },
      ticket.instrument,
    );

    expect(screen.getByLabelText('Take profit price').className, 'take profit price class').toBe(
      ticket.tpInvalid ? 'ticket-value invalid' : 'ticket-value',
    );
    expect(screen.getByLabelText('Stop loss price').className, 'stop loss price class').toBe(
      ticket.slInvalid ? 'ticket-value invalid' : 'ticket-value',
    );
  });
}

/** The risk-reward hint: only a ticket with both exits priced shows one. */
interface RiskRewardCase {
  readonly name: string;
  readonly draft: Partial<OrderTicketDraftStore>;
  readonly label: string | undefined;
}

const RISK_REWARD_CASES: readonly RiskRewardCase[] = [
  {
    name: 'both exits set',
    draft: { slOn: true, tpOn: true, stopLoss: '95', takeProfit: '110' },
    label: '2.00',
  },
  {
    name: 'both exits on without a take profit level',
    draft: { slOn: true, tpOn: true, stopLoss: '95', takeProfit: '' },
    label: undefined,
  },
  {
    name: 'both exits on without a stop loss level',
    draft: { slOn: true, tpOn: true, stopLoss: '', takeProfit: '110' },
    label: undefined,
  },
  {
    name: 'only the take profit switched on',
    draft: { slOn: false, tpOn: true, stopLoss: '95', takeProfit: '110' },
    label: undefined,
  },
  {
    name: 'neither exit switched on',
    draft: { slOn: false, tpOn: false, stopLoss: '95', takeProfit: '110' },
    label: undefined,
  },
];

for (const ticket of RISK_REWARD_CASES) {
  test(`the risk-reward hint follows ${ticket.name}`, () => {
    const rig = renderExits();
    seedTicket(rig, ticket.draft, INSTRUMENT);

    const hint = screen.queryByText(/^RR/);
    if (ticket.label === undefined) {
      expect(hint, 'risk-reward hint').toBeNull();
      return;
    }
    expect(hint?.textContent).toBe(`RR ${ticket.label}`);
    expect(hint?.className).toBe('ticket-hint ticket-risk-reward');
  });
}

/** The tick-size hint: shown on every ticket whose instrument carries no usable tick size. */
interface TickHintCase {
  readonly name: string;
  readonly instrument: BrokerSymbol | undefined;
  readonly hintShown: boolean;
}

const TICK_HINT_CASES: readonly TickHintCase[] = [
  { name: 'an instrument with a usable tick size', instrument: INSTRUMENT, hintShown: false },
  { name: 'an instrument whose tick size is zero', instrument: { ...INSTRUMENT, tickSize: '0' }, hintShown: true },
  { name: 'a symbol with no instrument yet', instrument: undefined, hintShown: true },
];

for (const ticket of TICK_HINT_CASES) {
  test(`the tick size hint follows ${ticket.name}`, () => {
    const rig = renderExits();
    seedTicket(rig, {}, ticket.instrument);

    const hint = screen.queryByText(TICK_SIZE_HINT);
    if (!ticket.hintShown) {
      expect(hint, 'tick size hint').toBeNull();
      return;
    }
    expect(hint?.textContent).toBe(TICK_SIZE_HINT);
    expect(hint?.className).toBe('ticket-hint');
  });
}

for (const exit of EXIT_ROWS) {
  test(`the ${exit.label} switch reports its own exit toggled on and off`, () => {
    const rig = renderExits();
    seedTicket(rig, {}, INSTRUMENT);
    const toggle = screen.getByLabelText(`${exit.label} enabled`);

    fireEvent.click(toggle);
    expect(rig.calls).toEqual([`toggleExit(${exit.kind}, true)`]);
    expect(rig.stores.draft.getState()[exit.onField], `${exit.kind} switch on`).toBe(true);
    expect(rig.stores.draft.getState()[exit.otherOnField], `other switch off`).toBe(false);

    fireEvent.click(toggle);
    expect(rig.calls).toEqual([`toggleExit(${exit.kind}, true)`, `toggleExit(${exit.kind}, false)`]);
    expect(rig.stores.draft.getState()[exit.onField], `${exit.kind} switch off`).toBe(false);
  });
}

for (const exit of EXIT_ROWS) {
  test(`typing a tick count in the ${exit.label} row writes that exit's price`, () => {
    const rig = renderExits();
    seedTicket(
      rig,
      { tpOn: true, slOn: true, tpUnit: 'ticks', slUnit: 'ticks', takeProfit: '100.00', stopLoss: '100.00' },
      INSTRUMENT,
    );

    fireEvent.change(screen.getByLabelText(`${exit.label} ticks`), { target: { value: '8' } });

    expect(rig.calls).toEqual([`applyExitTicks(${exit.kind}, 8)`]);
    // Eight ticks of 0.25 from the 100.00 entry: the take profit moves up to 102, the stop loss down to 98.
    const movedPrice = exit.kind === 'tp' ? '102' : '98';
    const draft = rig.stores.draft.getState();
    expect(draft.takeProfit, 'take profit').toBe(exit.kind === 'tp' ? movedPrice : '100.00');
    expect(draft.stopLoss, 'stop loss').toBe(exit.kind === 'sl' ? movedPrice : '100.00');
  });
}

for (const exit of EXIT_ROWS) {
  test(`the ${exit.label} swap button flips only that exit's unit`, () => {
    const rig = renderExits();
    seedTicket(rig, { tpOn: true, slOn: true, tpUnit: 'ticks', slUnit: 'ticks' }, INSTRUMENT);

    fireEvent.click(screen.getByLabelText(`Swap ${exit.label} input to price`));

    expect(rig.calls).toEqual([`swapExitUnit(${exit.kind})`]);
    expect(rig.stores.draft.getState()[exit.unitField], `${exit.kind} unit`).toBe('price');
    expect(rig.stores.draft.getState()[exit.otherUnitField], 'other unit').toBe('ticks');
  });
}
