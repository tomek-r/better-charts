// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createOrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import type { OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketRiskPreviewEffects,
  type OrderTicketRiskBasis,
  type OrderTicketRiskPreviewEffectsInput,
} from '../src/features/order-ticket/riskPreview/useOrderTicketRiskPreviewEffects';
import type { RiskUnitsMode, UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { AccountSnapshot, BridgeStatus, MarketSnapshot, RiskPreview } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { expectProjectionDropped, riskPreviewWiringOf } from './helpers/riskPreviewEffects';
import { accountOf, connectedStatusOf, marketSnapshotOf, riskPreviewOf } from './helpers/tradingData';

/** The account the ticket sizes against: a connected USD account with room to trade. */
const ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  currencyDigits: undefined,
});

/** The chart the ticket belongs to. */
const SNAPSHOT: MarketSnapshot = marketSnapshotOf({ timeframe: 'M1' });

/** The bridge the ticket reads: connected. */
const STATUS: BridgeStatus = connectedStatusOf({ marketSession: undefined });

/** The sizing preview the native path projects from the cached quote. */
const PROJECTION: RiskPreview = riskPreviewOf({
  draftVersion: 1,
  takeProfit: null,
  estimatedReward: null,
  rr: null,
});

/** The risk basis the ticket derives: a money budget of 100.00. */
const BASIS: OrderTicketRiskBasis = { riskMode: 'money', effectiveRiskAmount: '100.00' };

/** The sizing request the edit stage sends once its debounce elapses. */
const REQUEST_PAYLOAD = {
  symbol: 'EURUSD',
  side: 'buy',
  entry: '1.08500',
  stopLoss: '1.08000',
  takeProfit: null,
  riskAmount: '100.00',
  riskPercent: null,
  equityAllocationPercent: '50',
  draftVersion: 1,
};

/** The host each case talks to; every command it answers lands in `calls`. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ request_risk_preview: () => null, project_risk_preview: () => null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  host.restore();
});

/** One family of page callbacks the hook schedules, which only runs when the test runs it. */
interface CallbackQueue {
  /** The ids the hook was given, oldest first. */
  readonly requested: readonly number[];
  /** The ids the hook cancelled, oldest first. */
  readonly cancelled: readonly number[];
  /** Runs every callback the hook scheduled and has not cancelled, oldest first. */
  run(): void;
}

/** The ids, cancellations and pending callbacks of one page callback family. */
function installQueue(): {
  queue: CallbackQueue;
  schedule(callback: () => void): number;
  drop(id: number): void;
} {
  const pending = new Map<number, () => void>();
  const requested: number[] = [];
  const cancelled: number[] = [];
  let nextId = 1;
  return {
    queue: {
      requested,
      cancelled,
      run(): void {
        const due = [...pending.entries()];
        pending.clear();
        for (const [, callback] of due) {
          callback();
        }
      },
    },
    schedule(callback: () => void): number {
      const id = nextId;
      nextId += 1;
      requested.push(id);
      pending.set(id, callback);
      return id;
    },
    drop(id: number): void {
      cancelled.push(id);
      pending.delete(id);
    },
  };
}

/** Installs a page whose timeouts only elapse when the test elapses them. */
function installTimers(): CallbackQueue {
  const { queue, schedule, drop } = installQueue();
  // jsdom's timer hands back the number this queue invents; `window.setTimeout` also carries the Node timer
  // type here, whose handle is an object, so the DOM-shaped arming goes under that signature.
  const onTimeout = (handler: TimerHandler): number =>
    schedule(() => {
      if (typeof handler === 'function') {
        (handler as () => void)();
      }
    });
  vi.spyOn(window, 'setTimeout').mockImplementation(onTimeout as unknown as typeof window.setTimeout);
  vi.spyOn(window, 'clearTimeout').mockImplementation((id) => {
    if (typeof id === 'number') {
      drop(id);
    }
  });
  return queue;
}

