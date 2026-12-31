// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { DispatchStatus } from '../src/features/execution/dispatchStatus';
import { useOrderTicketOrderCheckEffects } from '../src/features/order-ticket/orderCheck/useOrderTicketOrderCheckEffects';
import {
  createOrderTicketStores,
  type OrderTicketCoordination,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type {
  AccountSnapshot,
  BridgeStatus,
  MarketSnapshot,
  OrderCheckResult,
  RiskPreview,
  RiskSide,
} from '../src/shared/bridge/types';
import { orderCheckSettersOf } from './helpers/orderCheckSetters';
import { accountOf, connectedStatusOf, marketSnapshotOf, orderCheckOf, riskPreviewOf } from './helpers/tradingData';

/** The account the ticket trades on; the reset watches its login, server, currency and currency digits. */
const ACCOUNT = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  marginMode: 0,
});

/** The chart the ticket prices against; its symbol is always set, so the answers can echo it. */
const SNAPSHOT: MarketSnapshot & { symbol: string } = { ...marketSnapshotOf({ complete: false }), symbol: 'EURUSD' };

/** A connected bridge whose algo trading is allowed. */
const STATUS = connectedStatusOf({ marketSession: undefined, tradingEnabled: true });

/** The dispatch failure the previous submit left on the ticket. */
const SUBMIT_FAILED: DispatchStatus = { kind: 'error', text: 'Order not sent.' };

/** The exact line the timeout leaves on the ticket. */
const TIMEOUT_TEXT = 'OrderCheck timed out. Check the MT5 connection and start the review again.';

/** How long the review waits for the OrderCheck answer before the ticket gives up on it. */
const CHECK_TIMEOUT_MS = 15_000;

/** One in-flight OrderCheck request the timeout of the first effect is armed for. */
type PendingCheck = NonNullable<OrderTicketCoordination['orderCheckPending']['current']>;

/** One broker OrderCheck answer; `patch` carries the verdict, retcode and comment a case needs. */
function checkAnswer(patch: Partial<OrderCheckResult> = {}): OrderCheckResult {
  return orderCheckOf({
    draftVersion: 6,
    draftId: 'draft-6',
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    orderKind: 'market',
    stopLoss: null,
    takeProfit: null,
    ...patch,
  });
}

/** One risk preview answer; `patch` carries the draft version, volume and stop loss a case needs. */
function previewAnswer(patch: Partial<RiskPreview> = {}): RiskPreview {
  return riskPreviewOf({ draftVersion: 6, volume: '0.75', ...patch });
}

/** One pending OrderCheck request; two calls build two requests the ticket can tell apart. */
function pendingCheck(generation: number): PendingCheck {
  return {
    generation,
    draftVersion: 6,
    symbol: SNAPSHOT.symbol,
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
  };
}

/** One timeout the ticket armed through `window.setTimeout`, and when it comes due on the case's clock. */
interface ArmedTimeout {
  readonly id: number;
  readonly dueAtMs: number;
  readonly handler: () => void;
}

/** The clock the ticket's timeout runs on: it elapses only when a case says so. */
interface TicketClock {
  /** The timeouts armed and not yet cleared, oldest first. */
  armed(): readonly ArmedTimeout[];
  /** Elapses the given milliseconds and runs every timeout that came due, the way the platform would. */
  advance(ms: number): void;
}

/**
 * Replaces the window's timers with a clock the case drives. jsdom keeps its own timer functions on `window`,
 * apart from the ones a test runner fakes, so the ticket's `window.setTimeout` is armed and fired here.
 */
