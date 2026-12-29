// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AppearanceSettingsSection } from '../src/features/settings/AppearanceSettingsSection';
import { LIGHT_MEDIA_QUERY, resetAppThemeForTests, THEME_STORAGE_KEY } from '../src/shared/theme/appTheme';
import { darkPalette, lightPalette, type ThemePalette } from '../src/shared/theme/palette';
import { mediaQueryAnswer } from './helpers/mediaQueryStub';

function stubLightColorScheme(initialLight: boolean): (nextLight: boolean) => void {
  let matches = initialLight;
  const target = new EventTarget();

  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    ...mediaQueryAnswer(query, query === LIGHT_MEDIA_QUERY ? matches : false),
    get matches() {
      return query === LIGHT_MEDIA_QUERY ? matches : false;
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  }));

  return (nextLight: boolean) => {
    matches = nextLight;
    target.dispatchEvent(Object.assign(new Event('change'), { matches: nextLight, media: LIGHT_MEDIA_QUERY }));
  };
}

afterEach(() => {
  cleanup();
  resetAppThemeForTests();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

test('renders Theme radiogroup with Dark selected by default', () => {
  render(<AppearanceSettingsSection />);

  expect(screen.getByRole('heading', { level: 3, name: 'Theme' })).toBeTruthy();
  expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy();

  const radios = screen.getAllByRole<HTMLInputElement>('radio');
  expect(radios.map((radio) => radio.value)).toEqual(['system', 'dark', 'light']);

  const darkRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'Dark' });
  const lightRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'Light' });
  const systemRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'System' });

  expect(darkRadio.checked).toBe(true);
  expect(lightRadio.checked).toBe(false);
  expect(systemRadio.checked).toBe(false);
});

test('selecting Light updates theme preference, storage, and DOM immediately', () => {
  render(<AppearanceSettingsSection />);

  const lightRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'Light' });
  fireEvent.click(lightRadio);

  expect(lightRadio.checked).toBe(true);
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(lightRadio.closest('label')?.getAttribute('data-selected')).toBe('true');

  const darkRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'Dark' });
  fireEvent.click(darkRadio);

  expect(darkRadio.checked).toBe(true);
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  expect(document.documentElement.dataset.theme).toBeUndefined();
});

test('selecting System displays resolved mode and updates on OS appearance changes', () => {
  const setOsLight = stubLightColorScheme(false);
  render(<AppearanceSettingsSection />);

  expect(screen.queryByText(/Currently /)).toBeNull();

  const systemRadio = screen.getByRole<HTMLInputElement>('radio', { name: 'System' });
  fireEvent.click(systemRadio);

  expect(systemRadio.checked).toBe(true);
  expect(screen.getByText('Currently dark.')).toBeTruthy();
  expect(document.documentElement.dataset.theme).toBeUndefined();

  act(() => {
    setOsLight(true);
  });

  expect(screen.getByText('Currently light.')).toBeTruthy();
  expect(document.documentElement.dataset.theme).toBe('light');
});

const HINT_TEXT = [
  'Choose how Better Charts looks.',
  'System follows your operating system appearance.',
  'Chart-specific colour overrides are preserved.',
].join(' ');

interface ThemeCopy {
  readonly label: string;
  readonly description: string;
}

const THEME_COPY: readonly ThemeCopy[] = [
  { label: 'System', description: 'Matches your operating system setting.' },
  { label: 'Dark', description: 'Dark slate workspace for low-light trading.' },
  { label: 'Light', description: 'Bright neutral workspace for daylight trading.' },
];

