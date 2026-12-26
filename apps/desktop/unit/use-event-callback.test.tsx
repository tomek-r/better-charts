// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useEventCallback } from '../src/shared/identity/useEventCallback';

/** The callback the hook wraps: it files a line under a log level and returns the line it wrote. */
type LogCallback = (level: number, text: string) => string;

afterEach(cleanup);

test('the handler hands its arguments to the callback and returns the line the callback returned', () => {
  const log = vi.fn<LogCallback>((level, text) => `${level} ${text}`);
  const { result } = renderHook(() => useEventCallback(log));

  expect(result.current(3, 'ticket sent')).toBe('3 ticket sent');
  expect(log.mock.calls).toEqual([[3, 'ticket sent']]);
});

test('a render with a new callback keeps the handler and routes it to the callback of the last commit', () => {
  const firstLog = vi.fn<LogCallback>((level, text) => `first ${level} ${text}`);
  const secondLog = vi.fn<LogCallback>((level, text) => `second ${level} ${text}`);
  const { result, rerender, unmount } = renderHook(({ log }: { log: LogCallback }) => useEventCallback(log), {
    initialProps: { log: firstLog },
  });
  const handler = result.current;

  rerender({ log: secondLog });

  expect(result.current).toBe(handler);
  expect(handler(2, 'price tick')).toBe('second 2 price tick');
  expect(secondLog.mock.calls).toEqual([[2, 'price tick']]);
  expect(firstLog.mock.calls).toEqual([]);

  unmount();
  // The layout effect registers no clean-up, so the handler still reads the callback of the last commit.
  expect(handler(5, 'after unmount')).toBe('second 5 after unmount');
  expect(secondLog.mock.calls).toEqual([
    [2, 'price tick'],
    [5, 'after unmount'],
  ]);
});
