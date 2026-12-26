// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createOrderTicketStores, type OrderTicketStores } from '../src/features/order-ticket/draft/orderTicketStores';
import {
  useOrderTicketRiskPreviewEffects,
  type OrderTicketRiskBasis,
  type OrderTicketRiskPreviewEffectsInput,
} from '../src/features/order-ticket/riskPreview/useOrderTicketRiskPreviewEffects';
import type { UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { RiskPreview } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { expectProjectionDropped, riskPreviewWiringOf } from './helpers/riskPreviewEffects';
import { accountOf, connectedStatusOf, marketSnapshotOf, riskPreviewOf } from './helpers/tradingData';

/** The hook's debounce delay, as its setTimeout call uses it. */
const RISK_PREVIEW_DEBOUNCE_MS = 100;
const PROMISE_TICKS = 10;

const MARKET = marketSnapshotOf({ timeframe: 'M15' });
const CONNECTED = connectedStatusOf({ marketSession: undefined });
const ACCOUNT = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currencyDigits: undefined,
});
const DISPLAY_PREVIEW: RiskPreview = riskPreviewOf({ draftVersion: 0 });
const PROJECTED_PREVIEW: RiskPreview = { ...DISPLAY_PREVIEW, draftVersion: 1, volume: '0.42' };
const BASIS: OrderTicketRiskBasis = { riskMode: 'money', effectiveRiskAmount: '100.00' };
const REQUEST_DATA = {
  symbol: 'EURUSD',
  side: 'buy',
  entry: '1.08500',
  stopLoss: '1.08000',
  takeProfit: '1.09000',
  riskAmount: '100.00',
  riskPercent: null,
  equityAllocationPercent: '25',
  draftVersion: 1,
};

type TicketOverride = Partial<
  Pick<
    OrderTicketRiskPreviewEffectsInput,
    | 'snapshot'
    | 'status'
    | 'account'
    | 'riskSide'
    | 'entry'
    | 'orderKind'
    | 'limitPrice'
    | 'stopLoss'
    | 'takeProfit'
    | 'equityAllocationPercent'
    | 'riskAmount'
    | 'slOn'
    | 'tpOn'
    | 'stopGuard'
    | 'ticketStage'
    | 'unitsMode'
    | 'volumeManual'
  >
>;

interface FrameHost {
  request(callback: FrameRequestCallback): number;
  cancel(id: number): void;
  flush(): void;
}

let frames: FrameHost;
let restoreFrameGlobals: () => void = () => undefined;
let host: TauriHost;

function installFrames(): () => void {
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const previousRequest = window.requestAnimationFrame;
  const previousCancel = window.cancelAnimationFrame;
  frames = {
    request: (callback) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, callback);
      return id;
    },
    cancel: (id) => {
      pending.delete(id);
    },
    flush: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) {
        callback(0);
      }
    },
  };
  window.requestAnimationFrame = frames.request;
  window.cancelAnimationFrame = frames.cancel;
  return () => {
    window.requestAnimationFrame = previousRequest;
    window.cancelAnimationFrame = previousCancel;
  };
}

async function settlePromises(): Promise<void> {
  for (let turn = 0; turn < PROMISE_TICKS; turn += 1) {
    await Promise.resolve();
  }
}

async function flushFrames(): Promise<void> {
  await act(async () => {
    frames.flush();
    await settlePromises();
  });
}

async function advanceDebounce(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(RISK_PREVIEW_DEBOUNCE_MS);
    await settlePromises();
  });
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: settle };
}

function fails(reason: unknown): () => Promise<never> {
  return async () => {
    throw reason;
  };
}

function pendingRequest(stores: OrderTicketStores): () => Promise<unknown> {
  const current = stores.coordination.pendingRiskRequestRef.current;
  if (!current) {
    throw new Error('expected a pending risk request');
  }
  return current;
}

function isTimeoutCallback(handler: unknown): handler is () => void {
  return typeof handler === 'function';
}

