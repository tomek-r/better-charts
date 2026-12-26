import { expect, test } from '@playwright/test';
import type { SetStateAction } from 'react';

import { createBridgeTicketResponseHandlers } from '../src/features/bridge/bridgeTicketResponseHandlers';
import type { OrderCheckError, OrderCheckResult, RiskPreview, RiskPreviewError } from '../src/shared/bridge/types';

type TicketPort = Parameters<typeof createBridgeTicketResponseHandlers>[2];
type PendingCheck = NonNullable<TicketPort['orderCheckPending']['current']>;
type TicketHandlers = ReturnType<typeof createBridgeTicketResponseHandlers>;

const SHOWN_SYMBOL = 'EURUSD';
const OTHER_SYMBOL = 'GBPUSD';
const ACCOUNT_LOGIN = '5012345';
const OTHER_ACCOUNT = '5099999';
const BROKER_SERVER = 'Broker-Demo';
const OTHER_SERVER = 'Broker-Live';
const DRAFT_VERSION = 4;
const CHECK_GENERATION = 7;

/** The check the ticket still awaits: its generation, its draft and the session it was sent for. */
const pendingCheck = (changes: Partial<PendingCheck> = {}): PendingCheck => ({
  generation: CHECK_GENERATION,
  draftVersion: DRAFT_VERSION,
  symbol: SHOWN_SYMBOL,
  accountLogin: ACCOUNT_LOGIN,
  brokerServer: BROKER_SERVER,
  ...changes,
});

/** The check answer the bridge sends for the awaited check. */
const orderCheckAnswer = (changes: Partial<OrderCheckResult> = {}): OrderCheckResult => ({
  draftVersion: DRAFT_VERSION,
  draftId: 'check-11',
  accountLogin: ACCOUNT_LOGIN,
  brokerServer: BROKER_SERVER,
  symbol: SHOWN_SYMBOL,
  side: 'buy',
  orderKind: 'market',
  volume: '0.10',
  requestedEntry: '1.08420',
  checkPrice: '1.08425',
  stopLoss: '1.08000',
  takeProfit: '1.09200',
  checkPassed: true,
  retcode: 0,
  lastError: 0,
  balance: '10000.00',
  equity: '10000.00',
  profit: '0.00',
  margin: '217.00',
  freeMargin: '9783.00',
  marginLevel: '4608.29',
  comment: 'Done',
  checkedAtMs: 1_717_000_000_000,
  ...changes,
});

/** The check failure the bridge sends for the awaited check. */
const orderCheckFailure = (changes: Partial<OrderCheckError> = {}): OrderCheckError => ({
  draftVersion: DRAFT_VERSION,
  draftId: 'check-11',
  code: 'NO_MONEY',
  message: 'Not enough money.',
  ...changes,
});

/** The sizing preview the bridge sends for the draft on screen. */
const riskPreview = (changes: Partial<RiskPreview> = {}): RiskPreview => ({
  symbol: SHOWN_SYMBOL,
  side: 'buy',
  draftVersion: DRAFT_VERSION,
  entry: '1.08420',
  stopLoss: '1.08000',
  takeProfit: '1.09200',
  riskBudget: '100.00',
  volume: '0.10',
  estimatedRisk: '42.00',
  estimatedReward: '78.00',
  estimatedMargin: '217.00',
  rr: '1.86',
  currency: 'USD',
  quotedAtMs: 1_717_000_000_000,
  ...changes,
});

/** The preview failure the bridge sends for the draft on screen. */
const previewFailure = (changes: Partial<RiskPreviewError> = {}): RiskPreviewError => ({
  draftVersion: DRAFT_VERSION,
  message: 'No prices for the symbol.',
  ...changes,
});

/** A preview the ticket already shows, so a refused answer proves it leaves that preview standing. */
const earlierPreview = riskPreview({ draftVersion: DRAFT_VERSION - 1 });

/** What each store setter was handed, in the order the handlers called it. */
interface RecordedWrites {
  riskPreview: Array<RiskPreview | undefined>;
  riskLoading: boolean[];
  riskError: Array<string | undefined>;
  orderCheck: Array<OrderCheckResult | undefined>;
  orderCheckLoading: boolean[];
  orderCheckError: Array<string | undefined>;
}