function installTicketClock(): TicketClock {
  const armed: ArmedTimeout[] = [];
  let elapsedMs = 0;
  let nextId = 1;
  // jsdom's timer hands back the number this clock invents; `window.setTimeout` also carries the Node timer
  // type here, whose handle is an object, so the DOM-shaped arming goes under that signature.
  const armTimeout = (handler: TimerHandler, timeoutMs?: number): number => {
    if (typeof handler !== 'function') {
      return 0;
    }
    const id = nextId;
    nextId += 1;
    armed.push({
      id,
      dueAtMs: elapsedMs + (timeoutMs ?? 0),
      handler: () => {
        Reflect.apply(handler, undefined, []);
      },
    });
    return id;
  };
  vi.spyOn(window, 'setTimeout').mockImplementation(armTimeout as unknown as typeof window.setTimeout);
  vi.spyOn(window, 'clearTimeout').mockImplementation((id) => {
    const scheduled = armed.findIndex((timeout) => timeout.id === id);
    if (scheduled >= 0) {
      armed.splice(scheduled, 1);
    }
  });
  return {
    armed: () => armed,
    advance(ms) {
      elapsedMs += ms;
      const due = armed.filter((timeout) => timeout.dueAtMs <= elapsedMs).sort((a, b) => a.dueAtMs - b.dueAtMs);
      for (const timeout of due) {
        armed.splice(armed.indexOf(timeout), 1);
        act(() => {
          timeout.handler();
        });
      }
    },
  };
}

/** The external inputs the ticket's owner hands down from the bridge session. */
interface TicketProps {
  readonly snapshot: MarketSnapshot;
  readonly status: BridgeStatus;
  readonly account: AccountSnapshot | undefined;
}

/** One mounted ticket: its real stores, the sides it was told to send and control over its renders. */
interface TicketRig {
  readonly stores: OrderTicketStores;
  /** The sides handed to `submitOneClickOrder`, oldest first. */
  readonly submitted: RiskSide[];
  /** Re-renders the ticket with the given external inputs replaced. */
  rerender(patch: Partial<TicketProps>): void;
  /** Takes the ticket down, so its effects clean up. */
  unmount(): void;
}

/** Mounts the hook on real stores, their setters and coordination refs, wired the way the provider wires them. */
function mountTicket(stores: OrderTicketStores, props: Partial<TicketProps> = {}): TicketRig {
  const submitted: RiskSide[] = [];
  const submitOneClickOrder = (side: RiskSide): void => {
    submitted.push(side);
  };
  let current: TicketProps = { snapshot: SNAPSHOT, status: STATUS, account: ACCOUNT, ...props };
  const hook = renderHook(
    (external: TicketProps) => {
      const draft = useSyncExternalStore(stores.draft.subscribe, stores.draft.getState);
      const broker = useSyncExternalStore(stores.broker.subscribe, stores.broker.getState);
      const coordination = stores.coordination;
      useOrderTicketOrderCheckEffects({
        snapshot: external.snapshot,
        status: external.status,
        account: external.account,
        ticketStage: draft.ticketStage,
        riskSide: draft.riskSide,
        entry: draft.entry,
        stopLoss: draft.stopLoss,
        takeProfit: draft.takeProfit,
        equityAllocationPercent: draft.equityAllocationPercent,
        riskAmount: draft.riskAmount,
        orderKind: draft.orderKind,
        slOn: draft.slOn,
        tpOn: draft.tpOn,
        limitPrice: draft.limitPrice,
        timeInForce: draft.timeInForce,
        unitsMode: draft.unitsMode,
        volumeManual: draft.volumeManual,
        stagedDragging: draft.stagedDragging,
        orderCheck: broker.orderCheck,
        orderCheckError: broker.orderCheckError,
        orderCheckLoading: broker.orderCheckLoading,
        riskPreview: broker.riskPreview,
        oneClickAutoSubmitRef: coordination.oneClickAutoSubmitRef,
        orderCheckGeneration: coordination.orderCheckGeneration,
        orderCheckPending: coordination.orderCheckPending,
        riskVersion: coordination.riskVersion,
        submitOneClickOrder,
        ...orderCheckSettersOf(stores),
      });
    },
    { initialProps: current },
  );
  return {
    stores,
    submitted,
    rerender: (patch) => {
      current = { ...current, ...patch };
      hook.rerender(current);
    },
    unmount: () => {
      hook.unmount();
    },
  };
}

/** A mounted ticket whose OrderCheck timeout the case fires by hand. */
interface TimedTicket {
  readonly rig: TicketRig;
  readonly clock: TicketClock;
}