function buildTicket(stores: OrderTicketStores, overrides: TicketOverride): OrderTicketRiskPreviewEffectsInput {
  return {
    snapshot: MARKET,
    status: CONNECTED,
    account: ACCOUNT,
    riskSide: 'buy',
    entry: '1.08500',
    orderKind: 'market',
    limitPrice: '',
    stopLoss: '1.08000',
    takeProfit: '1.09000',
    equityAllocationPercent: '25',
    riskAmount: '100.00',
    slOn: true,
    tpOn: true,
    ticketStage: 'edit',
    unitsMode: 'money',
    volumeManual: false,
    stopGuard: undefined,
    ...riskPreviewWiringOf(stores),
    ...overrides,
  };
}

interface RenderTicketOptions {
  readonly overrides?: TicketOverride;
  /** `null` visits the no-cached-quote branch; an omitted option uses the display preview. */
  readonly displayPreview?: RiskPreview | null;
  readonly brokerVersion?: number;
}

interface TicketRig {
  readonly stores: OrderTicketStores;
  rerender(overrides: TicketOverride): void;
  unmount(): void;
}

function renderTicket(options: RenderTicketOptions = {}): TicketRig {
  const stores = createOrderTicketStores();
  const display = options.displayPreview === undefined ? DISPLAY_PREVIEW : options.displayPreview;
  stores.coordination.riskPreviewDisplayRef.current = display ?? undefined;
  stores.coordination.riskBrokerVersion.current = options.brokerVersion;
  let overrides = options.overrides ?? {};
  const hook = renderHook(
    (props: { overrides: TicketOverride }) =>
      useOrderTicketRiskPreviewEffects(buildTicket(stores, props.overrides), BASIS),
    { initialProps: { overrides } },
  );
  return {
    stores,
    rerender: (nextOverrides) => {
      overrides = { ...overrides, ...nextOverrides };
      hook.rerender({ overrides });
    },
    unmount: () => hook.unmount(),
  };
}

/** Renders a ticket and lets its queued projection frame run, the way every projection case starts. */
async function renderAndFlush(options: RenderTicketOptions = {}): Promise<TicketRig> {
  const rig = renderTicket(options);
  await flushFrames();
  return rig;
}

/** Renders a ticket whose projection the broker rejects with the given reason, then lets that projection run. */
async function renderRejectedProjection(rejection: unknown, options: RenderTicketOptions = {}): Promise<TicketRig> {
  host.replies.project_risk_preview = fails(rejection);
  return renderAndFlush(options);
}

beforeEach(() => {
  vi.useFakeTimers();
  restoreFrameGlobals = installFrames();
  host = createTauriHost({
    project_risk_preview: () => PROJECTED_PREVIEW,
    request_risk_preview: () => undefined,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.restoreAllMocks();
  restoreFrameGlobals();
  vi.useRealTimers();
});

test('the edit effect publishes version one and debounces one request with the ticket data', async () => {
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });

  expect(rig.stores.draft.getState().draftVersion).toBe(1);
  expect(rig.stores.broker.getState().riskLoading).toBe(true);
  expect(rig.stores.broker.getState().riskError).toBeUndefined();
  expect(typeof rig.stores.coordination.pendingRiskRequestRef.current).toBe('function');
  expect(host.calls).toEqual([]);

  await advanceDebounce();

  expect(host.calls).toHaveLength(1);
  expect(host.calls[0]?.command).toBe('request_risk_preview');
  expect(host.calls[0]?.payload).toEqual(REQUEST_DATA);
  expect(rig.stores.coordination.pendingRiskRequestRef.current).toBeUndefined();
});

test('a pending request called before the debounce clears the timer and invokes the command immediately', async () => {
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });
  const request = pendingRequest(rig.stores);
  let outcome: unknown = 'unset';

  await act(async () => {
    outcome = await request();
    await settlePromises();
  });

  expect(outcome).toBeUndefined();
  expect(host.calls.map((call) => call.command)).toEqual(['request_risk_preview']);
  expect(rig.stores.coordination.pendingRiskRequestRef.current).toBeUndefined();

  await advanceDebounce();
  expect(host.calls).toHaveLength(1);
});