/** The refs and setters one handler run touches, with the ticket bound to the draft and session on screen. */
interface TicketHarness {
  run: { disposed: boolean };
  currentSymbol: { current: string | undefined };
  accountLoginRef: { current: string | undefined };
  brokerServerRef: { current: string | undefined };
  riskVersion: { current: number };
  riskBrokerVersion: { current: number | undefined };
  riskPreviewDisplayRef: { current: RiskPreview | undefined };
  orderCheckGeneration: { current: number };
  orderCheckPending: { current: PendingCheck | undefined };
  writes: RecordedWrites;
  handlers: TicketHandlers;
}

/** The handlers always pass the concrete value, never an updater, so each setter records it. */
function collect<Value>(written: Value[]): (action: SetStateAction<Value>) => void {
  return (action) => {
    written.push(action as Value);
  };
}

function createHarness(): TicketHarness {
  const run = { disposed: false };
  const currentSymbol: { current: string | undefined } = { current: SHOWN_SYMBOL };
  const accountLoginRef: { current: string | undefined } = { current: ACCOUNT_LOGIN };
  const brokerServerRef: { current: string | undefined } = { current: BROKER_SERVER };
  const riskVersion: { current: number } = { current: DRAFT_VERSION };
  const riskBrokerVersion: { current: number | undefined } = { current: undefined };
  const riskPreviewDisplayRef: { current: RiskPreview | undefined } = { current: undefined };
  const orderCheckGeneration: { current: number } = { current: CHECK_GENERATION };
  const orderCheckPending: { current: PendingCheck | undefined } = { current: pendingCheck() };
  const writes: RecordedWrites = {
    riskPreview: [],
    riskLoading: [],
    riskError: [],
    orderCheck: [],
    orderCheckLoading: [],
    orderCheckError: [],
  };

  const handlers = createBridgeTicketResponseHandlers(
    run,
    currentSymbol,
    {
      riskVersion,
      riskBrokerVersion,
      riskPreviewDisplayRef,
      orderCheckGeneration,
      orderCheckPending,
      setRiskPreview: collect(writes.riskPreview),
      setRiskLoading: collect(writes.riskLoading),
      setRiskError: collect(writes.riskError),
      setOrderCheck: collect(writes.orderCheck),
      setOrderCheckLoading: collect(writes.orderCheckLoading),
      setOrderCheckError: collect(writes.orderCheckError),
    },
    { accountLoginRef, brokerServerRef },
  );

  return {
    run,
    currentSymbol,
    accountLoginRef,
    brokerServerRef,
    riskVersion,
    riskBrokerVersion,
    riskPreviewDisplayRef,
    orderCheckGeneration,
    orderCheckPending,
    writes,
    handlers,
  };
}

/** What the ticket holds after one risk answer: the calls it made and the two preview refs it wrote. */
interface RiskAnswerSnapshot {
  riskPreview: Array<RiskPreview | undefined>;
  riskLoading: boolean[];
  riskError: Array<string | undefined>;
  riskBrokerVersion: number | undefined;
  riskPreviewDisplay: RiskPreview | undefined;
}

/** What the ticket holds after one order-check answer: the calls it made and the pending check it keeps. */
interface OrderCheckAnswerSnapshot {
  orderCheck: Array<OrderCheckResult | undefined>;
  orderCheckLoading: boolean[];
  orderCheckError: Array<string | undefined>;
  orderCheckPending: PendingCheck | undefined;
}

function riskAnswerSnapshot(harness: TicketHarness): RiskAnswerSnapshot {
  return {
    riskPreview: harness.writes.riskPreview,
    riskLoading: harness.writes.riskLoading,
    riskError: harness.writes.riskError,
    riskBrokerVersion: harness.riskBrokerVersion.current,
    riskPreviewDisplay: harness.riskPreviewDisplayRef.current,
  };
}

function orderCheckAnswerSnapshot(harness: TicketHarness): OrderCheckAnswerSnapshot {
  return {
    orderCheck: harness.writes.orderCheck,
    orderCheckLoading: harness.writes.orderCheckLoading,
    orderCheckError: harness.writes.orderCheckError,
    orderCheckPending: harness.orderCheckPending.current,
  };
}

