import { expect, test } from 'vitest';
import { axisTagTextColor } from '../src/features/chart/engine/text/priceTag';
import { darkPalette, lightPalette } from '../src/shared/theme/palette';

/** The ink every default axis tag fill carries: white in both themes, where every fill is dark enough. */
const WHITE_TEXT = '#ffffff';

/** The ink a fill bright enough to wash white out takes instead. */
const DARK_TEXT = '#0b1120';

test('gives every default badge fill white text in both themes', () => {
  const fills = [
    lightPalette.up,
    lightPalette.down,
    lightPalette.buy,
    lightPalette.warn,
    darkPalette.up,
    darkPalette.down,
    darkPalette.buy,
    darkPalette.warn,
  ];
  for (const fill of fills) {
    expect(axisTagTextColor(fill), `fill ${fill}`).toBe(WHITE_TEXT);
  }
});

test('gives a very bright custom fill dark text so the tag stays readable', () => {
  expect(axisTagTextColor('#ffffff')).toBe(DARK_TEXT);
  expect(axisTagTextColor('#ffd200')).toBe(DARK_TEXT);
});

test('gives text that is not a hex colour the usual white tag text', () => {
  expect(axisTagTextColor('rgb(255 255 255)')).toBe(WHITE_TEXT);
  expect(axisTagTextColor('')).toBe(WHITE_TEXT);
});