/** jsdom serialises an inline colour as `rgb(r, g, b)`; a value it kept as hex is converted here. */
function hexToRgb(hex: string): string {
  if (!hex.startsWith('#')) {
    return hex;
  }
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgb(${red}, ${green}, ${blue})`;
}

/** The colour jsdom kept for one inline declaration. */
function inlineColorOf(element: HTMLElement, property: string): string {
  return hexToRgb(element.style.getPropertyValue(property));
}

/** The colour of an inline shorthand, or of the longhand jsdom expanded that shorthand into. */
function inlineShorthandColor(element: HTMLElement, shorthand: string, longhand: string): string {
  const value = element.style.getPropertyValue(shorthand);
  return value === '' ? inlineColorOf(element, longhand) : hexToRgb(value);
}

/** The one element under `root` matching `selector`, failing loudly when the markup loses it. */
function part<T extends HTMLElement>(root: Element, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`the appearance section rendered no ${selector}`);
  }
  return element;
}

/** The colour painted behind the single element `selector` inside `root`. */
function backgroundOf(root: Element, selector: string): string {
  return inlineShorthandColor(part(root, selector), 'background', 'background-color');
}

/** The text of the element an `aria-*` id points at, or null when the id is missing or dangling. */
function referencedText(id: string | null): string | null {
  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
}

/** The `data-selected` value of every theme option, keyed by the option label. */
function selectionStates(): Record<string, string | null> {
  const states: Record<string, string | null> = {};
  for (const option of document.querySelectorAll('.appearance-theme-option')) {
    const label = option.querySelector('.appearance-theme-label')?.textContent ?? '';
    states[label] = option.getAttribute('data-selected');
  }
  return states;
}

/** The swatch of one theme option, found through the label that wraps its radio. */
function swatchOf(label: string): HTMLElement {
  const option = screen.getByRole('radio', { name: label }).closest('label');
  const swatch = option?.querySelector<HTMLElement>('.appearance-theme-swatch') ?? null;
  if (swatch === null) {
    throw new Error(`the ${label} option rendered no swatch`);
  }
  return swatch;
}

/** Asserts that a swatch pane paints every part of its miniature workspace from `theme`. */
function expectPanePaintedWith(pane: HTMLElement, theme: ThemePalette): void {
  expect(inlineShorthandColor(pane, 'background', 'background-color')).toBe(hexToRgb(theme.surface));
  expect(inlineShorthandColor(pane, 'border-color', 'border-top-color')).toBe(hexToRgb(theme.border));
  expect(backgroundOf(pane, '.appearance-theme-swatch-header')).toBe(hexToRgb(theme.root));
  expect(backgroundOf(pane, '.appearance-theme-swatch-dot')).toBe(hexToRgb(theme.accent));
  expect(backgroundOf(pane, '.appearance-theme-swatch-accent')).toBe(hexToRgb(theme.accent));
  expect(backgroundOf(pane, '.appearance-theme-swatch-title')).toBe(hexToRgb(theme.borderStrong));
  expect(backgroundOf(pane, '.appearance-theme-swatch-bar.is-down')).toBe(hexToRgb(theme.down));

  for (const selector of ['.appearance-theme-swatch-bar.is-up', '.appearance-theme-swatch-bar.is-up-tall']) {
    expect(backgroundOf(pane, selector)).toBe(hexToRgb(theme.up));
  }

  const header = part(pane, '.appearance-theme-swatch-header');
  expect(inlineColorOf(header, 'border-bottom-color')).toBe(hexToRgb(theme.borderSubtle));
}

test('describes every theme option and marks only the selected one', () => {
  render(<AppearanceSettingsSection />);

  expect(document.querySelector('.settings-hint')?.textContent).toBe(HINT_TEXT);

  for (const copy of THEME_COPY) {
    const radio = screen.getByRole<HTMLInputElement>('radio', { name: copy.label });
    expect(referencedText(radio.getAttribute('aria-labelledby'))).toBe(copy.label);
    expect(referencedText(radio.getAttribute('aria-describedby'))).toBe(copy.description);
  }

  expect(selectionStates()).toEqual({ System: 'false', Dark: 'true', Light: 'false' });

  fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
  expect(selectionStates()).toEqual({ System: 'false', Dark: 'false', Light: 'true' });

  fireEvent.click(screen.getByRole('radio', { name: 'System' }));
  expect(selectionStates()).toEqual({ System: 'true', Dark: 'false', Light: 'false' });
});

test('paints each swatch from its own palette and splits the System swatch into dark then light panes', () => {
  render(<AppearanceSettingsSection />);

  const systemSwatch = swatchOf('System');
  expect(systemSwatch.getAttribute('aria-hidden')).toBe('true');
  expect(systemSwatch.classList.contains('is-split')).toBe(true);

  const systemPanes = [...systemSwatch.querySelectorAll<HTMLElement>('.appearance-theme-swatch-pane')];
  expect(systemPanes).toHaveLength(2);
  systemPanes.forEach((pane, index) => expectPanePaintedWith(pane, index === 0 ? darkPalette : lightPalette));

  const singlePaneThemes: readonly (readonly [string, ThemePalette])[] = [
    ['Dark', darkPalette],
    ['Light', lightPalette],
  ];

  for (const [label, theme] of singlePaneThemes) {
    const swatch = swatchOf(label);
    expect(swatch.getAttribute('aria-hidden')).toBe('true');
    expect(swatch.classList.contains('is-split')).toBe(false);

    const panes = [...swatch.querySelectorAll<HTMLElement>('.appearance-theme-swatch-pane')];
    expect(panes).toHaveLength(1);
    panes.forEach((pane) => expectPanePaintedWith(pane, theme));
  }
});

test('shows the resolved system theme inside the System option only', () => {
  stubLightColorScheme(false);
  render(<AppearanceSettingsSection />);

  expect(document.querySelectorAll('.appearance-theme-resolved')).toHaveLength(0);

  fireEvent.click(screen.getByRole('radio', { name: 'System' }));

  const resolved = screen.getByText('Currently dark.');
  expect(resolved.className).toBe('appearance-theme-resolved');
  expect(resolved.closest('label')).toBe(screen.getByRole('radio', { name: 'System' }).closest('label'));

  for (const label of ['Dark', 'Light']) {
    fireEvent.click(screen.getByRole('radio', { name: label }));
    expect(document.querySelectorAll('.appearance-theme-resolved')).toHaveLength(0);
  }
});
