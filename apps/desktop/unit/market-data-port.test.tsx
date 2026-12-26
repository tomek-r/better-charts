// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createChartBridge, type ChartBridge } from '../src/features/bridge/chartBridge';
import {
  createMarketDataConnection,
  type MarketDataConnection,
  type MarketDataPort,
  type TickProfileRequest,
} from '../src/features/bridge/marketDataPort';
import type { LiveProfileResult, ProfileCancelled, ProfileError, ProfileResult } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The window every request fixture spans: [FROM_MS, END_MS). */
const FROM_MS = 1_700_000_000_000;
const END_MS = 1_700_001_800_000;

/** The closed EURUSD range the failure and event cases answer. */
const CLOSED_REQUEST: TickProfileRequest = {
  symbol: 'EURUSD',
  fromMs: FROM_MS,
  endMs: END_MS,
  rowsLayout: { kind: 'rows', count: 24 },
  valueAreaPercent: 70,
};

/** The payload the host must receive for `CLOSED_REQUEST`: its own fields and two nulls for the absent window. */
const CLOSED_PAYLOAD: Record<string, unknown> = { ...CLOSED_REQUEST, liveUntilMs: null, liveKey: null };

/** A GBPUSD range clipped to the live edge: the host keeps that window live up to its own end. */
const LIVE_REQUEST: TickProfileRequest = {
  symbol: 'GBPUSD',
  fromMs: FROM_MS,
  endMs: END_MS,
  liveUntilMs: 1_700_002_000_000,
  liveKey: 'live-window',
  rowsLayout: { kind: 'ticksPerRow', ticks: 8 },
  valueAreaPercent: 100,
};

/** The payload the host must receive for `LIVE_REQUEST`: every field the port was handed, unchanged. */
const LIVE_PAYLOAD: Record<string, unknown> = { ...LIVE_REQUEST };

/** A USDJPY request at the falsy edge of both live fields: a zero deadline and an empty key are answers. */
const EDGE_REQUEST: TickProfileRequest = {
  symbol: 'USDJPY',
  fromMs: 0,
  endMs: 1,
  liveUntilMs: 0,
  liveKey: '',
  rowsLayout: { kind: 'rows', count: 1 },
  valueAreaPercent: 1,
};

/** The payload the host must receive for `EDGE_REQUEST`: the zero deadline and the empty key travel as given. */
const EDGE_PAYLOAD: Record<string, unknown> = { ...EDGE_REQUEST };

/** One request the port forwards and the exact payload the simulated host must receive for it. */
interface RequestCase {
  readonly name: string;
  readonly request: TickProfileRequest;
  readonly payload: Record<string, unknown>;
}

const REQUEST_CASES: readonly RequestCase[] = [
  { name: 'a closed range with no live window', request: CLOSED_REQUEST, payload: CLOSED_PAYLOAD },
  { name: 'a range clipped to the live edge', request: LIVE_REQUEST, payload: LIVE_PAYLOAD },
  { name: 'a zero deadline and an empty live key', request: EDGE_REQUEST, payload: EDGE_PAYLOAD },
];

/** The error event a rejected `CLOSED_REQUEST` publishes: the request it answers and the bridge's own text. */
const FAILED_REQUEST_EVENT: ProfileError = {
  symbol: 'EURUSD',
  fromMs: FROM_MS,
  endMs: END_MS,
  message: 'Volume profile request failed: EA offline',
};

/** One profile result, and the live result and cancelled event that answer the same window. */
const PROFILE_EVENT: ProfileResult = {
  source: 'ticks',
  barTimeframe: null,
  coveredFromMs: null,
  symbol: 'EURUSD',
  fromMs: FROM_MS,
  endMs: END_MS,
  complete: true,
  rejectedTicks: 0,
  actualRows: 1,
  totalWeight: 4,
  poc: '1.0850',
  vah: '1.0851',
  val: '1.0850',
  bidLevels: null,
  askLevels: null,
  bins: [{ low: '1.0850', high: '1.0851', total: '4', bid: '2', ask: '2' }],
};

const LIVE_PROFILE_EVENT: LiveProfileResult = { ...PROFILE_EVENT, liveKey: 'live-window' };
const CANCELLED_EVENT: ProfileCancelled = { symbol: 'EURUSD', fromMs: FROM_MS, endMs: END_MS };