/** Installs a page whose animation frames only paint when the test paints them. */
function installFrames(): CallbackQueue {
  const { queue, schedule, drop } = installQueue();
  const onFrame = (callback: FrameRequestCallback): number => schedule(() => callback(0));
  const onCancel = (id: number): void => drop(id);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(onFrame);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(onCancel);
  return queue;
}

/** Runs one family of the page's queued callbacks inside act, the way the browser fires them. */
function runQueue(queue: CallbackQueue): void {
  act(() => {
    queue.run();
  });
}

/** Runs the timers still queued, then checks that none of them sent a request. */
function runTimersExpectingNoRequest(rig: RiskPreviewRig): void {
  runQueue(rig.timers);
  expect(host.calls).toEqual([]);
}

/** Mounts the risk-preview effects with a cached preview on the display ref, the way a queued projection starts. */
function renderWithCachedPreview(): RiskPreviewRig {
  return renderRiskPreview({}, (stores) => {
    stores.coordination.riskPreviewDisplayRef.current = PROJECTION;
  });
}

/** The ticket every case starts from: a valid EURUSD market buy with a stop loss, sized in money. */
function baseTicket(stores: OrderTicketStores): OrderTicketRiskPreviewEffectsInput {
  return {
    snapshot: SNAPSHOT,
    status: STATUS,
    account: ACCOUNT,
    riskSide: 'buy',
    entry: '1.08500',
    orderKind: 'market',
    limitPrice: '',
    stopLoss: '1.08000',
    takeProfit: '',
    equityAllocationPercent: '50',
    riskAmount: '2',
    slOn: true,
    tpOn: false,
    ticketStage: 'edit',
    unitsMode: 'money',
    volumeManual: false,
    stopGuard: undefined,
    ...riskPreviewWiringOf(stores),
  };
}

type TicketPatch = Partial<OrderTicketRiskPreviewEffectsInput>;

interface RigPatch {
  readonly ticket?: TicketPatch;
  readonly basis?: Partial<OrderTicketRiskBasis>;
}

interface RiskPreviewRig {
  readonly stores: OrderTicketStores;
  readonly timers: CallbackQueue;
  readonly frames: CallbackQueue;
  /** Re-renders the hook with the base ticket and basis, overridden by the patch. */
  rerender(patch: RigPatch): void;
  /** Unmounts the hook, as closing the ticket does. */
  unmount(): void;
}

/** Mounts the risk-preview effects on a ticket of its own, seeded before the first render. */
function renderRiskPreview(patch: RigPatch = {}, seed?: (stores: OrderTicketStores) => void): RiskPreviewRig {
  const stores = createOrderTicketStores();
  seed?.(stores);
  const timers = installTimers();
  const frames = installFrames();
  const ticket = baseTicket(stores);
  const hook = renderHook(
    ({ current }: { current: RigPatch }) => {
      useOrderTicketRiskPreviewEffects({ ...ticket, ...current.ticket }, { ...BASIS, ...current.basis });
    },
    { initialProps: { current: patch } },
  );
  return {
    stores,
    timers,
    frames,
    rerender: (next) => hook.rerender({ current: next }),
    unmount: () => hook.unmount(),
  };
}

/** Leaves the broker store as a previous request did: a preview, a projection, an error and a spinner. */
function seedStaleBrokerState(stores: OrderTicketStores): void {
  stores.broker.setState({
    riskPreview: PROJECTION,
    riskProjection: PROJECTION,
    riskError: 'Risk preview failed.',
    riskLoading: true,
  });
}

test('the edit stage publishes a new draft version, clears the stale broker state and requests the preview', () => {
  const rig = renderRiskPreview({}, seedStaleBrokerState);
  const { stores } = rig;

  expect(stores.coordination.riskVersion.current).toBe(1);
  expect(stores.draft.getState().draftVersion).toBe(1);
  expect(stores.broker.getState().riskPreview).toBeUndefined();
  expect(stores.broker.getState().riskProjection).toBeUndefined();
  expect(stores.broker.getState().riskError).toBeUndefined();
  expect(typeof stores.coordination.pendingRiskRequestRef.current).toBe('function');
  expect(host.calls).toEqual([]);

  runQueue(rig.timers);

  expect(host.calls).toEqual([{ command: 'request_risk_preview', payload: REQUEST_PAYLOAD }]);
});