test('a fresh projection writes the projection and its volume from the cached broker quote', async () => {
  const rig = await renderAndFlush();

  expect(host.calls).toHaveLength(1);
  expect(host.calls[0]?.command).toBe('project_risk_preview');
  expect(host.calls[0]?.payload).toEqual(REQUEST_DATA);
  expect(rig.stores.broker.getState().riskProjection).toEqual(PROJECTED_PREVIEW);
  expect(rig.stores.draft.getState().orderVolume).toBe('0.42');
});

const PROJECTION_CASES: readonly {
  readonly name: string;
  readonly unitsMode: UnitsMode;
  readonly volumeManual: boolean;
  readonly displayPreview: RiskPreview | null;
  readonly projects: boolean;
}[] = [
  {
    name: 'money sizing with an automatic volume and a cached quote',
    unitsMode: 'money',
    volumeManual: false,
    displayPreview: DISPLAY_PREVIEW,
    projects: true,
  },
  {
    name: 'manual units entry',
    unitsMode: 'units',
    volumeManual: false,
    displayPreview: DISPLAY_PREVIEW,
    projects: false,
  },
  {
    name: 'a manually typed volume',
    unitsMode: 'money',
    volumeManual: true,
    displayPreview: DISPLAY_PREVIEW,
    projects: false,
  },
  {
    name: 'no cached broker quote',
    unitsMode: 'money',
    volumeManual: false,
    displayPreview: null,
    projects: false,
  },
];

for (const projectionCase of PROJECTION_CASES) {
  test(`the native sizing projection decision treats ${projectionCase.name}`, async () => {
    const rig = await renderAndFlush({
      displayPreview: projectionCase.displayPreview,
      overrides: { unitsMode: projectionCase.unitsMode, volumeManual: projectionCase.volumeManual },
    });

    expect(host.calls.map((call) => call.command)).toEqual(projectionCase.projects ? ['project_risk_preview'] : []);
    expect(rig.stores.broker.getState().riskProjection).toEqual(
      projectionCase.projects ? PROJECTED_PREVIEW : undefined,
    );
  });
}

test('a null projection leaves the projection and the volume untouched', async () => {
  host.replies.project_risk_preview = () => null;
  const rig = await renderAndFlush();

  expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);
  expectProjectionDropped(rig.stores);
});

test('a projection already answered by the broker version is discarded', async () => {
  const rig = await renderAndFlush({ brokerVersion: 1 });

  expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);
  expectProjectionDropped(rig.stores);
});

test('a projection resolving after the ticket entered review is discarded', async () => {
  const pendingProjection = createDeferred<RiskPreview | null>();
  host.replies.project_risk_preview = () => pendingProjection.promise;
  const rig = await renderAndFlush();
  expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);

  rig.rerender({ ticketStage: 'review' });
  await act(async () => {
    pendingProjection.resolve(PROJECTED_PREVIEW);
    await settlePromises();
  });

  expectProjectionDropped(rig.stores);
});

test('a native sizing rejection string surfaces as the risk error', async () => {
  host.replies.project_risk_preview = fails('Risk below minimum volume.');
  const rig = await renderAndFlush();

  expect(rig.stores.broker.getState().riskError).toBe('Risk below minimum volume.');
  expect(rig.stores.broker.getState().riskProjection).toBeUndefined();
});

/** The two rejections the ticket must not surface: one that is no string, and one the broker already answered. */
const HIDDEN_REJECTION_CASES: readonly { title: string; rejection: unknown; options: RenderTicketOptions }[] = [
  {
    title: 'a native sizing rejection that is not a string is not surfaced',
    rejection: new Error('projection failed'),
    options: {},
  },
  {
    title: 'a stale native sizing rejection string does not surface after the broker answered the version',
    rejection: 'Risk below minimum volume.',
    options: { brokerVersion: 1 },
  },
];

for (const hiddenCase of HIDDEN_REJECTION_CASES) {
  test(hiddenCase.title, async () => {
    const rig = await renderRejectedProjection(hiddenCase.rejection, hiddenCase.options);

    expect(host.calls.map((call) => call.command)).toEqual(['project_risk_preview']);
    expect(rig.stores.broker.getState().riskError).toBeUndefined();
  });
}