/** One answer the bridge sends, with the ticket refs it finds before the handler reads them. */
interface Scenario<Event, Snapshot extends object> {
  name: string;
  arrange?: (harness: TicketHarness) => void;
  payload: Event;
  expected: Snapshot;
}

function runScenarios<Event, Snapshot extends object>(
  scenarios: Scenario<Event, Snapshot>[],
  deliver: (handlers: TicketHandlers, payload: Event) => void,
  snapshot: (harness: TicketHarness) => Snapshot,
): void {
  for (const scenario of scenarios) {
    const harness = createHarness();
    scenario.arrange?.(harness);
    deliver(harness.handlers, scenario.payload);
    // The scenario name rides inside the compared value: expect(actual, message) types no toEqual for a
    // generic snapshot, so the name is compared alongside the ticket and still shows in a failed diff.
    expect({ name: scenario.name, ticket: snapshot(harness) }).toEqual({
      name: scenario.name,
      ticket: scenario.expected,
    });
  }
}

const deliverPreview = (handlers: TicketHandlers, preview: RiskPreview): void => {
  handlers.onRiskPreview({ payload: preview });
};

const deliverPreviewFailure = (handlers: TicketHandlers, failure: RiskPreviewError): void => {
  handlers.onRiskPreviewError({ payload: failure });
};

const deliverCheckAnswer = (handlers: TicketHandlers, check: OrderCheckResult): void => {
  handlers.onOrderCheckResult({ payload: check });
};

const deliverCheckFailure = (handlers: TicketHandlers, failure: OrderCheckError): void => {
  handlers.onOrderCheckError({ payload: failure });
};

const disposeRun = (harness: TicketHarness): void => {
  harness.run.disposed = true;
};

const dropPendingCheck = (harness: TicketHarness): void => {
  harness.orderCheckPending.current = undefined;
};

const moveCheckGeneration = (harness: TicketHarness): void => {
  harness.orderCheckPending.current = pendingCheck({ generation: CHECK_GENERATION + 1 });
};

const movePendingDraft = (harness: TicketHarness): void => {
  harness.orderCheckPending.current = pendingCheck({ draftVersion: DRAFT_VERSION - 1 });
};

/** A matching preview: the payload lands in the store, both refs hold it and the loading clears. */
const previewHandled: RiskAnswerSnapshot = {
  riskPreview: [riskPreview()],
  riskLoading: [false],
  riskError: [undefined],
  riskBrokerVersion: DRAFT_VERSION,
  riskPreviewDisplay: riskPreview(),
};

/** A preview answer the ticket refuses: no setter runs and neither ref moves. */
const previewUntouched: RiskAnswerSnapshot = {
  riskPreview: [],
  riskLoading: [],
  riskError: [],
  riskBrokerVersion: undefined,
  riskPreviewDisplay: undefined,
};

/** A refused answer over a ticket that already showed a preview: the earlier preview stands. */
const previewKept: RiskAnswerSnapshot = {
  riskPreview: [],
  riskLoading: [],
  riskError: [],
  riskBrokerVersion: DRAFT_VERSION - 1,
  riskPreviewDisplay: earlierPreview,
};

/** A matching preview failure: the loading clears and the store carries the message. */
const previewFailureHandled: RiskAnswerSnapshot = {
  riskPreview: [],
  riskLoading: [false],
  riskError: [previewFailure().message],
  riskBrokerVersion: undefined,
  riskPreviewDisplay: undefined,
};

/** A matching check answer: the result lands, the loading clears and the pending check is dropped. */
const checkSettled: OrderCheckAnswerSnapshot = {
  orderCheck: [orderCheckAnswer()],
  orderCheckLoading: [false],
  orderCheckError: [undefined],
  orderCheckPending: undefined,
};

/** A refused check answer over the pending check of this generation and draft: it keeps awaiting. */
const checkAwaiting: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck(),
};

/** A refused check answer with nothing pending: nothing is written and nothing is pending. */
const checkAwaitingNothing: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: undefined,
};

