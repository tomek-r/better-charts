// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { AppErrorBoundary } from '../src/shared/ui/errorBoundary/AppErrorBoundary';

const CRASH_MESSAGE = 'hook order changed';
const TOOLBAR_CRASH_MESSAGE = 'settings provider threw';
const STOPPED_HEADING = 'Better Charts has stopped';
const RELOAD_BUTTON = 'Reload';
const TOOLBAR_ACTION = 'Toolbar action';

afterEach(cleanup);

/** A screen that throws the given value while rendering, as a broken component does. */
function ThrowingChild({ error }: { error: Error }): ReactNode {
  throw error;
}

/** Renders the boundary around the given children and returns the reload handler it was given. */
function renderBoundary(
  children: ReactNode,
  toolbar: ReactNode = <button type="button">{TOOLBAR_ACTION}</button>,
): () => void {
  const onReload = vi.fn();
  render(
    <AppErrorBoundary onReload={onReload} toolbar={toolbar}>
      {children}
    </AppErrorBoundary>,
  );
  return onReload;
}

/** Returns the alert the boundary showed and asserts it announces the app stopped. */
function shownErrorScreen(): HTMLElement {
  const alert = screen.getByRole('alert');
  expect(within(alert).getByRole('heading', { name: STOPPED_HEADING })).toBeTruthy();
  return alert;
}

test('the boundary shows its children, and no toolbar, while nothing throws', () => {
  renderBoundary(<p>Dashboard content</p>);

  expect(screen.getByText('Dashboard content')).toBeTruthy();
  expect(screen.queryByRole('button', { name: TOOLBAR_ACTION })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a child that throws while rendering is replaced by an alert, and its sibling goes with it', () => {
  renderBoundary(
    <>
      <ThrowingChild error={new Error(CRASH_MESSAGE)} />
      <p>Sibling content</p>
    </>,
  );

  const alert = shownErrorScreen();
  expect(alert.textContent).not.toContain(CRASH_MESSAGE);
  expect(screen.queryByText('Sibling content')).toBeNull();
});

test('the toolbar shows outside the alert once a child throws', () => {
  renderBoundary(<ThrowingChild error={new Error(CRASH_MESSAGE)} />);

  const alert = screen.getByRole('alert');
  expect(screen.getByRole('button', { name: TOOLBAR_ACTION })).toBeTruthy();
  expect(within(alert).queryByRole('button', { name: TOOLBAR_ACTION })).toBeNull();
});

test('a toolbar that throws too leaves the alert and its Reload button', () => {
  renderBoundary(
    <ThrowingChild error={new Error(CRASH_MESSAGE)} />,
    <ThrowingChild error={new Error(TOOLBAR_CRASH_MESSAGE)} />,
  );

  const alert = shownErrorScreen();
  expect(within(alert).getByRole('button', { name: RELOAD_BUTTON })).toBeTruthy();
  expect(alert.textContent).not.toContain(TOOLBAR_CRASH_MESSAGE);
});

test('pressing Reload calls onReload once', () => {
  const onReload = renderBoundary(<ThrowingChild error={new Error(CRASH_MESSAGE)} />);

  fireEvent.click(screen.getByRole('button', { name: RELOAD_BUTTON }));

  expect(onReload).toHaveBeenCalledTimes(1);
});
