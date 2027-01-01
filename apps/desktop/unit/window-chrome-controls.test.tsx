// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AppWindowControls } from '../src/features/chart-tabs/AppWindowControls';
import { showsWindowControls } from '../src/features/chart-tabs/showsWindowControls';
import type { WindowChromeState } from '../src/features/chart-tabs/useWindowChrome';
import { WindowControls } from '../src/features/chart-tabs/WindowControls';

afterEach(cleanup);

function renderControls(maximized: boolean) {
  const handlers = {
    onMinimize: vi.fn(),
    onToggleMaximize: vi.fn(),
    onClose: vi.fn(),
  };
  const view = render(<WindowControls maximized={maximized} {...handlers} />);
  return { ...view, ...handlers };
}

test('WindowControls renders Minimize, Maximize, and Close buttons and fires callbacks', () => {
  const { onMinimize, onToggleMaximize, onClose } = renderControls(false);

  fireEvent.click(screen.getByRole('button', { name: 'Minimize window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Maximize window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close window' }));

  expect(onMinimize).toHaveBeenCalledTimes(1);
  expect(onToggleMaximize).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('WindowControls labels the maximize button Restore window when maximized', () => {
  renderControls(true);

  expect(screen.getByRole('button', { name: 'Restore window' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Maximize window' })).toBeNull();
});

test('renders one button per window action with decorative icons inside the window-controls wrapper', () => {
  const { container } = renderControls(false);

  expect(container.querySelectorAll('.window-controls')).toHaveLength(1);

  const expected = [
    { label: 'Minimize window', isClose: false, lines: 1, rects: 0, paths: 0 },
    { label: 'Maximize window', isClose: false, lines: 0, rects: 1, paths: 0 },
    { label: 'Close window', isClose: true, lines: 2, rects: 0, paths: 0 },
  ];
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(expected.length);
  expected.forEach((spec, index) => {
    const button = buttons[index];
    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.getAttribute('aria-label')).toBe(spec.label);
    expect(button?.classList.contains('window-control-close')).toBe(spec.isClose);
    const svg = button?.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.querySelectorAll('line')).toHaveLength(spec.lines);
    expect(svg?.querySelectorAll('rect')).toHaveLength(spec.rects);
    expect(svg?.querySelectorAll('path')).toHaveLength(spec.paths);
  });
});

test('shows a restore icon with a path over a rect once the window is maximized', () => {
  renderControls(true);

  const restoreButton = screen.getByRole('button', { name: 'Restore window' });
  expect(restoreButton.querySelectorAll('path')).toHaveLength(1);
  expect(restoreButton.querySelectorAll('rect')).toHaveLength(1);
});

test('AppWindowControls drives the window it is given', () => {
  const chrome: WindowChromeState = {
    maximized: true,
    fullscreen: false,
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
  };
  render(<AppWindowControls chrome={chrome} />);

  fireEvent.click(screen.getByRole('button', { name: 'Minimize window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore window' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close window' }));

  expect(chrome.minimize).toHaveBeenCalledTimes(1);
  expect(chrome.toggleMaximize).toHaveBeenCalledTimes(1);
  expect(chrome.close).toHaveBeenCalledTimes(1);
});

test('only a Windows or Linux window in the app shows its own window buttons', () => {
  expect(showsWindowControls(true, 'windows')).toBe(true);
  expect(showsWindowControls(true, 'linux')).toBe(true);

  expect(showsWindowControls(true, 'macos')).toBe(false);
  expect(showsWindowControls(true, undefined)).toBe(false);
  expect(showsWindowControls(false, 'windows')).toBe(false);
  expect(showsWindowControls(false, undefined)).toBe(false);
});
