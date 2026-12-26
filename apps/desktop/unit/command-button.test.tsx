// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CommandButton } from '../src/shared/ui/button/CommandButton';

afterEach(cleanup);

test('a command hands the props it does not name itself to the button element', () => {
  const onClick = vi.fn<() => void>();
  render(
    <CommandButton label="Close position" className="command-button" tabIndex={2} onClick={onClick}>
      <span>Close</span>
    </CommandButton>,
  );

  const button = screen.getByRole('button', { name: 'Close position' });
  expect(button.getAttribute('type')).toBe('button');
  expect(button.getAttribute('title')).toBe('Close position');
  expect(button.getAttribute('aria-pressed')).toBeNull();
  expect(button.getAttribute('class')).toBe('command-button');
  expect(button.getAttribute('tabindex')).toBe('2');
  expect(button.textContent).toBe('Close');

  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});
