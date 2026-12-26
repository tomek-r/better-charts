// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useTerminalProcess } from '../src/features/settings/setup/useTerminalProcess';
import type { Mt5BackendStatus, TerminalProcess } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

const BACKEND_CALL = { command: 'get_mt5_backend_status', payload: {} };

function statusOf(terminalProcess: TerminalProcess): Mt5BackendStatus {
  return {
    running: terminalProcess === 'running',
    terminalProcess,
    configured: true,
    autoStartEnabled: false,
  };
}

interface DeferredAnswer {
  readonly promise: Promise<Mt5BackendStatus>;
  resolve(status: Mt5BackendStatus): void;
}

function createDeferredAnswer(): DeferredAnswer {
  let resolveAnswer: ((status: Mt5BackendStatus) => void) | undefined;
  const promise = new Promise<Mt5BackendStatus>((resolve) => {
    resolveAnswer = resolve;
  });
  return {
    promise,
    resolve(status) {
      const settle = resolveAnswer;
      if (settle === undefined) {
        throw new Error('the answer resolver was not created');
      }
      settle(status);
    },
  };
}

function answerInTurn(...answers: DeferredAnswer[]): () => Promise<Mt5BackendStatus> {
  let asked = 0;
  return () => {
    const answer = answers[asked];
    if (answer === undefined) {
      throw new Error('the terminal process was asked more often than scripted');
    }
    asked += 1;
    return answer.promise;
  };
}

async function flushTicks(): Promise<void> {
  for (let tick = 0; tick < 20; tick += 1) {
    await Promise.resolve();
  }
}

async function flushReplies(): Promise<void> {
  await act(async () => {
    await flushTicks();
  });
}

async function sendAnswer(answer: DeferredAnswer, terminalProcess: TerminalProcess): Promise<void> {
  await act(async () => {
    answer.resolve(statusOf(terminalProcess));
    await flushTicks();
  });
}

async function advanceRecheck(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(5_000);
    await Promise.resolve();
  });
}

function renderTerminal(active: boolean) {
  return renderHook(({ active: isActive }: { active: boolean }) => useTerminalProcess(isActive), {
    initialProps: { active },
  });
}

/**
 * Checks the one status question went out, then lets its answer land: the running terminal process is shown.
 */
async function expectRunningAfterOneQuestion(hook: ReturnType<typeof renderTerminal>): Promise<void> {
  expect(host.calls).toEqual([BACKEND_CALL]);
  await flushReplies();
  expect(hook.result.current).toBe('running');
}

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    get_mt5_backend_status: () => statusOf('running'),
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.useRealTimers();
});

test('an active mount asks once and shows the reported terminal process', async () => {
  const hook = renderTerminal(true);
  await expectRunningAfterOneQuestion(hook);
});

test('a rejected inspection shows unknown instead of a stopped terminal', async () => {
  host.replies.get_mt5_backend_status = () => Promise.reject(new Error('terminal inspection failed'));
  const hook = renderTerminal(true);

  await flushReplies();
  expect(host.calls).toEqual([BACKEND_CALL]);
  expect(hook.result.current).toBe('unknown');
});

test('an inactive mount asks nothing and shows no terminal process', async () => {
  const hook = renderTerminal(false);

  await flushReplies();
  expect(host.calls).toEqual([]);
  expect(hook.result.current).toBeUndefined();
});

test('turning active from false to true asks and shows the answer', async () => {
  const hook = renderTerminal(false);
  expect(host.calls).toEqual([]);

  hook.rerender({ active: true });
  await expectRunningAfterOneQuestion(hook);
});

test('a stale answer arriving after a newer question is dropped', async () => {
  vi.useFakeTimers();
  const staleAnswer = createDeferredAnswer();
  const currentAnswer = createDeferredAnswer();
  host.replies.get_mt5_backend_status = answerInTurn(staleAnswer, currentAnswer);
  const hook = renderTerminal(true);

  expect(host.calls).toHaveLength(1);
  await advanceRecheck();
  expect(host.calls).toHaveLength(2);

  await sendAnswer(staleAnswer, 'running');
  expect(hook.result.current).toBeUndefined();

  await sendAnswer(currentAnswer, 'not_running');
  expect(hook.result.current).toBe('not_running');
});

test('leaving active clears the shown process and stops rechecking', async () => {
  vi.useFakeTimers();
  const hook = renderTerminal(true);
  await flushReplies();
  expect(hook.result.current).toBe('running');

  hook.rerender({ active: false });
  expect(hook.result.current).toBeUndefined();

  await advanceRecheck();
  expect(host.calls).toHaveLength(1);
});

test('an answer arriving after leaving active is dropped', async () => {
  const pendingAnswer = createDeferredAnswer();
  host.replies.get_mt5_backend_status = () => pendingAnswer.promise;
  const hook = renderTerminal(true);
  expect(host.calls).toHaveLength(1);

  hook.rerender({ active: false });
  await sendAnswer(pendingAnswer, 'running');

  expect(hook.result.current).toBeUndefined();
});

test('unmounting stops rechecking', async () => {
  vi.useFakeTimers();
  const hook = renderTerminal(true);
  await flushReplies();

  hook.unmount();
  await advanceRecheck();
  expect(host.calls).toHaveLength(1);
});
