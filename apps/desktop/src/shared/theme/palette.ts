/**
 * The single source of truth for every colour in the app.
 *
 * Canvas code imports `palette` directly. CSS gets the same values as custom
 * properties from the `virtual:palette.css` module (`vite/paletteCss.ts`), which
 * turns each key into `--color-<kebab-case key>` (`warnBorderSoft` becomes
 * `--color-warn-border-soft`). Never define a `--color-*` variable in a
 * stylesheet; add the colour here instead (the guard in
 * `e2e/palette-css.spec.ts` enforces this).
 *
 * Palette rules:
 * - A colour earns a token only if no other token is within dE00 6 / dE76 12
 *   of it, except for deliberate aliases (down == sell, accent-soft == contest
 *   badge).
 * - Keep alpha variants (washes, rings, scrims) as separate entries and keep
 *   surface/border contrast.
 * - index.html's pre-paint background must match `root`.
 * - Values asserted by e2e (`#f7525f`, `#26a69a`, `#ffd200`, `#f2f5fa`,
 *   `#c4c9d0`, `#121923`, `#2962ff`) are canonical for their family and never drift.
 */
export type ThemeMode = 'dark' | 'light';

export const darkPalette = {
  // Neutrals: page, wells, surfaces, raised fills
  root: '#0b0e14',
  well: '#040608',
  surface: '#0d121b',
  panel: '#121923',
  raised: '#1a2637',
  overlay: '#121823e8',

  // Borders
  borderSubtle: '#1d2635',
  border: '#2b384b',
  borderStrong: '#3b4b62',
  borderDialog: '#374348',

  // Text
  text: '#e8edf5',
  textBright: '#f2f5fa',
  textSecondary: '#dce4ef',
  textTertiary: '#c4c9d0',
  textLabel: '#a4b7d0',
  muted: '#718099',
  mutedStrong: '#8b99ad',

  // Accent: confirmations, connected state, TP zone
  accent: '#6de0ac',
  accentSoft: '#91e2bd',
  accentFill: '#17382e',
  accentBorder: '#466b61',
  accentRing: '#6de0ac55',
  accentRingSoft: '#6de0ac1f',

  // Buy / long: blue
  buy: '#4c8dff',
  buySoft: '#9ec0ff',
  buyBorder: '#345d9e',
  buyFill: '#192c4d',
  buyWash: '#111e36',

  // Take profit and info / brand: blue
  tp: '#3aaeff',
  info: '#77a7ff',
  infoWash: '#77a7ff55',
  infoClear: '#77a7ff00',
  // Selection: TradingView's blue, the stroke of a selected indicator's plot handles
  selection: '#2962ff',

  // Sell / danger: red
  sell: '#f7525f',
  sellSoft: '#ff7185',
  sellBorder: '#944b57',
  sellFill: '#45242b',
  sellFillTranslucent: '#45242bdd',
  sellWash: '#f7525f1c',
  sellWashStrong: '#f7525f55',
  sellRing: '#f7525f33',
  dangerText: '#ffadb3',

  // Warn: amber
  warn: '#ff9800',
  warnText: '#ffd28a',
  warnHighlight: '#e8c86c',
  warnBorder: '#94772b',
  warnBorderSoft: '#d9a441',
  warnFill: '#453a24',
  warnWash: '#ff98001c',
  warnWashFaint: '#ff980008',

  // Up / down candles: teal & red
  up: '#26a69a',
  upWash: '#26a69a55',
  down: '#f7525f',

  // Analysis overlays (TradingView-parity values, asserted by e2e)
  profilePoc: '#ffd200',

  // Scrims & shadows
  scrim: 'rgb(0 0 0 / 45%)',
  scrimStrong: '#0009',
  shadow: '#0008',
  shadowStrong: '#000b',
} as const;

export type ThemePalette = { readonly [K in keyof typeof darkPalette]: string };

export const lightPalette: ThemePalette = {
  // Neutrals: page, wells, surfaces, raised fills
  root: '#e4e9f1',
  well: '#c8d2e0',
  surface: '#ffffff',
  panel: '#f7f9fc',
  raised: '#edf1f7',
  overlay: '#ffffffeb',

  // Borders
  borderSubtle: '#e5eaf2',
  border: '#cbd5e1',
  borderStrong: '#94a3b8',
  borderDialog: '#b8c4d4',

  // Text
  text: '#172033',
  textBright: '#0b1120',
  textSecondary: '#293548',
  textTertiary: '#3b485c',
  textLabel: '#475569',
  muted: '#6b7a90',
  mutedStrong: '#526075',

  // Accent: confirmations, connected state, TP zone
  accent: '#0b7a53',
  accentSoft: '#0f9668',
  accentFill: '#dff5ec',
  accentBorder: '#6ec4a4',
  accentRing: '#0b7a5340',
  accentRingSoft: '#0b7a531a',

  // Buy / long: blue
  buy: '#1d63dc',
  buySoft: '#2f78f0',
  buyBorder: '#7aa7f5',
  buyFill: '#dce9fd',
  buyWash: '#eef4fe',

  // Take profit and info / brand: blue
  tp: '#0284c7',
  info: '#2563eb',
  infoWash: '#2563eb33',
  infoClear: '#2563eb00',
  selection: '#2962ff',

  // Sell / danger: red
  sell: '#dc2638',
  sellSoft: '#c81e51',
  sellBorder: '#e598a0',
  sellFill: '#fde8ea',
  sellFillTranslucent: '#fde8eae8',
  sellWash: '#dc263818',
  sellWashStrong: '#dc263838',
  sellRing: '#dc26382e',
  dangerText: '#b91c2b',

  // Warn: amber
  warn: '#c26a00',
  warnText: '#8a4b00',
  warnHighlight: '#b45309',
  warnBorder: '#e5b964',
  warnBorderSoft: '#d99b26',
  warnFill: '#fef3dc',
  warnWash: '#d977061a',
  warnWashFaint: '#d977060a',

  // Up / down candles: teal & red
  up: '#089981',
  upWash: '#08998140',
  down: '#f23645',

  // Analysis overlays
  profilePoc: '#d97706',

  // Scrims & shadows
  scrim: 'rgb(15 23 42 / 28%)',
  scrimStrong: 'rgb(15 23 42 / 42%)',
  shadow: 'rgb(15 23 42 / 14%)',
  shadowStrong: 'rgb(15 23 42 / 20%)',
};

/** Returns the palette definition for the given theme mode. */
export function themePalette(theme: ThemeMode): ThemePalette {
  return theme === 'light' ? lightPalette : darkPalette;
}

const activePalette: { -readonly [K in keyof ThemePalette]: string } = { ...darkPalette };

/** Active runtime palette mutated in place when the resolved theme changes. */
export const palette: ThemePalette = activePalette;

/** Updates the active runtime palette object in place for `theme`. */
export function setActivePalette(theme: ThemeMode): void {
  Object.assign(activePalette, themePalette(theme));
}

/** CSS custom-property name for a palette key: `warnBorderSoft` -> `--color-warn-border-soft`. */
export function paletteVariableName(key: string): string {
  return `--color-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}
