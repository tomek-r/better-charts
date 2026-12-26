// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';
import { renderPartialCloseMenu } from './helpers/partialCloseMenuRender';

/**
 * One lot in 0.1 steps with a 0.9 minimum: the 0.2, 0.5 and 0.7 lot presets all round below that minimum,
 * so every preset is stripped and only the custom entry remains.
 */
const NO_PRESET_LIMITS: PartialCloseLimits = { volume: '1', min: '0.9', step: '0.1' };

afterEach(cleanup);

test('a menu without any preset offers only the custom entry and focuses it on mount', () => {
  renderPartialCloseMenu(NO_PRESET_LIMITS);

  const entries = screen.getAllByRole('menuitem');

  expect(entries.map((entry) => entry.textContent)).toEqual(['Custom volume…']);
  expect(document.activeElement).toBe(entries[0]);
});
