// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useStableActions } from '../src/shared/identity/useStableActions';

afterEach(cleanup);

/** Actions named by a key list; each answers with the key that made it, so a key swapped for another shows. */
function actionsFor(keys: readonly string[]): Record<string, (value: string) => string> {
  const actions: Record<string, (value: string) => string> = {};
  for (const key of keys) {
    actions[key] = (value) => `${key}:${value}`;
  }
  return actions;
}

test('returns one function per key that forwards its arguments and result to the action', () => {
  const add = vi.fn<(a: number, b: number) => number>((a, b) => a + b);
  const shout = vi.fn<(text: string) => string>((text) => text.toUpperCase());
  const { result } = renderHook(() => useStableActions({ add, shout }));

  expect(Object.keys(result.current)).toStrictEqual(['add', 'shout']);
  expect(result.current.add(2, 3)).toBe(5);
  expect(result.current.shout('hi')).toBe('HI');
  expect(add.mock.calls).toStrictEqual([[2, 3]]);
  expect(shout.mock.calls).toStrictEqual([['hi']]);
});

test('calls the action of the latest committed render and keeps the returned functions', () => {
  const first = vi.fn<(value: string) => string>(() => 'first');
  const second = vi.fn<(value: string) => string>(() => 'second');
  const { result, rerender } = renderHook(
    ({ action }: { action: (value: string) => string }) => useStableActions({ label: action }),
    { initialProps: { action: first } },
  );
  const stable = result.current;

  expect(stable.label('x')).toBe('first');

  rerender({ action: second });
  expect(result.current).toBe(stable);
  expect(stable.label('x')).toBe('second');
  expect(first.mock.calls).toStrictEqual([['x']]);
  expect(second.mock.calls).toStrictEqual([['x']]);
});

test('keeps the returned object while the key set stays and rebuilds it when the key set changes', () => {
  const { result, rerender } = renderHook(
    ({ keys }: { keys: readonly string[] }) => useStableActions(actionsFor(keys)),
    { initialProps: { keys: ['alpha'] } },
  );
  const single = result.current;

  expect(Object.keys(single)).toStrictEqual(['alpha']);
  expect(single.alpha('x')).toBe('alpha:x');

  rerender({ keys: ['alpha'] });
  expect(result.current).toBe(single);

  rerender({ keys: ['alpha', 'beta'] });
  expect(result.current).not.toBe(single);
  expect(Object.keys(result.current)).toStrictEqual(['alpha', 'beta']);
  expect(result.current.beta('y')).toBe('beta:y');
});
