// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { AppearanceSettingsSection } from '../src/features/settings/AppearanceSettingsSection';
import { LIGHT_MEDIA_QUERY, resetAppThemeForTests, THEME_STORAGE_KEY } from '../src/shared/theme/appTheme';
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