/** A refused answer over a pending check of a later generation, which stays pending. */
const checkAwaitingNextGeneration: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck({ generation: CHECK_GENERATION + 1 }),
};

/** A refused answer over a pending check of an older draft, which stays pending. */
const checkAwaitingEarlierDraft: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck({ draftVersion: DRAFT_VERSION - 1 }),
};

/** A refused answer over a pending check sent for another symbol, which stays pending. */
const checkAwaitingOtherSymbol: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck({ symbol: OTHER_SYMBOL }),
};

/** A refused answer over a pending check sent for another account, which stays pending. */
const checkAwaitingOtherAccount: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck({ accountLogin: OTHER_ACCOUNT }),
};

/** A refused answer over a pending check sent for another server, which stays pending. */
const checkAwaitingOtherServer: OrderCheckAnswerSnapshot = {
  orderCheck: [],
  orderCheckLoading: [],
  orderCheckError: [],
  orderCheckPending: pendingCheck({ brokerServer: OTHER_SERVER }),
};

/** A matching check failure: no result lands, the loading clears and the message is stored. */
const checkFailureSettled: OrderCheckAnswerSnapshot = {
  orderCheck: [undefined],
  orderCheckLoading: [false],
  orderCheckError: [orderCheckFailure().message],
  orderCheckPending: undefined,
};

const previewScenarios: Scenario<RiskPreview, RiskAnswerSnapshot>[] = [
  {
    name: 'the draft and symbol on screen',
    payload: riskPreview(),
    expected: previewHandled,
  },
  {
    name: 'an older draft',
    payload: riskPreview({ draftVersion: DRAFT_VERSION - 1 }),
    expected: previewUntouched,
  },
  {
    name: 'a symbol the chart does not show',
    arrange: (harness) => {
      harness.riskBrokerVersion.current = DRAFT_VERSION - 1;
      harness.riskPreviewDisplayRef.current = earlierPreview;
    },
    payload: riskPreview({ symbol: OTHER_SYMBOL }),
    expected: previewKept,
  },
  {
    name: 'a disposed run',
    arrange: disposeRun,
    payload: riskPreview(),
    expected: previewUntouched,
  },
];

const previewFailureScenarios: Scenario<RiskPreviewError, RiskAnswerSnapshot>[] = [
  {
    name: 'the draft on screen',
    payload: previewFailure(),
    expected: previewFailureHandled,
  },
  {
    name: 'a draft the ticket moved past',
    payload: previewFailure({ draftVersion: DRAFT_VERSION + 1 }),
    expected: previewUntouched,
  },
  {
    // The failure handler binds the draft only and never reads the symbol on screen.
    name: 'a failure while the chart shows another symbol',
    arrange: (harness) => {
      harness.currentSymbol.current = OTHER_SYMBOL;
    },
    payload: previewFailure(),
    expected: previewFailureHandled,
  },
  {
    name: 'a disposed run',
    arrange: disposeRun,
    payload: previewFailure(),
    expected: previewUntouched,
  },
];