test('the review stage leaves the draft, the broker state and the pending request untouched', () => {
  const pendingRequest = () => Promise.resolve(undefined);
  const rig = renderRiskPreview({ ticket: { ticketStage: 'review' } }, (stores) => {
    seedStaleBrokerState(stores);
    stores.coordination.pendingRiskRequestRef.current = pendingRequest;
  });

  runQueue(rig.timers);

  expect(rig.stores.coordination.riskVersion.current).toBe(0);
  expect(rig.stores.draft.getState().draftVersion).toBe(0);
  expect(rig.stores.coordination.pendingRiskRequestRef.current).toBe(pendingRequest);
  expect(rig.stores.broker.getState().riskPreview).toBe(PROJECTION);
  expect(rig.stores.broker.getState().riskProjection).toBe(PROJECTION);
  expect(rig.stores.broker.getState().riskError).toBe('Risk preview failed.');
  expect(rig.stores.broker.getState().riskLoading).toBe(true);
  expect(host.calls).toEqual([]);
});

test('a re-run clears the debounce timer it supersedes, and the review stage clears the one it pins', () => {
  const rig = renderRiskPreview();

  rig.rerender({ ticket: { stopLoss: '1.07500' } });
  expect(rig.timers.cancelled).toEqual([rig.timers.requested[0]]);

  rig.rerender({ ticket: { stopLoss: '1.07500', ticketStage: 'review' } });
  expect(rig.timers.cancelled).toEqual(rig.timers.requested);

  runTimersExpectingNoRequest(rig);
});

test('unmounting clears the pending debounce timer and cancels the queued projection frame', () => {
  const rig = renderWithCachedPreview();
  expect(rig.frames.requested).toHaveLength(1);

  rig.unmount();

  expect(rig.frames.cancelled).toEqual(rig.frames.requested);
  expect(rig.timers.cancelled).toEqual(rig.timers.requested);
  runTimersExpectingNoRequest(rig);
});

test('unmounting with no projection queued cancels no frame', () => {
  const rig = renderRiskPreview({ ticket: { unitsMode: 'units' } });
  expect(rig.frames.requested).toEqual([]);

  rig.unmount();

  expect(rig.frames.cancelled).toEqual([]);
});

test('a re-run cancels the projection frame the previous inputs queued', () => {
  const rig = renderWithCachedPreview();
  expect(rig.frames.requested).toHaveLength(1);

  rig.rerender({ ticket: { stopLoss: '1.07500' } });

  expect(rig.frames.requested).toHaveLength(2);
  expect(rig.frames.cancelled).toEqual([rig.frames.requested[0]]);
  runQueue(rig.frames);
  expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);
  expect(host.calls[0].payload.stopLoss).toBe('1.07500');
});

test('a projection that lands after the ticket moved to review is dropped', async () => {
  let resolveProjection: (projected: RiskPreview | null) => void = () => undefined;
  host.replies.project_risk_preview = () =>
    new Promise<RiskPreview | null>((resolve) => {
      resolveProjection = resolve;
    });
  const rig = renderWithCachedPreview();

  runQueue(rig.frames);
  expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);

  rig.rerender({ ticket: { ticketStage: 'review' } });
  await act(async () => {
    resolveProjection(PROJECTION);
  });

  expectProjectionDropped(rig.stores);
});

interface WatchCase {
  readonly name: string;
  readonly slOn: boolean;
  readonly unitsMode: UnitsMode;
  readonly riskMode: RiskUnitsMode;
  readonly changed: 'freeMargin' | 'equity';
  readonly reruns: boolean;
}

