// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useStore } from 'zustand';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  createOrderTicketStores,
  type OrderTicketDraftStore,
  type OrderTicketStores,
} from '../src/features/order-ticket/draft/orderTicketStores';
import type { StopDistanceGuard } from '../src/features/order-ticket/exits/stopDistance';
import {
  useOrderTicketRiskPreviewEffects,
  type OrderTicketRiskBasis,
  type OrderTicketRiskPreviewEffectsInput,
} from '../src/features/order-ticket/riskPreview/useOrderTicketRiskPreviewEffects';
import type { AccountSnapshot, BridgeStatus, MarketSnapshot, RiskPreview } from '../src/shared/bridge/types';
import { createTauriHost, type TauriCall, type TauriHost } from './helpers/tauriHost';
import { expectProjectionDropped, riskPreviewWiringOf } from './helpers/riskPreviewEffects';
import { accountOf, connectedStatusOf, marketSnapshotOf, riskPreviewOf } from './helpers/tradingData';

const BASE_SNAPSHOT: MarketSnapshot = marketSnapshotOf({ symbol: 'TEST', timeframe: 'M1' });

const BASE_STATUS: BridgeStatus = connectedStatusOf({ marketSession: undefined });

const BASE_ACCOUNT: AccountSnapshot = accountOf({ currencyDigits: undefined });

const CLEAR_GUARD: StopDistanceGuard = { slTooClose: false, tpTooClose: false };

const BASE_BASIS: OrderTicketRiskBasis = { riskMode: 'money', effectiveRiskAmount: '50' };

const ELIGIBLE_DRAFT: Partial<OrderTicketDraftStore> = {
  riskSide: 'buy',
  entry: '100',
  stopLoss: '99',
  takeProfit: '101',
  equityAllocationPercent: '25',
  riskAmount: '50',
  orderKind: 'market',
  limitPrice: '',
  ticketStage: 'edit',
  unitsMode: 'money',
  slOn: true,
  tpOn: true,
  volumeManual: false,
};

const PROJECTED_PREVIEW: RiskPreview = riskPreviewOf({
  symbol: 'TEST',
  draftVersion: 1,
  entry: '100',
  stopLoss: '99',
  takeProfit: '101',
  riskBudget: '50',
  volume: '0.25',
  estimatedRisk: '50.00',
  estimatedReward: '75.00',
  estimatedMargin: '10.00',
  rr: '1.50',
  quotedAtMs: 1,
});

interface Scenario {
  readonly snapshot: MarketSnapshot;
  readonly status: BridgeStatus;
  readonly account: AccountSnapshot | undefined;
  readonly stopGuard: StopDistanceGuard | undefined;
  readonly basis: OrderTicketRiskBasis;
}

interface ScenarioOverrides {
  readonly draft?: Partial<OrderTicketDraftStore>;
  readonly basis?: Partial<OrderTicketRiskBasis>;
  readonly snapshot?: Partial<MarketSnapshot>;
  readonly status?: Partial<BridgeStatus>;
  readonly account?: Partial<AccountSnapshot> | null;
  readonly stopGuard?: StopDistanceGuard | null;
  readonly prepare?: (stores: OrderTicketStores) => void;
}

interface Rig {
  readonly stores: OrderTicketStores;
  readonly unmount: () => void;
}

interface FrameEntry {
  readonly id: number;
  readonly callback: FrameRequestCallback;
}

interface FrameControl {
  readonly cancelled: readonly number[];
  pending(): readonly FrameEntry[];
  flush(): Promise<void>;
}

let host: TauriHost;
let frames: FrameControl;

function buildScenario(overrides: ScenarioOverrides): Scenario {
  return {
    snapshot: { ...BASE_SNAPSHOT, ...(overrides.snapshot ?? {}) },
    status: { ...BASE_STATUS, ...(overrides.status ?? {}) },
    account: overrides.account === null ? undefined : { ...BASE_ACCOUNT, ...(overrides.account ?? {}) },
    stopGuard: overrides.stopGuard === null ? undefined : (overrides.stopGuard ?? CLEAR_GUARD),
    basis: { ...BASE_BASIS, ...(overrides.basis ?? {}) },
  };
}

function ticketFrom(
  stores: OrderTicketStores,
  draft: OrderTicketDraftStore,
  scenario: Scenario,
): OrderTicketRiskPreviewEffectsInput {
  return {
    snapshot: scenario.snapshot,
    status: scenario.status,
    account: scenario.account,
    stopGuard: scenario.stopGuard,
    riskSide: draft.riskSide,
    entry: draft.entry,
    orderKind: draft.orderKind,
    limitPrice: draft.limitPrice,
    stopLoss: draft.stopLoss,
    takeProfit: draft.takeProfit,
    equityAllocationPercent: draft.equityAllocationPercent,
    riskAmount: draft.riskAmount,
    slOn: draft.slOn,
    tpOn: draft.tpOn,
    ticketStage: draft.ticketStage,
    unitsMode: draft.unitsMode,
    volumeManual: draft.volumeManual,
    ...riskPreviewWiringOf(stores),
  };
}

