// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { PartialCloseMenu } from '../src/features/partial-close/PartialCloseMenu';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';
import { partialCloseMenuPropsOf } from './helpers/partialCloseMenuProps';

/** 0.36 lots in 0.01 steps: all three presets fit, so the menu holds three presets and the custom entry. */
const SPLITTABLE_LIMITS: PartialCloseLimits = { volume: '0.36', min: '0.01', step: '0.01' };

/** The entry a keyboard walks to last: the custom volume entry, index 3 behind the three presets. */
const CUSTOM_ENTRY_INDEX = 3;

afterEach(cleanup);

test('mounting the menu focuses its first entry', () => {
  render(<PartialCloseMenu {...partialCloseMenuPropsOf(SPLITTABLE_LIMITS)} />);

  expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
});

test('a rerender with other props leaves focus on the entry the user walked to', () => {
  const view = render(<PartialCloseMenu {...partialCloseMenuPropsOf(SPLITTABLE_LIMITS)} />);
  const walkedTo = screen.getAllByRole('menuitem')[CUSTOM_ENTRY_INDEX];
  walkedTo.focus();

  view.rerender(<PartialCloseMenu {...partialCloseMenuPropsOf({ ...SPLITTABLE_LIMITS })} />);

  expect(document.activeElement).toBe(walkedTo);
});

test('a menu that opens again focuses its first entry again', () => {
  const first = render(<PartialCloseMenu {...partialCloseMenuPropsOf(SPLITTABLE_LIMITS)} />);
  screen.getAllByRole('menuitem')[CUSTOM_ENTRY_INDEX].focus();
  first.unmount();
  expect(document.activeElement).toBe(document.body);

  render(<PartialCloseMenu {...partialCloseMenuPropsOf(SPLITTABLE_LIMITS)} />);

  expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
});