/** Mounts a ticket on a clock of its own, so a case can tell exactly when its timeout comes due. */
function mountTimedTicket(): TimedTicket {
  const clock = installTicketClock();
  return { rig: mountTicket(createOrderTicketStores()), clock };
}

/** The state one staging of an in-flight check asks for. */
interface PendingStaging {
  /** The generation the ticket is on when the check goes out. */
  readonly generation: number;
  /** The review stage, when the case needs the ticket to wait in review instead of the edit stage. */
  readonly stage?: 'edit' | 'review';
  /** The check the ticket already holds while the fresh one is loading. */
  readonly check?: OrderCheckResult;
  /** False for the case that watches a ticket which is not loading at all. */
  readonly loading?: boolean;
}

/** Puts a check in flight and returns the pending request the timeout is armed for. */
function stagePendingCheck(stores: OrderTicketStores, staging: PendingStaging): PendingCheck {
  const pending = pendingCheck(staging.generation);
  act(() => {
    stores.coordination.orderCheckGeneration.current = staging.generation;
    stores.coordination.orderCheckPending.current = pending;
    if (staging.stage !== undefined) {
      stores.draft.setState({ ticketStage: staging.stage });
    }
    stores.broker.setState({ orderCheckLoading: staging.loading ?? true, orderCheck: staging.check });
  });
  return pending;
}

/** The state the check a review waits for is in when a case mounts the ticket in the review stage. */
interface ReviewCheckStaging {
  /** False for the case that watches a review which already holds its answer instead of loading one. */
  readonly loading?: boolean;
}

/** A ticket in the review stage with a check in flight, and the pending request its timeout was armed for. */
interface PendingReview extends TimedTicket {
  /** The pending request the review's timeout was armed for. */
  readonly pending: PendingCheck;
  /** The answer the ticket keeps holding while the fresh check loads. */
  readonly shown: OrderCheckResult;
}

/** Mounts a ticket in the review stage with a check in flight and returns what the case's assertions watch. */
function mountPendingReview(staging: ReviewCheckStaging = {}): PendingReview {
  const { rig, clock } = mountTimedTicket();
  const shown = checkAnswer();
  const pending = stagePendingCheck(rig.stores, {
    generation: 5,
    stage: 'review',
    check: shown,
    loading: staging.loading ?? true,
  });
  return { rig, clock, pending, shown };
}

/** The state the ticket shows when an armed timeout must not have fired. */
interface KeptCheck {
  readonly generation: number;
  readonly pending: PendingCheck;
  readonly check: OrderCheckResult;
  readonly loading: boolean;
}

/** Asserts the ticket still holds its check: nothing was discarded and no rejection line was written. */
function expectCheckKept(stores: OrderTicketStores, kept: KeptCheck): void {
  const broker = stores.broker.getState();
  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(kept.generation);
  expect(stores.coordination.orderCheckPending.current, 'pending').toBe(kept.pending);
  expect(broker.orderCheck).toBe(kept.check);
  expect(broker.orderCheckLoading).toBe(kept.loading);
  expect(broker.orderCheckError).toBeUndefined();
}

