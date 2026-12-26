// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useRevertUnlessSettled } from '../src/shared/ui/dialog/useRevertUnlessSettled';

/** The revert a dialog asks the ticket for when it leaves with its preview still unsettled. */
type Revert = () => void;

afterEach(cleanup);

test('a dialog that unmounts unsettled reverts its preview once, and not before it leaves', () => {
  const revert = vi.fn<Revert>();
  const { unmount } = renderHook(() => useRevertUnlessSettled(revert));

  expect(revert).not.toHaveBeenCalled();

  unmount();

  expect(revert.mock.calls).toEqual([[]]);
});

test('a dialog that settled its preview reverts nothing when it unmounts', () => {
  const revert = vi.fn<Revert>();
  const { result, unmount } = renderHook(() => useRevertUnlessSettled(revert));

  act(() => {
    result.current();
  });

  unmount();

  expect(revert).not.toHaveBeenCalled();
});
