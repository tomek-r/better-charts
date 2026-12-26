// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import { loadingStageText, useLoadingStageText, type LoadingStage } from '../src/features/bridge/useLoadingStage';
import type { BridgeState } from '../src/shared/bridge/types';
import { createIsolatedBridgeSession } from './helpers/isolatedBridgeSession';

afterEach(cleanup);

interface StageMount {
  readonly hook: { readonly result: { readonly current: string } };
  readonly unmount: () => void;
  readonly commits: { count: number };
}

function createSession(): BridgeSession {
  return createIsolatedBridgeSession();
}

function setBridgeStatus(session: BridgeSession, state: BridgeState, readerConnected?: boolean): void {
  session.stores.connection.setters.setStatus({
    state,
    ...(readerConnected === undefined ? {} : { historyReaderConnected: readerConnected }),
  });
}

function mountStage(session: BridgeSession): StageMount {
  const commits = { count: 0 };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BridgeSessionScope session={session}>
      <Profiler
        id="loading-stage"
        onRender={() => {
          commits.count += 1;
        }}
      >
        {children}
      </Profiler>
    </BridgeSessionScope>
  );
  const hook = renderHook(() => useLoadingStageText(), { wrapper });
  return { hook, unmount: hook.unmount, commits };
}

function stage(overrides: Partial<LoadingStage>): LoadingStage {
  return {
    state: 'connected',
    historyReaderConnected: true,
    tickPickPending: false,
    historyWaitStartedAtMs: undefined,
    symbol: undefined,
    ...overrides,
  };
}

interface StageTextCase {
  readonly name: string;
  readonly stage: LoadingStage;
  readonly expected: string;
}

const STAGE_TEXT_CASES: readonly StageTextCase[] = [
  {
    name: 'connecting while the bridge is disconnected',
    stage: stage({ state: 'disconnected' }),
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'connecting while the bridge is connecting',
    stage: stage({ state: 'connecting' }),
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'connecting after a protocol error',
    stage: stage({ state: 'protocol_error' }),
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'waiting for the history reader before both data and ticks',
    stage: stage({ historyReaderConnected: false, tickPickPending: true, symbol: 'EURUSD' }),
    expected: 'Connected to MetaTrader 5. Waiting for its history reader…',
  },
  {
    name: 'connecting while the history reader is unbound',
    stage: stage({ state: 'connecting', historyReaderConnected: false }),
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'loading data when the history reader state is unknown',
    stage: stage({ historyReaderConnected: undefined }),
    expected: 'Loading chart data…',
  },
  {
    name: 'loading the named symbol data when the reader is connected',
    stage: stage({ historyReaderConnected: true, symbol: 'EURUSD' }),
    expected: 'Loading EURUSD data…',
  },
  {
    name: 'loading chart ticks for a pending tick pick without a symbol',
    stage: stage({ tickPickPending: true }),
    expected: 'Loading chart ticks…',
  },
  {
    name: 'loading the named symbol ticks for a pending tick pick',
    stage: stage({ tickPickPending: true, symbol: 'EURUSD' }),
    expected: 'Loading EURUSD ticks…',
  },
  {
    name: 'loading data when a pending tick pick already started its wait at zero',
    stage: stage({ tickPickPending: true, historyWaitStartedAtMs: 0, symbol: 'EURUSD' }),
    expected: 'Loading EURUSD data…',
  },
  {
    name: 'loading data when no tick pick is pending after a wait started',
    stage: stage({ tickPickPending: false, historyWaitStartedAtMs: 0, symbol: 'EURUSD' }),
    expected: 'Loading EURUSD data…',
  },
  {
    name: 'loading chart data when no tick pick is pending and no symbol is named',
    stage: stage({ tickPickPending: false }),
    expected: 'Loading chart data…',
  },
];

for (const stageCase of STAGE_TEXT_CASES) {
  test(`loadingStageText returns ${stageCase.name}`, () => {
    expect(loadingStageText(stageCase.stage)).toBe(stageCase.expected);
  });
}

interface HookStep {
  readonly name: string;
  readonly apply: (session: BridgeSession) => void;
  readonly expected: string;
}