function mountRig(overrides: ScenarioOverrides = {}): Rig {
  const stores = createOrderTicketStores();
  stores.draft.setState({ ...ELIGIBLE_DRAFT, ...(overrides.draft ?? {}) });
  overrides.prepare?.(stores);
  const scenario = buildScenario(overrides);
  const hook = renderHook(
    (props: Scenario) => {
      const draft = useStore(stores.draft, (state) => state);
      useOrderTicketRiskPreviewEffects(ticketFrom(stores, draft, props), props.basis);
    },
    { initialProps: scenario },
  );
  return { stores, unmount: hook.unmount };
}

function updateDraft(stores: OrderTicketStores, patch: Partial<OrderTicketDraftStore>): void {
  act(() => {
    stores.draft.setState(patch);
  });
}

function showCachedPreview(stores: OrderTicketStores): void {
  stores.coordination.riskPreviewDisplayRef.current = PROJECTED_PREVIEW;
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) {
      await Promise.resolve();
    }
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flushMicrotasks();
}

function installFrames(): FrameControl {
  let nextId = 1;
  let entries: FrameEntry[] = [];
  const cancelled: number[] = [];
  const request = vi.fn<(callback: FrameRequestCallback) => number>((callback) => {
    const id = nextId;
    nextId += 1;
    entries = [...entries, { id, callback }];
    return id;
  });
  const cancel = vi.fn<(handle: number) => void>((handle) => {
    cancelled.push(handle);
    entries = entries.filter((entry) => entry.id !== handle);
  });
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  return {
    cancelled,
    pending: () => entries,
    async flush() {
      const running = entries;
      entries = [];
      await act(async () => {
        for (const entry of running) {
          entry.callback(0);
        }
      });
      await flushMicrotasks();
    },
  };
}

function requestPayload(calls: readonly TauriCall[]): Record<string, unknown> {
  expect(calls).toHaveLength(1);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('expected one request call');
  }
  expect(call.command).toBe('request_risk_preview');
  return call.payload;
}

interface EligibilityCase extends ScenarioOverrides {
  readonly name: string;
  readonly valid: boolean;
}

function equityCase(name: string, valid: boolean, riskAmount: string, effectiveRiskAmount: string): EligibilityCase {
  return {
    name,
    valid,
    draft: { unitsMode: 'equity', riskAmount },
    basis: { riskMode: 'equity', effectiveRiskAmount },
  };
}

const ELIGIBILITY_CASES: readonly EligibilityCase[] = [
  { name: 'accepts a fully eligible money-mode ticket', valid: true },
  { name: 'rejects a disconnected bridge', valid: false, status: { state: 'disconnected' } },
  { name: 'rejects a missing account', valid: false, account: null },
  { name: 'rejects a blank stop loss', valid: false, draft: { stopLoss: '   ' } },
  {
    name: 'rejects a blank equity-mode risk budget',
    valid: false,
    draft: { unitsMode: 'equity' },
    basis: { riskMode: 'equity', effectiveRiskAmount: '   ' },
  },
  { name: 'rejects a zero entry', valid: false, draft: { entry: '0' } },
  equityCase('rejects a zero risk amount in equity mode', false, '0', '50'),
  equityCase('rejects a risk amount above the maximum', false, '101', '50'),
  equityCase('accepts a risk amount at the maximum', true, '100', '50'),
  equityCase('accepts equity risk with a zero money budget', true, '50', '0'),
  {
    name: 'accepts a money budget while the equity amount is zero',
    valid: true,
    draft: { riskAmount: '0' },
    basis: { riskMode: 'money', effectiveRiskAmount: '50' },
  },
  {
    name: 'rejects a zero money risk budget',
    valid: false,
    draft: { riskAmount: '50' },
    basis: { riskMode: 'money', effectiveRiskAmount: '0' },
  },
  { name: 'accepts a ticket with no stop-distance guard', valid: true, stopGuard: null },
  {
    name: 'rejects a stop loss inside the stop distance',
    valid: false,
    stopGuard: { slTooClose: true, tpTooClose: false },
  },
  {
    name: 'rejects a take profit inside the stop distance',
    valid: false,
    stopGuard: { slTooClose: false, tpTooClose: true },
  },
];

interface PayloadCase extends ScenarioOverrides {
  readonly name: string;
  readonly expectedTakeProfit: string | null;
  readonly expectedRiskAmount: string;
  readonly expectedRiskPercent: string | null;
}