/** Which account field the effect watches, and under which stop-loss, units and risk mode. */
const WATCH_CASES: readonly WatchCase[] = [
  { name: 'money mode', slOn: true, unitsMode: 'money', riskMode: 'money', changed: 'freeMargin', reruns: true },
  { name: 'stop loss off', slOn: false, unitsMode: 'money', riskMode: 'money', changed: 'freeMargin', reruns: false },
  { name: 'units mode', slOn: true, unitsMode: 'units', riskMode: 'money', changed: 'freeMargin', reruns: false },
  { name: 'equity mode', slOn: true, unitsMode: 'equity', riskMode: 'equity', changed: 'equity', reruns: true },
  { name: 'equity, sl off', slOn: false, unitsMode: 'equity', riskMode: 'equity', changed: 'equity', reruns: false },
  { name: 'money risk', slOn: true, unitsMode: 'money', riskMode: 'money', changed: 'equity', reruns: false },
];

for (const watch of WATCH_CASES) {
  test(`${watch.name}: the effect ${watch.reruns ? 're-runs' : 'stays put'} on a ${watch.changed} change`, () => {
    const ticket = { slOn: watch.slOn, unitsMode: watch.unitsMode };
    const basis = { riskMode: watch.riskMode };
    const rig = renderRiskPreview({ ticket, basis });
    const account =
      watch.changed === 'freeMargin' ? { ...ACCOUNT, freeMargin: '12345.00' } : { ...ACCOUNT, equity: '12345.00' };

    rig.rerender({ ticket: { ...ticket, account }, basis });

    expect(rig.stores.coordination.riskVersion.current).toBe(watch.reruns ? 2 : 1);
  });
}

test('a missing account neither throws nor requests a preview', () => {
  const rig = renderRiskPreview({ ticket: { account: undefined } }, (stores) => {
    stores.broker.setState({ riskLoading: true });
  });

  runQueue(rig.timers);

  expect(rig.stores.broker.getState().riskLoading).toBe(false);
  expect(rig.stores.coordination.riskVersion.current).toBe(1);
  expect(host.calls).toEqual([]);
});

interface SizingCase {
  readonly name: string;
  readonly ticket?: TicketPatch;
  readonly basis?: Partial<OrderTicketRiskBasis>;
  readonly requests: boolean;
}

/** One sizing input broken at a time: the preview is requested only when every one of them holds. */
const SIZING_CASES: readonly SizingCase[] = [
  { name: 'every sizing input valid', requests: true },
  { name: 'an equity allocation of 0%', ticket: { equityAllocationPercent: '0' }, requests: false },
  { name: 'a disconnected bridge', ticket: { status: { state: 'disconnected' } }, requests: false },
  { name: 'a blank entry', ticket: { entry: '' }, requests: false },
  { name: 'the stop loss switched off', ticket: { slOn: false }, requests: false },
  { name: 'a blank stop loss', ticket: { stopLoss: '' }, requests: false },
  { name: 'a blank equity budget', basis: { riskMode: 'equity', effectiveRiskAmount: '' }, requests: false },
  { name: 'an unbounded entry', ticket: { entry: 'Infinity' }, requests: false },
  { name: 'a zero entry', ticket: { entry: '0' }, requests: false },
  { name: 'a non-numeric stop loss', ticket: { stopLoss: 'abc' }, requests: false },
  { name: 'a zero money budget', basis: { effectiveRiskAmount: '0' }, requests: false },
  { name: 'a stop loss too close', ticket: { stopGuard: { slTooClose: true, tpTooClose: false } }, requests: false },
  { name: 'a take profit too close', ticket: { stopGuard: { slTooClose: false, tpTooClose: true } }, requests: false },
];

for (const sizing of SIZING_CASES) {
  test(`the preview is ${sizing.requests ? 'requested' : 'not requested'} with ${sizing.name}`, () => {
    const rig = renderRiskPreview({ ticket: sizing.ticket, basis: sizing.basis });

    runQueue(rig.timers);

    expect(rig.stores.broker.getState().riskLoading).toBe(sizing.requests);
    expect(host.calls.map((call) => call.command)).toEqual(sizing.requests ? ['request_risk_preview'] : []);
  });
}
