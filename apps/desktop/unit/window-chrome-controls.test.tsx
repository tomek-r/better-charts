// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { WindowControls } from '../src/features/chart-tabs/WindowControls';

afterEach(cleanup);

test('WindowControls renders Minimize, Maximize, and Close buttons and fires callbacks', () => {
  const onMinimize = vi.fn();
  const onToggleMaximize = vi.fn();
  const onClose = vi.fn();

  render(
    <WindowControls maximized={false} onMinimize={onMinimize} onToggleMaximize={onToggleMaximize} onClose={onClose} />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Minimize window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Maximize window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close window' }));

  expect(onMinimize).toHaveBeenCalledTimes(1);
  expect(onToggleMaximize).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('WindowControls labels the maximize button Restore window when maximized', () => {
  render(<WindowControls maximized onMinimize={vi.fn()} onToggleMaximize={vi.fn()} onClose={vi.fn()} />);

  expect(screen.getByRole('button', { name: 'Restore window' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Maximize window' })).toBeNull();
});
