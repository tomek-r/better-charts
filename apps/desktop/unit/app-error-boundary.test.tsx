// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { AppErrorBoundary } from '../src/shared/ui/errorBoundary/AppErrorBoundary';

const CRASH_MESSAGE = 'hook order changed';
const STOPPED_HEADING = 'Better Charts has stopped';
const RELOAD_BUTTON = 'Reload';

afterEach(cleanup);

/** A screen that throws the given value while rendering, as a broken component does. */
function ThrowingChild({ error }: { error: unknown }): ReactNode {
  throw error;
}

/** Renders the boundary around the given children and returns the reload handler it was given. */
function renderBoundary(children: ReactNode): () => void {
  const onReload = vi.fn();
  render(<AppErrorBoundary onReload={onReload}>{children}</AppErrorBoundary>);
  return onReload;
}

test('the boundary shows its children while nothing throws', () => {
  renderBoundary(<p>Dashboard content</p>);

  expect(screen.getByText('Dashboard content')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a child that throws while rendering is replaced by an alert, and its sibling goes with it', () => {
  renderBoundary(
    <>
      <ThrowingChild error={new Error(CRASH_MESSAGE)} />
      <p>Sibling content</p>
    </>,
  );

  const alert = screen.getByRole('alert');
  expect(within(alert).getByRole('heading', { name: STOPPED_HEADING })).toBeTruthy();
  expect(alert.textContent).toContain(CRASH_MESSAGE);
  expect(screen.queryByText('Sibling content')).toBeNull();
});

test('a thrown value that is not an Error is shown as its own text', () => {
  renderBoundary(<ThrowingChild error="plain text" />);

  expect(screen.getByRole('alert').textContent).toContain('plain text');
});

test('pressing Reload calls onReload once', () => {
  const onReload = renderBoundary(<ThrowingChild error={new Error(CRASH_MESSAGE)} />);

  fireEvent.click(screen.getByRole('button', { name: RELOAD_BUTTON }));

  expect(onReload).toHaveBeenCalledTimes(1);
});
