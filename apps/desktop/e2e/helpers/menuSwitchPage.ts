import { expect, type Locator } from '@playwright/test';

/**
 * The switch mark a menu row carries: a track with a thumb inside it, which the row slides along the track and
 * lights the track up while the switch is on.
 */

/** The aria-checked value the row reports at each switch state, which is how a screen reader hears the state. */
const ARIA_CHECKED: Record<'on' | 'off', 'true' | 'false'> = {
  on: 'true',
  off: 'false',
};

/** The thumb's computed transform at each switch state: at rest while off, one thumb width along while on. */
const THUMB_TRANSFORM: Record<'on' | 'off', string> = {
  on: 'matrix(1, 0, 0, 1, 12, 0)',
  off: 'none',
};

/**
 * Expects the row's switch to show the given state: the row reports that state to assistive technology as
 * aria-checked, and the thumb inside the track stands where that state puts it.
 */
export async function expectMenuSwitch(row: Locator, state: 'on' | 'off'): Promise<void> {
  await expect(row).toHaveAttribute('aria-checked', ARIA_CHECKED[state]);
  await expect(row.locator('.menu-switch > span')).toHaveCSS('transform', THUMB_TRANSFORM[state]);
}

/** The computed background colour of the row's switch track, which differs between the two switch states. */
export async function menuSwitchTrackColor(row: Locator): Promise<string> {
  return row.locator('.menu-switch').evaluate((track) => getComputedStyle(track).backgroundColor);
}