const CONNECTION_STEPS: readonly HookStep[] = [
  {
    name: 'the initial disconnected status',
    apply: () => undefined,
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'a connected status with an unknown history reader',
    apply: (session) => setBridgeStatus(session, 'connected'),
    expected: 'Loading chart data…',
  },
  {
    name: 'a protocol error status',
    apply: (session) => setBridgeStatus(session, 'protocol_error'),
    expected: 'Connecting to MetaTrader 5…',
  },
  {
    name: 'a connected status with an unbound history reader',
    apply: (session) => setBridgeStatus(session, 'connected', false),
    expected: 'Connected to MetaTrader 5. Waiting for its history reader…',
  },
  {
    name: 'a connected status with a bound history reader',
    apply: (session) => setBridgeStatus(session, 'connected', true),
    expected: 'Loading chart data…',
  },
  {
    name: 'an unbound history reader again',
    apply: (session) => setBridgeStatus(session, 'connected', false),
    expected: 'Connected to MetaTrader 5. Waiting for its history reader…',
  },
  {
    name: 'a connecting status with an unbound history reader',
    apply: (session) => setBridgeStatus(session, 'connecting', false),
    expected: 'Connecting to MetaTrader 5…',
  },
];

const MARKET_STEPS: readonly HookStep[] = [
  {
    name: 'the default market state',
    apply: () => undefined,
    expected: 'Loading chart data…',
  },
  {
    name: 'a pending tick pick',
    apply: (session) => session.stores.market.setters.setTickPickPending(true),
    expected: 'Loading chart ticks…',
  },
  {
    name: 'a started history wait',
    apply: (session) => session.stores.market.setters.setHistoryWaitStartedAtMs(1_700_000_000_000),
    expected: 'Loading chart data…',
  },
  {
    name: 'a cleared history wait',
    apply: (session) => session.stores.market.setters.setHistoryWaitStartedAtMs(undefined),
    expected: 'Loading chart ticks…',
  },
  {
    name: 'a named history wait symbol',
    apply: (session) => session.stores.market.setters.setHistoryWaitSymbol('EURUSD'),
    expected: 'Loading EURUSD ticks…',
  },
  {
    name: 'a finished tick pick',
    apply: (session) => session.stores.market.setters.setTickPickPending(false),
    expected: 'Loading EURUSD data…',
  },
  {
    name: 'a changed history wait symbol',
    apply: (session) => session.stores.market.setters.setHistoryWaitSymbol('GBPUSD'),
    expected: 'Loading GBPUSD data…',
  },
  {
    name: 'no history wait symbol',
    apply: (session) => session.stores.market.setters.setHistoryWaitSymbol(undefined),
    expected: 'Loading chart data…',
  },
];

function followSteps(session: BridgeSession, steps: readonly HookStep[]): void {
  const { hook } = mountStage(session);
  for (const step of steps) {
    act(() => {
      step.apply(session);
    });
    expect(hook.result.current, step.name).toBe(step.expected);
  }
}

test('the hook follows the connection status and history reader fields', () => {
  const session = createSession();
  followSteps(session, CONNECTION_STEPS);
});

test('the hook follows the market fields that decide the loading words', () => {
  const session = createSession();
  setBridgeStatus(session, 'connected', true);
  followSteps(session, MARKET_STEPS);
});

test('the hook names itself when called outside a bridge session scope', () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    expect(() => renderHook(() => useLoadingStageText())).toThrow(
      'useLoadingStageText must be used inside BridgeSessionProvider.',
    );
  } finally {
    errorSpy.mockRestore();
  }
});

test('unrelated store writes and an unmount leave the commit count unchanged', () => {
  const session = createSession();
  setBridgeStatus(session, 'connected', true);
  const { hook, commits, unmount } = mountStage(session);
  const committed = commits.count;

  expect(hook.result.current).toBe('Loading chart data…');
  act(() => {
    session.stores.connection.setters.setStatus((current) => ({ ...current, lastHeartbeat: 'still connected' }));
    session.stores.market.setters.setChartError('History request could not be sent.');
  });
  expect(hook.result.current).toBe('Loading chart data…');
  expect(commits.count).toBe(committed);

  unmount();
  const afterUnmount = commits.count;
  act(() => {
    session.stores.market.setters.setHistoryWaitSymbol('EURUSD');
  });
  expect(commits.count).toBe(afterUnmount);
});
