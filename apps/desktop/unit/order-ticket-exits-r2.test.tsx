// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { OrderTicketExits } from '../src/features/order-ticket/exits/OrderTicketExits';
import type { OrderTicketDraftStore } from '../src/features/order-ticket/draft/orderTicketStores';
import type { AccountSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { arrangeExitsScene, QUOTE, RICHER_PREVIEW, type ExitsScene, type ExitsStores } from './helpers/exitsScene';
import { createTicketTree } from './helpers/ticketTree';
import { accountOf, quoteOf } from './helpers/tradingData';

/** The next tick of that stream: both sides one point higher, so a listener of the quote sees a new object. */
const NEXT_QUOTE = quoteOf('TEST', '100.31', '100.41', { timeMs: 2 });

/** The mounted panel and the stores it reads, with the running count of the commits it made. */
interface ExitsRig extends ExitsStores {
  /** How many commits the profiled panel has made since the count was last reset. */
  readonly commits: { count: number };
}

/** The host each case runs against; the panel asks nothing of it, so any command would reject loudly. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  cleanup();
  host.restore();
});

/** Mounts the exits panel in the ticket the app mounts it in, counting every commit the panel makes. */
function renderPanel(): ExitsRig {
  const tree = createTicketTree();
  const commits = { count: 0 };
  render(
    <Profiler
      id="order-ticket-exits"
      onRender={() => {
        commits.count += 1;
      }}
    >
      <OrderTicketExits />
    </Profiler>,
    { wrapper: tree.Providers },
  );
  return { order: tree.stores, bridge: tree.session.stores, commits };
}

/** Runs one store write inside act and answers how many commits the panel made for it. */
function commitsFor(rig: ExitsRig, write: (rig: ExitsRig) => void): number {
  rig.commits.count = 0;
  act(() => {
    write(rig);
  });
  return rig.commits.count;
}

/** What a write the panel listens to must cost it: a commit when it is heard, not one when it is masked. */
function expectHeard(commits: number, heard: boolean, label: string): void {
  if (heard) {
    expect(commits, label).toBeGreaterThan(0);
    return;
  }
  expect(commits, label).toBe(0);
}

/** The two exit switches the panel's draft and broker selectors gate on: only both on lets a value through. */
const EXIT_GATES: readonly { name: string; draft: Partial<OrderTicketDraftStore>; heard: boolean }[] = [
  { name: 'both exits on', draft: { slOn: true, tpOn: true }, heard: true },
  { name: 'the stop loss off', draft: { slOn: false, tpOn: true }, heard: false },
  { name: 'the take profit off', draft: { slOn: true, tpOn: false }, heard: false },
  { name: 'both exits off', draft: { slOn: false, tpOn: false }, heard: false },
];

/** One draft or broker field the panel selects through the exit gate, with the write that changes it. */
const GATED_WRITES: readonly { name: string; write(rig: ExitsRig): void }[] = [
  { name: 'the draft version', write: (rig) => rig.order.draft.setState({ draftVersion: 9 }) },
  { name: 'the risk preview', write: (rig) => rig.order.broker.setState({ riskPreview: RICHER_PREVIEW }) },
  { name: 'the risk projection', write: (rig) => rig.order.broker.setState({ riskProjection: RICHER_PREVIEW }) },
];

for (const gate of EXIT_GATES) {
  for (const write of GATED_WRITES) {
    test(`${write.name} with ${gate.name} ${gate.heard ? 'reaches' : 'misses'} the panel`, () => {
      const rig = renderPanel();
      arrangeExitsScene(rig, { draft: gate.draft });

      expectHeard(commitsFor(rig, write.write), gate.heard, write.name);
    });
  }
}

/** One order the panel may or may not listen to the quote stream for. */
const QUOTE_GATES: readonly { name: string; draft: Partial<OrderTicketDraftStore>; heard: boolean }[] = [
  { name: 'a staged market order', draft: { orderKind: 'market', stagedOnChart: true }, heard: true },
  { name: 'a staged limit order', draft: { orderKind: 'limit', stagedOnChart: true }, heard: false },
  { name: 'an unstaged market order', draft: { orderKind: 'market', stagedOnChart: false }, heard: false },
  { name: 'an unstaged limit order', draft: { orderKind: 'limit', stagedOnChart: false }, heard: false },
];

for (const gate of QUOTE_GATES) {
  test(`a quote tick ${gate.heard ? 'reaches' : 'misses'} the panel of ${gate.name}`, () => {
    const rig = renderPanel();
    arrangeExitsScene(rig, { draft: gate.draft, quote: QUOTE });

    const commits = commitsFor(rig, (panel) => panel.bridge.quote.setState({ quote: NEXT_QUOTE }));
    expectHeard(commits, gate.heard, gate.name);
  });
}

/** One exit row whose level would sit too close if the guard heard it, and the class it earns off and on. */
const OFF_LEVEL_CASES: readonly { name: string; scene: ExitsScene; field: string; className: string }[] = [
  {
    name: 'a limit stop loss that is off',
    scene: { draft: { slOn: false, orderKind: 'limit', stopLoss: '99.9', takeProfit: '101' } },
    field: 'Stop loss price',
    className: 'ticket-value',
  },
  {
    name: 'a limit stop loss that is on',
    scene: { draft: { slOn: true, orderKind: 'limit', stopLoss: '99.9', takeProfit: '101' } },
    field: 'Stop loss price',
    className: 'ticket-value invalid',
  },
  {
    name: 'a market take profit that is off',
    scene: { draft: { tpOn: false, takeProfit: '100.5' }, quote: QUOTE },
    field: 'Take profit price',
    className: 'ticket-value',
  },
  {
    name: 'a market take profit that is on',
    scene: { draft: { tpOn: true, takeProfit: '100.5' }, quote: QUOTE },
    field: 'Take profit price',
    className: 'ticket-value invalid',
  },
];

for (const levelCase of OFF_LEVEL_CASES) {
  test(`${levelCase.name} leaves its price field as ${levelCase.className}`, () => {
    const rig = renderPanel();
    arrangeExitsScene(rig, levelCase.scene);

    expect(screen.getByLabelText(levelCase.field).className).toBe(levelCase.className);
  });
}

/** The account the bridge publishes, and the label it earns: only a matching currency keeps the broker amounts. */
const ACCOUNT_CASES: readonly { name: string; account: AccountSnapshot | null; label: string }[] = [
  { name: 'a published USD account', account: accountOf(), label: 'RR 2.50' },
  { name: 'no published account', account: null, label: 'RR 1.00' },
];

for (const accountCase of ACCOUNT_CASES) {
  test(`the panel shows ${accountCase.label} for ${accountCase.name}`, () => {
    const rig = renderPanel();
    arrangeExitsScene(rig, { account: accountCase.account });

    expect(screen.getByText(accountCase.label).textContent).toBe(accountCase.label);
  });
}

/** One exit switched off, with the switch that turns it back on. */
interface HalfExitCase {
  readonly name: string;
  readonly off: Partial<OrderTicketDraftStore>;
  readonly on: Partial<OrderTicketDraftStore>;
}

/** One exit switched off: no label while it is off, and the broker's own label once it is back on. */
const OFF_EXIT_CASES: readonly HalfExitCase[] = [
  { name: 'the stop loss', off: { slOn: false }, on: { slOn: true } },
  { name: 'the take profit', off: { tpOn: false }, on: { tpOn: true } },
];

for (const exitCase of OFF_EXIT_CASES) {
  test(`the risk reward label stays hidden while ${exitCase.name} is off and reads RR 2.50 once it is on`, () => {
    const rig = renderPanel();
    arrangeExitsScene(rig, { draft: exitCase.off });

    expect(screen.queryByText(/^RR /)).toBeNull();

    act(() => {
      rig.order.draft.setState(exitCase.on);
    });
    expect(screen.getByText('RR 2.50').textContent).toBe('RR 2.50');
  });
}

test('tick units keep the price fields while the chart has no known tick size', () => {
  const rig = renderPanel();
  arrangeExitsScene(rig, { draft: { slUnit: 'ticks', tpUnit: 'ticks' }, instrument: null });

  expect(screen.getByLabelText('Take profit price').className).toBe('ticket-value');
  expect(screen.queryByLabelText('Take profit ticks')).toBeNull();
  expect(screen.queryByLabelText('Stop loss ticks')).toBeNull();
});
