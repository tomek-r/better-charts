import { afterEach, expect, test } from 'vitest';
import {
  effectiveLegendBackground,
  readableLegendValueColor,
} from '../src/features/chart/engine/legend/legendColorContrast';
import { darkPalette, lightPalette, palette, setActivePalette } from '../src/shared/theme/palette';

afterEach(() => {
  setActivePalette('dark');
});

test('keeps default high-contrast candle colors unchanged in dark and light themes', () => {
  setActivePalette('dark');
  const darkBg = effectiveLegendBackground(darkPalette.overlay, { visible: false, color: darkPalette.overlay });
  expect(readableLegendValueColor('#26a69a', darkBg)).toBe('#26a69a');
  expect(readableLegendValueColor('#f7525f', darkBg)).toBe('#f7525f');

  setActivePalette('light');
  const lightBg = effectiveLegendBackground(lightPalette.overlay, { visible: false, color: lightPalette.overlay });
  expect(readableLegendValueColor('#089981', lightBg)).toBe('#089981');
  expect(readableLegendValueColor('#f23645', lightBg)).toBe('#f23645');
});

test('falls back to readable border color when white candle body disappears on a light canvas', () => {
  setActivePalette('light');
  const lightBg = effectiveLegendBackground(lightPalette.overlay, { visible: false, color: lightPalette.overlay });

  expect(readableLegendValueColor('#ffffff', lightBg, '#000000')).toBe('#000000');
  expect(readableLegendValueColor('#ffffff', lightBg, '#089981')).toBe('#089981');
});

test('falls back to label color when both body and border are unreadable on the active theme canvas', () => {
  setActivePalette('light');
  const lightBg = effectiveLegendBackground(lightPalette.overlay, { visible: false, color: lightPalette.overlay });

  expect(readableLegendValueColor('#ffffff', lightBg, null)).toBeNull();
  expect(readableLegendValueColor('#ffffff', lightBg, '#ffffff')).toBeNull();
});

test('falls back to light-theme dark text when a custom white canvas is used in dark theme', () => {
  setActivePalette('dark');

  expect(readableLegendValueColor('#ffffff', '#ffffff', null)).toBe(lightPalette.text);
  expect(readableLegendValueColor('#ffffff', '#ffffff', '#f2f5fa')).toBe(lightPalette.text);
});

test('falls back to readable border or label color for dark body on dark canvas and transparent body', () => {
  setActivePalette('dark');
  const darkBg = effectiveLegendBackground(darkPalette.overlay, { visible: false, color: darkPalette.overlay });

  expect(readableLegendValueColor('#0b0e14', darkBg, '#f7525f')).toBe('#f7525f');
  expect(readableLegendValueColor('#0b0e14', darkBg, null)).toBeNull();
  expect(readableLegendValueColor('#26a69a00', darkBg, '#26a69a')).toBe('#26a69a');
  expect(readableLegendValueColor('#26a69a00', darkBg, null)).toBeNull();
});

test('keeps white body color when a visible dark status-line background pill provides contrast', () => {
  setActivePalette('light');
  const pillBg = effectiveLegendBackground(lightPalette.overlay, { visible: true, color: darkPalette.overlay });

  expect(readableLegendValueColor('#ffffff', pillBg, '#000000')).toBe('#ffffff');
});

test('returns null when valueColor is null', () => {
  expect(readableLegendValueColor(null, '#ffffff', '#000000')).toBeNull();
});

test('composites a translucent canvas and a translucent status-line pill onto the theme surface', () => {
  setActivePalette('dark');

  expect(effectiveLegendBackground('#ff000080', { visible: false, color: '#000000' })).toBe('#86090d');
  expect(effectiveLegendBackground('#ffffff', { visible: true, color: '#0000ff80' })).toBe('#7f7fff');
});

test('falls back to the opaque surface and the canvas when a legend background colour is unreadable', () => {
  setActivePalette('dark');

  expect(effectiveLegendBackground('not-a-colour', { visible: false, color: '#ffffff' })).toBe(palette.surface);
  expect(effectiveLegendBackground('#ff000080', { visible: true, color: 'not-a-colour' })).toBe('#86090d');

  setActivePalette('light');

  expect(effectiveLegendBackground('not-a-colour', { visible: false, color: '#ffffff' })).toBe(lightPalette.surface);
});

test('passes through a value colour it cannot parse and skips an unreadable fallback colour', () => {
  setActivePalette('dark');

  expect(readableLegendValueColor('not-a-colour', '#000000')).toBe('not-a-colour');
  expect(readableLegendValueColor('#26a69a', 'not-a-colour')).toBe('#26a69a');
  expect(readableLegendValueColor('#ffffff', '#ffffff', 'not-a-colour')).toBe(lightPalette.text);

  setActivePalette('light');
  const lightBg = effectiveLegendBackground(lightPalette.overlay, { visible: false, color: lightPalette.overlay });

  expect(readableLegendValueColor('#ffffff', lightBg, 'not-a-colour')).toBeNull();
});

test('holds the 2.0 contrast threshold and the channel weights against a black canvas', () => {
  setActivePalette('dark');

  expect(readableLegendValueColor('#3f3f3f', '#000000')).toBeNull();
  expect(readableLegendValueColor('#454545', '#000000')).toBe('#454545');
  expect(readableLegendValueColor('#007000', '#000000')).toBe('#007000');
  expect(readableLegendValueColor('#000090', '#000000')).toBeNull();
  expect(readableLegendValueColor('#900000', '#000000')).toBe('#900000');
  expect(readableLegendValueColor('#600000', '#000000')).toBeNull();
  expect(readableLegendValueColor('#080808', '#000000')).toBeNull();
});

test('falls back to the dark theme text when a black canvas leaves the light label colour unreadable', () => {
  setActivePalette('light');

  expect(readableLegendValueColor('#0b0e14', '#000000')).toBe(darkPalette.text);
});

test('picks the theme text with more contrast on a mid-grey canvas the label colour cannot serve', () => {
  setActivePalette('light');

  expect(readableLegendValueColor('#767676', '#767676')).toBe(darkPalette.text);
  expect(readableLegendValueColor('#767676', '#7d7d7d')).toBe(lightPalette.text);
});