const checkAnswerScenarios: Scenario<OrderCheckResult, OrderCheckAnswerSnapshot>[] = [
  {
    name: 'every binding still matches',
    payload: orderCheckAnswer(),
    expected: checkSettled,
  },
  {
    name: 'no pending check',
    arrange: dropPendingCheck,
    payload: orderCheckAnswer(),
    expected: checkAwaitingNothing,
  },
  {
    name: 'the pending check generation moved on',
    arrange: moveCheckGeneration,
    payload: orderCheckAnswer(),
    expected: checkAwaitingNextGeneration,
  },
  {
    // The answer and the pending check share the older draft, so only the draft on screen refuses it.
    name: 'the pending check draft moved on',
    arrange: movePendingDraft,
    payload: orderCheckAnswer({ draftVersion: DRAFT_VERSION - 1 }),
    expected: checkAwaitingEarlierDraft,
  },
  {
    name: 'an older draft version',
    payload: orderCheckAnswer({ draftVersion: DRAFT_VERSION - 1 }),
    expected: checkAwaiting,
  },
  {
    name: 'the pending check of another symbol',
    arrange: (harness) => {
      harness.orderCheckPending.current = pendingCheck({ symbol: OTHER_SYMBOL });
    },
    payload: orderCheckAnswer(),
    expected: checkAwaitingOtherSymbol,
  },
  {
    name: 'the pending check of another account',
    arrange: (harness) => {
      harness.orderCheckPending.current = pendingCheck({ accountLogin: OTHER_ACCOUNT });
    },
    payload: orderCheckAnswer(),
    expected: checkAwaitingOtherAccount,
  },
  {
    name: 'the pending check of another broker server',
    arrange: (harness) => {
      harness.orderCheckPending.current = pendingCheck({ brokerServer: OTHER_SERVER });
    },
    payload: orderCheckAnswer(),
    expected: checkAwaitingOtherServer,
  },
  {
    name: 'another symbol on the chart',
    arrange: (harness) => {
      harness.currentSymbol.current = OTHER_SYMBOL;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'no symbol on the chart',
    arrange: (harness) => {
      harness.currentSymbol.current = undefined;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'another account in the session',
    arrange: (harness) => {
      harness.accountLoginRef.current = OTHER_ACCOUNT;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'no account in the session',
    arrange: (harness) => {
      harness.accountLoginRef.current = undefined;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'another broker server in the session',
    arrange: (harness) => {
      harness.brokerServerRef.current = OTHER_SERVER;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'no broker server in the session',
    arrange: (harness) => {
      harness.brokerServerRef.current = undefined;
    },
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
  {
    name: 'a disposed run',
    arrange: disposeRun,
    payload: orderCheckAnswer(),
    expected: checkAwaiting,
  },
];

const checkFailureScenarios: Scenario<OrderCheckError, OrderCheckAnswerSnapshot>[] = [
  {
    name: 'the draft it awaits',
    payload: orderCheckFailure(),
    expected: checkFailureSettled,
  },
  {
    name: 'no pending check',
    arrange: dropPendingCheck,
    payload: orderCheckFailure(),
    expected: checkAwaitingNothing,
  },
  {
    name: 'the pending check generation moved on',
    arrange: moveCheckGeneration,
    payload: orderCheckFailure(),
    expected: checkAwaitingNextGeneration,
  },
  {
    // The failure and the pending check share the older draft, so only the draft on screen refuses it.
    name: 'the pending check draft moved on',
    arrange: movePendingDraft,
    payload: orderCheckFailure({ draftVersion: DRAFT_VERSION - 1 }),
    expected: checkAwaitingEarlierDraft,
  },
  {
    name: 'a failure for another draft',
    payload: orderCheckFailure({ draftVersion: DRAFT_VERSION + 1 }),
    expected: checkAwaiting,
  },
  {
    // The failure handler binds the awaited draft only: the symbol, account and server are never read.
    name: 'the pending check of another symbol and session',
    arrange: (harness) => {
      harness.orderCheckPending.current = pendingCheck({
        symbol: OTHER_SYMBOL,
        accountLogin: OTHER_ACCOUNT,
        brokerServer: OTHER_SERVER,
      });
    },
    payload: orderCheckFailure(),
    expected: checkFailureSettled,
  },
  {
    name: 'a disposed run',
    arrange: disposeRun,
    payload: orderCheckFailure(),
    expected: checkAwaiting,
  },
];

test('the ticket response handlers expose the four bridge answers', () => {
  expect(Object.keys(createHarness().handlers).sort()).toEqual([
    'onOrderCheckError',
    'onOrderCheckResult',
    'onRiskPreview',
    'onRiskPreviewError',
  ]);
});

test('onRiskPreview answers the draft and symbol on screen only', () => {
  runScenarios(previewScenarios, deliverPreview, riskAnswerSnapshot);
});

test('onRiskPreviewError clears the loading of the draft on screen only', () => {
  runScenarios(previewFailureScenarios, deliverPreviewFailure, riskAnswerSnapshot);
});

test('onOrderCheckResult settles the pending check only when every binding still matches', () => {
  runScenarios(checkAnswerScenarios, deliverCheckAnswer, orderCheckAnswerSnapshot);
});

test('onOrderCheckError settles the pending check for the draft it awaits only', () => {
  runScenarios(checkFailureScenarios, deliverCheckFailure, orderCheckAnswerSnapshot);
});
