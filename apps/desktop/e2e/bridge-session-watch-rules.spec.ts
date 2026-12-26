import { expect, test } from '@playwright/test';

import { createBridgeSessionWatch } from '../src/features/bridge/bridgeSessionWatch';
import type { BridgeStatus } from '../src/shared/bridge/types';

type BridgeState = BridgeStatus['state'];
type BridgeIdentity = Pick<BridgeStatus, 'terminal' | 'account' | 'server'>;
type RecordedIdentities = { incoming: string; remembered: string };

const demoAccount: BridgeIdentity = { terminal: 'T1', account: '1001', server: 'Demo' };
const liveAccount: BridgeIdentity = { terminal: 'T2', account: '2002', server: 'Live' };

const statusOf = (state: BridgeState, identity: BridgeIdentity = {}): BridgeStatus => ({ state, ...identity });

type SessionWatch = ReturnType<typeof createBridgeSessionWatch>;

/** A watch remembering `remembered` as the bridge identity it last heard, or nothing when it is absent. */
const watchFor = (run: { bridgeState: BridgeState }, remembered?: BridgeIdentity): SessionWatch => {
  const watch = createBridgeSessionWatch(run);
  if (remembered !== undefined) {
    watch.rememberBridgeIdentity(statusOf('connected', remembered));
  }
  return watch;
};

type StartCase = {
  name: string;
  bridgeState: BridgeState;
  remembered?: BridgeIdentity;
  next: BridgeStatus;
  expected: boolean;
};

const startCases: StartCase[] = [
  {
    name: 'connected status after a connected state with no bridge remembered yet',
    bridgeState: 'connected',
    next: statusOf('connected'),
    expected: false,
  },
  {
    name: 'connected status naming the remembered bridge',
    bridgeState: 'connected',
    remembered: demoAccount,
    next: statusOf('connected', demoAccount),
    expected: false,
  },
  {
    name: 'connected status naming another bridge than the remembered one',
    bridgeState: 'connected',
    remembered: demoAccount,
    next: statusOf('connected', liveAccount),
    expected: true,
  },
  {
    name: 'disconnected status after a connected state',
    bridgeState: 'connected',
    next: statusOf('disconnected'),
    expected: true,
  },
  {
    name: 'connecting status after a connected state',
    bridgeState: 'connected',
    next: statusOf('connecting'),
    expected: true,
  },
  {
    name: 'protocol_error status after a connected state',
    bridgeState: 'connected',
    next: statusOf('protocol_error'),
    expected: true,
  },
  {
    name: 'connected status while the watch last heard a disconnection',
    bridgeState: 'disconnected',
    next: statusOf('connected'),
    expected: true,
  },
  {
    name: 'connected status while the watch last heard a protocol_error',
    bridgeState: 'protocol_error',
    next: statusOf('connected'),
    expected: true,
  },
  {
    name: 'disconnected status naming another bridge than the remembered one',
    bridgeState: 'connected',
    remembered: demoAccount,
    next: statusOf('disconnected', liveAccount),
    expected: true,
  },
];

test('a connected status of the remembered bridge after a connected state starts no session', () => {
  for (const startCase of startCases) {
    const watch = watchFor({ bridgeState: startCase.bridgeState }, startCase.remembered);
    expect(watch.startsNewSession(startCase.next), startCase.name).toBe(startCase.expected);
  }
});

test('createBridgeSessionWatch exposes the shared session steps', () => {
  const watch = watchFor({ bridgeState: 'disconnected' });
  expect(Object.keys(watch)).toEqual(['rememberBridgeIdentity', 'startsNewSession', 'applyBridgeStatus']);
});

type ApplyCase = {
  name: string;
  bridgeState: BridgeState;
  remembered?: BridgeIdentity;
  status: BridgeStatus;
  expectedStarted: boolean;
  expectedResets: RecordedIdentities[];
  expectedBridgeState: BridgeState;
};

const applyCases: ApplyCase[] = [
  {
    name: 'connected status of the remembered demo account after connected',
    bridgeState: 'connected',
    remembered: demoAccount,
    status: statusOf('connected', demoAccount),
    expectedStarted: false,
    expectedResets: [],
    expectedBridgeState: 'connected',
  },
  {
    name: 'connected status naming the demo account after a disconnection',
    bridgeState: 'disconnected',
    status: statusOf('connected', demoAccount),
    expectedStarted: true,
    expectedResets: [{ incoming: 'T1|1001|Demo', remembered: '' }],
    expectedBridgeState: 'connected',
  },
  {
    name: 'connected status naming the live account while the demo account is remembered',
    bridgeState: 'connected',
    remembered: demoAccount,
    status: statusOf('connected', liveAccount),
    expectedStarted: true,
    expectedResets: [{ incoming: 'T2|2002|Live', remembered: 'T1|1001|Demo' }],
    expectedBridgeState: 'connected',
  },
  {
    name: 'disconnected status naming no bridge after connected',
    bridgeState: 'connected',
    status: statusOf('disconnected'),
    expectedStarted: true,
    expectedResets: [{ incoming: '||', remembered: '' }],
    expectedBridgeState: 'disconnected',
  },
];

test('applyBridgeStatus answers whether the session started and resets only then', () => {
  for (const applyCase of applyCases) {
    const run: { bridgeState: BridgeState } = { bridgeState: applyCase.bridgeState };
    const watch = watchFor(run, applyCase.remembered);
    const resets: RecordedIdentities[] = [];
    const started = watch.applyBridgeStatus(applyCase.status, (identities) => {
      resets.push(identities);
    });
    expect(started, applyCase.name).toBe(applyCase.expectedStarted);
    expect(resets, applyCase.name).toEqual(applyCase.expectedResets);
    expect(run.bridgeState, applyCase.name).toBe(applyCase.expectedBridgeState);
  }
});

test('applyBridgeStatus remembers the incoming identity and state for the next status', () => {
  const run: { bridgeState: BridgeState } = { bridgeState: 'disconnected' };
  const watch = watchFor(run);
  watch.applyBridgeStatus(statusOf('connected', demoAccount), () => undefined);
  expect(run.bridgeState).toBe('connected');
  expect(watch.startsNewSession(statusOf('connected', demoAccount))).toBe(false);
  expect(watch.startsNewSession(statusOf('connected', liveAccount))).toBe(true);
  watch.applyBridgeStatus(statusOf('disconnected'), () => undefined);
  expect(run.bridgeState).toBe('disconnected');
  expect(watch.startsNewSession(statusOf('connected', liveAccount))).toBe(true);
});
