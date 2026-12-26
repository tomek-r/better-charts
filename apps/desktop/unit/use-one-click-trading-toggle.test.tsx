// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { getOneClickTrading, setOneClickTrading } from '../src/features/execution/oneClickTrading';
import { useOneClickTradingToggle } from '../src/features/execution/useOneClickTradingToggle';
import { SettingsCheckboxField } from '../src/features/settings/SettingsTextField';

/** The page's own reduced-motion query; jsdom has none, so every case fakes one and puts this back. */
const pageMatchMedia: unknown = window.matchMedia;

/** Answers the modal's reduced-motion query: `true` ends its exit at once, `false` waits for the animation. */
function fakeReducedMotion(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches, media: query }) as unknown as MediaQueryList,
  });
}

beforeEach(() => {
  setOneClickTrading(false);
  fakeReducedMotion(true);
});

afterEach(() => {
  cleanup();
  setOneClickTrading(false);
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: pageMatchMedia });
});

/** The settings row the app renders around the switch: its checkbox and the hook's confirmation. */
function OneClickSwitch(): ReactNode {
  const { enabled, requestChange, confirmation } = useOneClickTradingToggle();
  return (
    <>
      <SettingsCheckboxField label="One-click trading" checked={enabled} onChange={requestChange} />
      {confirmation}
    </>
  );
}

/** The switch's checkbox, ticked exactly while one-click trading is on. */
function switchBox(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('checkbox', { name: 'One-click trading' });
}

/** Mounts the settings row and ticks its checkbox, the way a trader asks for one-click trading. */
function askToEnable(): void {
  render(<OneClickSwitch />);
  fireEvent.click(switchBox());
}

/** Every member the hook hands the app-wide switch. */
const TOGGLE_KEYS: readonly string[] = ['confirmation', 'enabled', 'requestChange'];

/** How the confirmation's exit runs when the trader cancels it. */
type ExitCase = readonly [name: string, reducedMotion: boolean];

const EXIT_CASES: readonly ExitCase[] = [
  ['at once under reduced motion', true],
  ['when its exit animation ends', false],
];

test('the hook hands out the switch state, the request to change it and no confirmation', () => {
  const hook = renderHook(() => useOneClickTradingToggle());
  const toggle = hook.result.current;

  expect(Object.keys(toggle).sort()).toStrictEqual([...TOGGLE_KEYS]);
  expect(toggle.enabled).toBe(false);
  expect(typeof toggle.requestChange).toBe('function');
  expect(toggle.confirmation).toBeNull();
});

test('an enable request reaches the hook confirmation and leaves one-click trading off', () => {
  const hook = renderHook(() => useOneClickTradingToggle());

  act(() => {
    hook.result.current.requestChange(true);
  });

  expect(hook.result.current.enabled).toBe(false);
  expect(hook.result.current.confirmation).not.toBeNull();
  expect(getOneClickTrading()).toBe(false);
});

test('a freshly mounted switch shows no confirmation and reads one-click trading off', () => {
  render(<OneClickSwitch />);

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(switchBox().checked).toBe(false);
  expect(getOneClickTrading()).toBe(false);
});

test('an enable request shows the confirmation and leaves the switch off until confirmed', () => {
  askToEnable();

  expect(getOneClickTrading()).toBe(false);
  expect(switchBox().checked).toBe(false);
  expect(screen.getByRole('heading').textContent).toBe('Enable one-click trading?');
  expect(screen.getByRole('button', { name: 'Enable' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
});

test('confirming the dialog turns one-click trading on and drops the confirmation', () => {
  askToEnable();

  fireEvent.click(screen.getByRole('button', { name: 'Enable' }));

  expect(getOneClickTrading()).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(switchBox().checked).toBe(true);
});

for (const [name, reducedMotion] of EXIT_CASES) {
  test(`Cancel drops the confirmation ${name} and leaves one-click trading off`, () => {
    fakeReducedMotion(reducedMotion);
    askToEnable();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(getOneClickTrading()).toBe(false);
    if (!reducedMotion) {
      expect(screen.getByRole('presentation').className).toBe('modal-dialog-backdrop is-closing');
      fireEvent.animationEnd(screen.getByRole('presentation'));
    }

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getOneClickTrading()).toBe(false);
    expect(switchBox().checked).toBe(false);
  });
}

test('turning the switch off applies at once with no confirmation', () => {
  setOneClickTrading(true);
  render(<OneClickSwitch />);
  expect(switchBox().checked).toBe(true);

  fireEvent.click(switchBox());

  expect(getOneClickTrading()).toBe(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(switchBox().checked).toBe(false);
});

test('the switch shows one-click trading changed by another consumer', () => {
  render(<OneClickSwitch />);
  expect(switchBox().checked).toBe(false);

  act(() => {
    setOneClickTrading(true);
  });

  expect(switchBox().checked).toBe(true);
});