/** The two commands the port sends and forgets: neither names a request, so neither reports anything. */
interface FireAndForgetCase {
  readonly name: string;
  readonly command: string;
  readonly payload: Record<string, unknown>;
  send(port: MarketDataPort): void;
}

const FIRE_AND_FORGET: readonly FireAndForgetCase[] = [
  {
    name: 'cancelling the load in flight',
    command: 'cancel_tick_profile',
    payload: {},
    send: (port) => port.cancelTickProfile(),
  },
  {
    name: 'releasing the live window',
    command: 'release_live_tick_profile',
    payload: { liveKey: 'live-window' },
    send: (port) => port.releaseLiveTickProfile('live-window'),
  },
];

/** The simulated host each case talks to: the three commands the port sends answer with nothing. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    request_tick_profile: () => null,
    cancel_tick_profile: () => null,
    release_live_tick_profile: () => null,
  });
});

afterEach(() => {
  host.restore();
});

/** The connection under test, over the real chart bridge of the simulated host. */
function connect(): MarketDataConnection {
  return createMarketDataConnection(createChartBridge());
}

/** A bridge whose every command rejects with `reason`, as a host that is gone would. */
function rejectingBridge(reason: Error): ChartBridge {
  return {
    invoke<Answer>(): Promise<Answer> {
      return Promise.reject(reason);
    },
    listen: () => Promise.reject(new Error('the market data port never listens')),
  };
}

/** The connection of a bridge that rejects every command, so the port can only fail through it. */
function connectRejectingHost(reason: Error): MarketDataConnection {
  return createMarketDataConnection(rejectingBridge(reason));
}

/** Lets the answer of every command the port sent settle, so a case reads what it produced. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Subscribes one listener to every event channel of the port; a case asserting silence reads this list. */
function recordAllEvents(port: MarketDataPort): unknown[] {
  const heard: unknown[] = [];
  port.onTickProfile((event) => heard.push(event));
  port.onTickProfileLive((event) => heard.push(event));
  port.onTickProfileCancelled((event) => heard.push(event));
  port.onTickProfileError((event) => heard.push(event));
  return heard;
}

for (const requestCase of REQUEST_CASES) {
  test(`requesting a tick profile of ${requestCase.name} sends the command and its payload`, async () => {
    const { port } = connect();

    port.requestTickProfile(requestCase.request);
    await settle();

    expect(host.calls).toStrictEqual([{ command: 'request_tick_profile', payload: requestCase.payload }]);
  });
}

test('a request the bridge rejects is published as a profile error naming the request and the failure', async () => {
  const { port } = connectRejectingHost(new Error('EA offline'));
  const errors: ProfileError[] = [];
  port.onTickProfileError((event) => errors.push(event));

  port.requestTickProfile(CLOSED_REQUEST);
  await settle();

  expect(errors).toStrictEqual([FAILED_REQUEST_EVENT]);
});

for (const commandCase of FIRE_AND_FORGET) {
  test(`${commandCase.name} sends ${commandCase.command} to the host`, async () => {
    const { port } = connect();

    commandCase.send(port);
    await settle();

    expect(host.calls).toStrictEqual([{ command: commandCase.command, payload: commandCase.payload }]);
  });

  test(`${commandCase.name} publishes nothing when the host rejects the command`, async () => {
    const { port } = connectRejectingHost(new Error('host is gone'));
    const heard = recordAllEvents(port);

    commandCase.send(port);
    await settle();

    expect(heard).toStrictEqual([]);
  });
}

test('each publisher reaches only its own listeners until a listener lets go', () => {
  const { port, publisher } = connect();
  const heard: unknown[] = [];
  const forgetProfile = port.onTickProfile((event) => heard.push(event));
  port.onTickProfileLive((event) => heard.push(event));
  port.onTickProfileCancelled((event) => heard.push(event));
  port.onTickProfileError((event) => heard.push(event));

  publisher.publishTickProfile(PROFILE_EVENT);
  publisher.publishTickProfileLive(LIVE_PROFILE_EVENT);
  publisher.publishTickProfileCancelled(CANCELLED_EVENT);
  publisher.publishTickProfileError(FAILED_REQUEST_EVENT);
  forgetProfile();
  publisher.publishTickProfile(PROFILE_EVENT);

  expect(heard).toStrictEqual([PROFILE_EVENT, LIVE_PROFILE_EVENT, CANCELLED_EVENT, FAILED_REQUEST_EVENT]);
});