/** Asserts the timeout did its work: the generation advanced, the arming was consumed and the line was written. */
function expectTimedOut(stores: OrderTicketStores, generation: number): void {
  const broker = stores.broker.getState();
  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(generation);
  expect(stores.coordination.orderCheckPending.current).toBeUndefined();
  expect(stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
  expect(broker.orderCheck).toBeUndefined();
  expect(broker.orderCheckLoading).toBe(false);
  expect(broker.orderCheckError).toBe(TIMEOUT_TEXT);
}

/** Asserts a dropped check: the generation moved on, and the check, its error, its loading and its review are gone. */
function expectStagedCheckDropped(stores: OrderTicketStores, generation: number): void {
  const broker = stores.broker.getState();
  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(generation);
  expect(broker.orderCheck).toBeUndefined();
  expect(broker.orderCheckError).toBeUndefined();
  expect(broker.orderCheckLoading).toBe(false);
  expect(broker.submitStatus).toBeUndefined();
  expect(stores.draft.getState().ticketStage).toBe('edit');
  expect(stores.coordination.orderCheckPending.current).toBeUndefined();
}

/** One dependency of the layout reset: the input or draft field whose change must drop a staged check. */
type ResetDependency =
  | { readonly name: string; readonly props: Partial<TicketProps> }
  | { readonly name: string; readonly draft: Partial<OrderTicketDraftStore> };

const RESET_DEPENDENCIES: readonly ResetDependency[] = [
  { name: 'snapshot symbol', props: { snapshot: { ...SNAPSHOT, symbol: 'GBPUSD' } } },
  { name: 'snapshot timeframe', props: { snapshot: { ...SNAPSHOT, timeframe: 'M15' } } },
  { name: 'account login', props: { account: { ...ACCOUNT, accountLogin: '50123457' } } },
  { name: 'account server', props: { account: { ...ACCOUNT, brokerServer: 'Broker-Real' } } },
  { name: 'account currency', props: { account: { ...ACCOUNT, currency: 'EUR' } } },
  { name: 'account currency digits', props: { account: { ...ACCOUNT, currencyDigits: 3 } } },
  { name: 'bridge state', props: { status: { ...STATUS, state: 'connecting' } } },
  { name: 'algo-trading permission', props: { status: { ...STATUS, tradingEnabled: false } } },
  { name: 'risk side', draft: { riskSide: 'sell' } },
  { name: 'entry', draft: { entry: '1.08500' } },
  { name: 'stop loss', draft: { stopLoss: '1.08000' } },
  { name: 'take profit', draft: { takeProfit: '1.09000' } },
  { name: 'risk amount', draft: { riskAmount: '100.00' } },
  { name: 'equity allocation percent', draft: { equityAllocationPercent: '50' } },
  { name: 'order kind', draft: { orderKind: 'limit' } },
  { name: 'stop-loss toggle', draft: { slOn: true } },
  { name: 'take-profit toggle', draft: { tpOn: true } },
  { name: 'limit price', draft: { limitPrice: '1.08400' } },
  { name: 'time in force', draft: { timeInForce: 'day' } },
  { name: 'units mode', draft: { unitsMode: 'money' } },
];

/** One broker rejection and the line the ticket must show for it. */
const REJECTION_CASES: readonly { name: string; comment: string; retcode: number; line: string }[] = [
  {
    name: 'the broker comment keeps its own words around the retcode',
    comment: '  Trade volume exceeds limit.  ',
    retcode: 10004,
    line: 'Trade volume exceeds limit. (code 10004).',
  },
  {
    name: 'a blank comment falls back to the bare retcode',
    comment: '   ',
    retcode: 10016,
    line: 'OrderCheck failed (retcode 10016).',
  },
];

/** One risk preview offered to a draft whose auto volume is on and whose stop loss sits at 1.08200. */
const PREVIEW_CASES: readonly {
  name: string;
  previewVersion: number;
  riskVersion: number;
  stopLoss: string;
  orderVolume: string;
}[] = [
  {
    name: 'a preview of the current draft version fills the auto volume and the broker stop loss',
    previewVersion: 6,
    riskVersion: 6,
    stopLoss: '1.08000',
    orderVolume: '0.75',
  },
  {
    name: 'a preview of another draft version leaves the draft as it was',
    previewVersion: 6,
    riskVersion: 7,
    stopLoss: '1.08200',
    orderVolume: '1',
  },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('mounting the ticket drops the staged check and returns the ticket to the edit stage', () => {
  const stores = createOrderTicketStores();
  stores.draft.setState({ ticketStage: 'review' });
  stores.broker.setState({
    orderCheck: checkAnswer(),
    orderCheckError: 'OrderCheck failed (retcode 10004).',
    orderCheckLoading: true,
    submitStatus: SUBMIT_FAILED,
  });
  stores.coordination.orderCheckGeneration.current = 5;
  stores.coordination.orderCheckPending.current = pendingCheck(5);
  stores.coordination.oneClickAutoSubmitRef.current = { generation: 5, side: 'buy' };

  mountTicket(stores);

  expectStagedCheckDropped(stores, 6);
  expect(stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
});

for (const dependency of RESET_DEPENDENCIES) {
  test(`a change of ${dependency.name} drops the staged check and returns the ticket to edit`, () => {
    const stores = createOrderTicketStores();
    const rig = mountTicket(stores);
    act(() => {
      stores.coordination.orderCheckGeneration.current = 6;
      stores.coordination.orderCheckPending.current = pendingCheck(6);
      stores.broker.setState({
        orderCheck: checkAnswer(),
        orderCheckError: 'OrderCheck failed (retcode 10004).',
        submitStatus: SUBMIT_FAILED,
      });
      stores.draft.setState({ ticketStage: 'review' });
    });

    act(() => {
      if ('props' in dependency) {
        rig.rerender(dependency.props);
        return;
      }
      stores.draft.setState(dependency.draft);
    });

    expectStagedCheckDropped(stores, 7);
  });
}

test('a loading check the edit stage no longer waits for is dropped at once, with no timeout armed', () => {
  const { rig, clock } = mountTimedTicket();
  const stores = rig.stores;
  const shown = checkAnswer();

  stagePendingCheck(stores, { generation: 5, check: shown });

  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(6);
  expect(stores.coordination.orderCheckPending.current).toBeUndefined();
  expect(stores.broker.getState().orderCheckLoading).toBe(false);
  expect(stores.broker.getState().orderCheck).toBe(shown);
  expect(stores.broker.getState().orderCheckError).toBeUndefined();
  expect(clock.armed()).toEqual([]);

  clock.advance(CHECK_TIMEOUT_MS);

  expect(stores.coordination.orderCheckGeneration.current, 'generation once the clock runs').toBe(6);
  expect(stores.broker.getState().orderCheck).toBe(shown);
  expect(stores.broker.getState().orderCheckError).toBeUndefined();
  expect(stores.broker.getState().orderCheckLoading).toBe(false);
  expect(rig.submitted).toEqual([]);
});

test('a review that is loading with no armed send waits the full timeout before it is discarded', () => {
  const { rig, clock, pending, shown } = mountPendingReview();
  const stores = rig.stores;

  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(5);
  expect(stores.broker.getState().orderCheckLoading).toBe(true);
  expect(clock.armed().map((timeout) => timeout.dueAtMs)).toEqual([CHECK_TIMEOUT_MS]);

  clock.advance(CHECK_TIMEOUT_MS - 1);

  expectCheckKept(stores, { generation: 5, pending, check: shown, loading: true });
  expect(clock.armed().map((timeout) => timeout.dueAtMs)).toEqual([CHECK_TIMEOUT_MS]);

  clock.advance(1);

  expectTimedOut(stores, 6);
  expect(rig.submitted).toEqual([]);
});

test('the timeout is abandoned when the pending request it was armed for was replaced', () => {
  const { rig, clock } = mountTimedTicket();
  const stores = rig.stores;
  const shown = checkAnswer();
  const replacement = pendingCheck(7);

  const pending = stagePendingCheck(stores, { generation: 5, stage: 'review', check: shown });

  act(() => {
    stores.coordination.orderCheckPending.current = replacement;
  });
  clock.advance(CHECK_TIMEOUT_MS);

  expect(pending).not.toBe(replacement);
  expectCheckKept(stores, { generation: 5, pending: replacement, check: shown, loading: true });
  expect(rig.submitted).toEqual([]);
});

test('a ticket that is not loading arms no timeout, however long the review stays open', () => {
  const { rig, clock, pending, shown } = mountPendingReview({ loading: false });
  const stores = rig.stores;

  expect(clock.armed()).toEqual([]);

  clock.advance(CHECK_TIMEOUT_MS);

  expectCheckKept(stores, { generation: 5, pending, check: shown, loading: false });
  expect(rig.submitted).toEqual([]);
});

test('a loading check with an armed one-click send in the edit stage still waits and times out', () => {
  const { rig, clock } = mountTimedTicket();
  const stores = rig.stores;

  act(() => {
    stores.coordination.oneClickAutoSubmitRef.current = { generation: 5, side: 'sell' };
  });
  stagePendingCheck(stores, { generation: 5 });

  expect(stores.coordination.orderCheckGeneration.current, 'generation').toBe(5);
  expect(stores.broker.getState().orderCheckLoading).toBe(true);
  expect(stores.coordination.oneClickAutoSubmitRef.current).toEqual({ generation: 5, side: 'sell' });

  clock.advance(CHECK_TIMEOUT_MS);

  expectTimedOut(stores, 6);
  expect(rig.submitted).toEqual([]);
});

test('leaving the ticket before the timeout clears the timer the review armed', () => {
  const { rig, clock, pending, shown } = mountPendingReview();
  expect(clock.armed()).toHaveLength(1);

  act(() => {
    rig.unmount();
  });
  expect(clock.armed()).toEqual([]);

  clock.advance(CHECK_TIMEOUT_MS);

  expectCheckKept(rig.stores, { generation: 5, pending, check: shown, loading: true });
});

for (const rejection of REJECTION_CASES) {
  test(`a rejected one-click check says why: ${rejection.name}`, () => {
    const stores = createOrderTicketStores();
    const rig = mountTicket(stores);

    act(() => {
      stores.coordination.oneClickAutoSubmitRef.current = { generation: 1, side: 'buy' };
      stores.broker.setState({
        orderCheck: checkAnswer({ checkPassed: false, comment: rejection.comment, retcode: rejection.retcode }),
      });
    });

    expect(stores.broker.getState().orderCheckError).toBe(rejection.line);
    expect(stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
    expect(rig.submitted).toEqual([]);
  });
}

for (const preview of PREVIEW_CASES) {
  test(preview.name, () => {
    const stores = createOrderTicketStores();
    stores.draft.setState({
      riskSide: 'buy',
      slOn: true,
      stopLoss: '1.08200',
      volumeManual: false,
      orderVolume: '1',
    });
    stores.coordination.riskVersion.current = preview.riskVersion;
    stores.broker.setState({
      riskPreview: previewAnswer({
        draftVersion: preview.previewVersion,
        volume: '0.75',
        stopLoss: '1.08000',
      }),
    });

    mountTicket(stores);

    expect(stores.draft.getState().stopLoss).toBe(preview.stopLoss);
    expect(stores.draft.getState().orderVolume).toBe(preview.orderVolume);
  });
}

test('a ticket with no risk preview syncs nothing into the draft', () => {
  const stores = createOrderTicketStores();
  stores.draft.setState({ volumeManual: false, orderVolume: '1' });

  mountTicket(stores);

  expect(stores.broker.getState().riskPreview).toBeUndefined();
  expect(stores.draft.getState().orderVolume).toBe('1');
  expect(stores.draft.getState().stopLoss).toBe('');
});

test('the reset follows the account as it arrives and as it is lost', () => {
  const stores = createOrderTicketStores();
  const rig = mountTicket(stores, { account: undefined });
  expect(stores.coordination.orderCheckGeneration.current, 'generation with no account').toBe(1);

  act(() => {
    stores.draft.setState({ ticketStage: 'review' });
    stores.broker.setState({ orderCheck: checkAnswer() });
  });
  act(() => {
    rig.rerender({ account: ACCOUNT });
  });

  expect(stores.coordination.orderCheckGeneration.current, 'generation once the account arrives').toBe(2);
  expect(stores.broker.getState().orderCheck).toBeUndefined();
  expect(stores.draft.getState().ticketStage).toBe('edit');

  act(() => {
    stores.broker.setState({ orderCheck: checkAnswer() });
  });
  act(() => {
    rig.rerender({ account: undefined });
  });

  expect(stores.coordination.orderCheckGeneration.current, 'generation once the account is lost').toBe(3);
  expect(stores.broker.getState().orderCheck).toBeUndefined();
});
