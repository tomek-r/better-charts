// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useLifetimeEffect } from '../src/shared/identity/useLifetimeEffect';
import { useRevertUnlessSettled } from '../src/shared/ui/dialog/useRevertUnlessSettled';

/** The revert a dialog asks the ticket for when it leaves with its preview still unsettled. */
type Revert = () => void;

afterEach(cleanup);

test('an effect that returns no clean-up runs once on mount and leaves nothing to call at unmount', () => {
  const readTicket = vi.fn<() => void>();
  const { unmount } = renderHook(() => useLifetimeEffect(readTicket));

  expect(readTicket.mock.calls).toEqual([[]]);

  unmount();

  expect(readTicket.mock.calls).toEqual([[]]);
});

test('a re-render that hands the hook a new effect runs nothing', () => {
  const firstRun = vi.fn<() => void>();
  const secondRun = vi.fn<() => void>();
  const { rerender } = renderHook(({ effect }: { effect: () => void }) => useLifetimeEffect(effect), {
    initialProps: { effect: firstRun },
  });

  rerender({ effect: secondRun });

  expect(firstRun.mock.calls).toEqual([[]]);
  expect(secondRun).not.toHaveBeenCalled();
});

test('unmounting runs the clean-up the effect returned, exactly once', () => {
  const dropPreview = vi.fn<() => void>();
  const { unmount } = renderHook(() => useLifetimeEffect(() => dropPreview));

  expect(dropPreview).not.toHaveBeenCalled();

  unmount();

  expect(dropPreview.mock.calls).toEqual([[]]);
});

test('a changed lifetime key cleans up the previous effect and runs the newest one', () => {
  const openPreview = vi.fn<() => void>();
  const dropFirst = vi.fn<() => void>();
  const dropSecond = vi.fn<() => void>();
  const drops = { first: dropFirst, second: dropSecond };
  const { rerender, unmount } = renderHook(
    ({ subject }: { subject: keyof typeof drops }) =>
      useLifetimeEffect(() => {
        openPreview();
        return drops[subject];
      }, subject),
    { initialProps: { subject: 'first' } },
  );

  expect(openPreview.mock.calls).toEqual([[]]);

  rerender({ subject: 'second' });

  expect(openPreview.mock.calls).toEqual([[], []]);
  expect(dropFirst.mock.calls).toEqual([[]]);
  expect(dropSecond).not.toHaveBeenCalled();

  unmount();

  expect(dropSecond.mock.calls).toEqual([[]]);
});

test('an unsettled dialog reverts through the newest onRevert at unmount, a settled one reverts nothing', () => {
  const firstRevert = vi.fn<Revert>();
  const secondRevert = vi.fn<Revert>();
  const unsettled = renderHook(({ revert }: { revert: Revert }) => useRevertUnlessSettled(revert), {
    initialProps: { revert: firstRevert },
  });

  unsettled.rerender({ revert: secondRevert });
  unsettled.unmount();

  expect(firstRevert).not.toHaveBeenCalled();
  expect(secondRevert.mock.calls).toEqual([[]]);

  const settledRevert = vi.fn<Revert>();
  const settled = renderHook(() => useRevertUnlessSettled(settledRevert));

  act(() => {
    settled.result.current();
  });
  settled.unmount();

  expect(settledRevert).not.toHaveBeenCalled();
});