function payloadCase(
  name: string,
  overrides: ScenarioOverrides,
  expected: readonly [string | null, string, string | null],
): PayloadCase {
  return {
    name,
    ...overrides,
    expectedTakeProfit: expected[0],
    expectedRiskAmount: expected[1],
    expectedRiskPercent: expected[2],
  };
}

const PAYLOAD_CASES: readonly PayloadCase[] = [
  payloadCase('omits an off take profit', { draft: { tpOn: false } }, [null, '50', null]),
  payloadCase('omits a blank take profit', { draft: { takeProfit: '   ' } }, [null, '50', null]),
  payloadCase('trims an on take profit', { draft: { takeProfit: ' 101 ' } }, ['101', '50', null]),
  payloadCase(
    'carries the equity risk percent beside the money budget',
    {
      draft: { unitsMode: 'equity', riskAmount: '50' },
      basis: { riskMode: 'equity', effectiveRiskAmount: '37.5' },
    },
    ['101', '37.5', '50'],
  ),
];

interface ProjectionRejectCase {
  readonly name: string;
  readonly afterLaunch: (rig: Rig) => void;
}

const PROJECTION_REJECT_CASES: readonly ProjectionRejectCase[] = [
  {
    name: 'a newer draft version superseded it',
    afterLaunch: (rig) => updateDraft(rig.stores, { entry: '101' }),
  },
  {
    name: 'the ticket left edit for review',
    afterLaunch: (rig) => updateDraft(rig.stores, { ticketStage: 'review' }),
  },
  {
    name: 'the broker already answered that draft version',
    afterLaunch: (rig) => {
      rig.stores.coordination.riskBrokerVersion.current = rig.stores.coordination.riskVersion.current;
    },
  },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  frames = installFrames();
  host = createTauriHost({
    request_risk_preview: () => null,
    project_risk_preview: () => null,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

for (const eligibilityCase of ELIGIBILITY_CASES) {
  test(`debounced preview eligibility: ${eligibilityCase.name}`, () => {
    const rig = mountRig(eligibilityCase);
    expect(rig.stores.broker.getState().riskLoading).toBe(eligibilityCase.valid);
    expect(rig.stores.coordination.pendingRiskRequestRef.current !== undefined).toBe(eligibilityCase.valid);
  });
}

test('the debounced request carries the exact draft payload', async () => {
  const rig = mountRig();
  expect(rig.stores.broker.getState().riskLoading).toBe(true);
  await advance(100);
  expect(host.calls).toEqual([
    {
      command: 'request_risk_preview',
      payload: {
        symbol: 'TEST',
        side: 'buy',
        entry: '100',
        stopLoss: '99',
        takeProfit: '101',
        riskAmount: '50',
        riskPercent: null,
        equityAllocationPercent: '25',
        draftVersion: 1,
      },
    },
  ]);
});

for (const payloadCase of PAYLOAD_CASES) {
  test(`the request payload ${payloadCase.name}`, async () => {
    mountRig(payloadCase);
    await advance(100);
    const payload = requestPayload(host.calls);
    expect(payload.takeProfit).toBe(payloadCase.expectedTakeProfit);
    expect(payload.riskAmount).toBe(payloadCase.expectedRiskAmount);
    expect(payload.riskPercent).toBe(payloadCase.expectedRiskPercent);
  });
}

test('a projection for the current edit draft sets the projection and order volume', async () => {
  host.replies.project_risk_preview = () => PROJECTED_PREVIEW;
  const rig = mountRig({ prepare: showCachedPreview });
  expect(frames.pending()).toHaveLength(1);
  await frames.flush();
  expect(rig.stores.broker.getState().riskProjection).toStrictEqual(PROJECTED_PREVIEW);
  expect(rig.stores.draft.getState().orderVolume).toBe('0.25');
});

for (const rejectCase of PROJECTION_REJECT_CASES) {
  test(`a projection is dropped when ${rejectCase.name}`, async () => {
    let resolveProjection: ((preview: RiskPreview) => void) | undefined;
    host.replies.project_risk_preview = () =>
      new Promise<RiskPreview>((resolve) => {
        resolveProjection = resolve;
      });
    const rig = mountRig({ prepare: showCachedPreview });
    await frames.flush();
    expect(resolveProjection).toBeDefined();
    rejectCase.afterLaunch(rig);
    await act(async () => {
      resolveProjection?.(PROJECTED_PREVIEW);
    });
    await flushMicrotasks();
    expectProjectionDropped(rig.stores);
  });
}

test('unmount clears the debounce and cancels the queued projection frame', async () => {
  const rig = mountRig({ prepare: showCachedPreview });
  const pendingFrame = frames.pending()[0];
  if (pendingFrame === undefined) {
    throw new Error('expected a queued projection frame');
  }
  rig.unmount();
  expect(frames.cancelled).toContain(pendingFrame.id);
  await advance(200);
  expect(host.calls).toEqual([]);
});