test('a failed debounced risk request stops loading and reports the unavailable preview', async () => {
  host.replies.request_risk_preview = fails(new Error('bridge offline'));
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });

  expect(rig.stores.broker.getState().riskLoading).toBe(true);

  await advanceDebounce();

  expect(host.calls.map((call) => call.command)).toEqual(['request_risk_preview']);
  expect(rig.stores.broker.getState().riskLoading).toBe(false);
  expect(rig.stores.broker.getState().riskError).toBe('Risk preview is unavailable.');
});

test('a rejected request from a superseded version neither clears loading nor reports an error', async () => {
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });
  const staleRequest = pendingRequest(rig.stores);

  rig.rerender({ entry: '1.08600' });
  expect(rig.stores.draft.getState().draftVersion).toBe(2);
  expect(rig.stores.broker.getState().riskLoading).toBe(true);

  host.replies.request_risk_preview = fails(new Error('bridge offline'));
  let rejected: unknown;
  await act(async () => {
    rejected = await staleRequest().catch((error: unknown) => error);
    await settlePromises();
  });

  expect(rejected).toBeInstanceOf(Error);
  expect(rig.stores.broker.getState().riskLoading).toBe(true);
  expect(rig.stores.broker.getState().riskError).toBeUndefined();
});

test('a failed pending request rethrows the failure after reporting it', async () => {
  host.replies.request_risk_preview = fails(new Error('bridge offline'));
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });
  const request = pendingRequest(rig.stores);
  let rejected: unknown;

  await act(async () => {
    rejected = await request().catch((error: unknown) => error);
    await settlePromises();
  });

  expect(rejected).toBeInstanceOf(Error);
  expect(rig.stores.broker.getState().riskLoading).toBe(false);
  expect(rig.stores.broker.getState().riskError).toBe('Risk preview is unavailable.');
});

test('changing a ticket input re-runs the effect for a new draft version and request', async () => {
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });

  expect(rig.stores.draft.getState().draftVersion).toBe(1);

  rig.rerender({ entry: '1.08600' });

  expect(rig.stores.draft.getState().draftVersion).toBe(2);
  await advanceDebounce();
  expect(host.calls).toHaveLength(1);
  expect(host.calls[0]?.command).toBe('request_risk_preview');
  expect(host.calls[0]?.payload).toEqual({ ...REQUEST_DATA, entry: '1.08600', draftVersion: 2 });
});

test('an account that is not loaded still renders and resets the preview state', async () => {
  const rig = renderTicket({ overrides: { account: undefined } });

  expect(rig.stores.draft.getState().draftVersion).toBe(1);
  expect(rig.stores.broker.getState().riskLoading).toBe(false);
  expect(rig.stores.broker.getState().riskError).toBeUndefined();

  await advanceDebounce();
  expect(host.calls).toEqual([]);
});

test('unmounting clears the pending debounce timer and cancels the queued projection frame', async () => {
  const rig = renderTicket();

  rig.unmount();
  await flushFrames();
  await advanceDebounce();

  expect(host.calls).toEqual([]);
});

test('a debounce timer from a superseded draft version sends no request', async () => {
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });

  rig.stores.coordination.riskVersion.current = 2;

  await advanceDebounce();

  expect(host.calls).toEqual([]);
});

test('a debounce callback that fires after the ticket left edit sends no request', async () => {
  const timerSpy = vi.spyOn(window, 'setTimeout');
  const rig = renderTicket({ overrides: { unitsMode: 'units' } });
  const debounceCall = timerSpy.mock.calls.find(([, timeout]) => timeout === RISK_PREVIEW_DEBOUNCE_MS);
  const handler = debounceCall?.[0];
  timerSpy.mockRestore();

  if (!isTimeoutCallback(handler)) {
    throw new Error('expected the debounce timer callback');
  }

  rig.rerender({ ticketStage: 'review' });
  await act(async () => {
    handler();
    await settlePromises();
  });

  expect(host.calls).toEqual([]);
});
