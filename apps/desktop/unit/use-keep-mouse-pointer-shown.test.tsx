// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AppSettingsProvider } from '../src/features/settings/AppSettingsProvider';
import type { AppSettingsData } from '../src/features/settings/appSettingsData';
import { useKeepMousePointerShown } from '../src/shared/ui/keyboard/useKeepMousePointerShown';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The settings the app loads on start, reported for macOS. */
const SETTINGS: AppSettingsData = {
  mt5BridgeSettings: {
    token: 'bridge-token',
    address: '127.0.0.1:8765',
    maxFrameBytes: 1_048_576,
    tradingEnabled: false,
    autoStartMt5: false,
    terminalPath: '',
    winePrefix: '',
    wineBinary: '',
    configPath: '',
  },
  configured: true,
  firstLaunch: false,
  platform: 'macos',
  overriddenKeys: [],
  detectedFields: [],
  configurationError: null,
};

/** The label of the page's only text field: a keydown here edits its text. */
const FIELD_LABEL = 'Symbol search';

/** The command the hook sends when macOS is asked to show the pointer again. */
const POINTER_COMMAND = 'show_mouse_pointer';

/** The host of the case: it answers the settings load and records every command sent. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    get_app_settings: () => SETTINGS,
    [POINTER_COMMAND]: () => null,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
  vi.useRealTimers();
});

/** The page the hook watches: a search field that can hold the focus, and nothing else. */
function PointerPage() {
  useKeepMousePointerShown();
  return <input aria-label={FIELD_LABEL} />;
}

/** The key a case sends and the modifiers held while it goes down. */
interface KeyInit {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
}

/** One keydown case: what it is about, where the key goes down, what it sends and what it earns. */
interface KeyCase {
  readonly name: string;
  readonly inField: boolean;
  readonly init: KeyInit;
  readonly expected: number;
}

const KEY_CASES: readonly KeyCase[] = [
  { name: 'a letter typed into the search field', inField: true, init: { key: 'a' }, expected: 0 },
  { name: 'Backspace in the search field', inField: true, init: { key: 'Backspace' }, expected: 0 },
  { name: 'Delete in the search field', inField: true, init: { key: 'Delete' }, expected: 0 },
  { name: 'Escape in the search field', inField: true, init: { key: 'Escape' }, expected: 1 },
  { name: 'Ctrl+A in the search field', inField: true, init: { key: 'a', ctrlKey: true }, expected: 1 },
  { name: 'Cmd+A in the search field', inField: true, init: { key: 'a', metaKey: true }, expected: 1 },
  { name: 'a letter typed on the page', inField: false, init: { key: 'a' }, expected: 1 },
  { name: 'Escape on the page', inField: false, init: { key: 'Escape' }, expected: 1 },
  { name: 'a bare Alt on the page', inField: false, init: { key: 'Alt' }, expected: 0 },
  { name: 'a bare Control on the page', inField: false, init: { key: 'Control' }, expected: 0 },
  { name: 'a bare Meta on the page', inField: false, init: { key: 'Meta' }, expected: 0 },
  { name: 'a bare Shift on the page', inField: false, init: { key: 'Shift' }, expected: 0 },
];

/** How many times the simulated host was asked to show the pointer. */
function pointerRequests(): number {
  return host.calls.filter((call) => call.command === POINTER_COMMAND).length;
}

/**
 * Mounts the hook inside the real settings provider: its first render has no platform, and the load answers
 * later, so every macOS case also fixes that the listener starts when the platform arrives. Timers are held
 * from then on, so the task the hook schedules runs only when the case runs it.
 */
async function mountPointerPage(platform: AppSettingsData['platform']): Promise<void> {
  host.replies.get_app_settings = () => ({ ...SETTINGS, platform });
  render(
    <AppSettingsProvider tauriAvailable>
      <PointerPage />
    </AppSettingsProvider>,
  );
  await act(async () => {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
  });
  vi.useFakeTimers();
}

/** Runs every task the hook scheduled and lets the host record what it sent. */
async function settleTasks(): Promise<void> {
  await act(async () => {
    vi.runAllTimers();
    await Promise.resolve();
  });
}

/** Runs one keydown on the element and its tasks; how often the host was then asked to show the pointer. */
async function pressKey(target: Element, init: KeyInit): Promise<number> {
  act(() => {
    fireEvent.keyDown(target, init);
  });
  await settleTasks();
  return pointerRequests();
}

for (const keyCase of KEY_CASES) {
  const outcome = keyCase.expected === 0 ? 'keeps the pointer hidden' : 'shows the pointer';
  test(`${keyCase.name} ${outcome}`, async () => {
    await mountPointerPage('macos');
    const target: Element = keyCase.inField ? screen.getByLabelText(FIELD_LABEL) : document.body;
    expect(await pressKey(target, keyCase.init)).toBe(keyCase.expected);
  });
}

test('the pointer is asked for in a task of its own, after the keydown has returned', async () => {
  await mountPointerPage('macos');
  act(() => {
    fireEvent.keyDown(document.body, { key: 'Escape' });
  });
  expect(pointerRequests()).toBe(0);
  await settleTasks();
  expect(pointerRequests()).toBe(1);
});

test('the hook hears a keydown that never bubbles, because it listens while capturing', async () => {
  await mountPointerPage('macos');
  act(() => {
    fireEvent(document.body, new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await settleTasks();
  expect(pointerRequests()).toBe(1);
});

test('the hook stops listening once it is unmounted', async () => {
  await mountPointerPage('macos');
  cleanup();
  expect(await pressKey(document.body, { key: 'Escape' })).toBe(0);
});

test('off macOS the hook loads the settings and never asks to show the pointer', async () => {
  await mountPointerPage('windows');
  expect(await pressKey(document.body, { key: 'Escape' })).toBe(0);
  expect(host.calls.map((call) => call.command)).toEqual(['get_app_settings']);
});
