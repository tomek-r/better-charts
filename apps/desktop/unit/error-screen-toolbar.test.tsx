// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanInstallReport, mt5Installation } from '../e2e/helpers/setupGuide';
import { ErrorScreenToolbar } from '../src/features/app-workspace/ErrorScreenToolbar';
import type { AppSettingsData } from '../src/features/settings/appSettingsData';
import type { Mt5InstallReport } from '../src/shared/bridge/types';
import { createDeferred } from './helpers/deferred';
import { reducedMotionMatchMedia, restoreWindowMatchMedia, setWindowMatchMedia } from './helpers/reducedMotionWindow';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

type InstallReply = (payload: unknown) => unknown;

interface HostPlan {
  platform: AppSettingsData['platform'];
  install: InstallReply;
}

const defaultPlan: HostPlan = {
  platform: 'linux',
  install: () => cleanInstallReport('updated'),
};

// The simulated host reads the plan when a command runs, so a test configures it before rendering.
const hostPlan: HostPlan = { ...defaultPlan };

const currentHost = installTauriHostPerTest(() => ({
  get_app_settings: () => settingsFor(hostPlan.platform),
  get_tick_store_brokers: () => [],
  get_tick_store_limit: () => null,
  list_mt5_installations: () => [mt5Installation()],
  install_to_mt5: (payload: unknown) => hostPlan.install(payload),
}));

// jsdom plays no exit animation, so the guide closes as it does under reduced motion.
const originalMatchMedia = window.matchMedia as typeof window.matchMedia | undefined;

beforeEach(() => {
  vi.stubGlobal('isTauri', true);
  setWindowMatchMedia(reducedMotionMatchMedia);
  Object.assign(hostPlan, defaultPlan);
});

afterEach(() => {
  restoreWindowMatchMedia(originalMatchMedia);
  vi.unstubAllGlobals();
});

function settingsFor(platform: AppSettingsData['platform']): AppSettingsData {
  return {
    mt5BridgeSettings: {
      token: 'unit-token',
      address: '127.0.0.1:8765',
      maxFrameBytes: 8388608,
      tradingEnabled: false,
      autoStartMt5: false,
      terminalPath: '',
      winePrefix: '',
      wineBinary: '',
      configPath: '',
    },
    configured: true,
    firstLaunch: false,
    platform,
    overriddenKeys: [],
    detectedFields: [],
    configurationError: null,
  };
}

function renderToolbar() {
  const onReload = vi.fn();
  render(<ErrorScreenToolbar onReload={onReload} />);
  return { onReload };
}

function sentCommands(): string[] {
  return currentHost().calls.map((call) => call.command);
}

async function clickEnabledButton(name: string) {
  await waitFor(() => {
    expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(false);
  });
  fireEvent.click(screen.getByRole('button', { name }));
}

async function openInstallStep(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('button', { name: 'App settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Install in MetaTrader 5' }));
  await clickEnabledButton('Next');
  return screen.findByRole('button', { name: 'Install only' });
}

async function closeSetupGuide() {
  fireEvent.click(screen.getByRole('button', { name: 'Close setup guide' }));
  await waitFor(() => {
    expect(screen.queryByRole('heading', { name: 'Set up the MT5 bridge' })).toBeNull();
  });
}

async function settleAppSettings() {
  await waitFor(() => {
    expect(sentCommands()).toContain('get_app_settings');
  });
  await act(async () => {});
}

test('the settings button opens the app settings', async () => {
  renderToolbar();

  expect(screen.queryByRole('heading', { name: 'App settings' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'App settings' }));

  expect(await screen.findByRole('heading', { name: 'App settings' })).toBeTruthy();
});

test('the window buttons show on Linux', async () => {
  renderToolbar();

  expect(await screen.findByRole('button', { name: 'Close window' })).toBeTruthy();
});

test('no window buttons show on macOS', async () => {
  hostPlan.platform = 'macos';
  renderToolbar();

  await settleAppSettings();

  expect(screen.queryByRole('button', { name: 'Close window' })).toBeNull();
});

test('opening the setup guide does not reload the window', async () => {
  const { onReload } = renderToolbar();

  await openInstallStep();

  expect(onReload).not.toHaveBeenCalled();
});

test('a clean install reloads the window', async () => {
  const { onReload } = renderToolbar();

  fireEvent.click(await openInstallStep());

  await waitFor(() => {
    expect(onReload).toHaveBeenCalledTimes(1);
  });
  expect(sentCommands()).toContain('install_to_mt5');
});

test('a failed install does not reload the window', async () => {
  hostPlan.install = () => Promise.reject('MetaEditor was not found.');
  const { onReload } = renderToolbar();

  fireEvent.click(await openInstallStep());

  expect(await screen.findByText('MetaEditor was not found.', { exact: false })).toBeTruthy();
  expect(onReload).not.toHaveBeenCalled();
});

test('an install that ends after the guide was closed leaves the window alone', async () => {
  const install = createDeferred<Mt5InstallReport>();
  hostPlan.install = () => install.promise;
  const { onReload } = renderToolbar();

  fireEvent.click(await openInstallStep());
  await closeSetupGuide();

  await act(async () => {
    install.resolve(cleanInstallReport('updated'));
  });

  expect(onReload).not.toHaveBeenCalled();
});
