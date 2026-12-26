// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { StoredTicksBrokerList } from '../src/features/settings/StoredTicksBrokerList';
import {
  clearBrokerTicks,
  clearTickStore,
  loadAppSettings,
  loadTickStoreBrokers,
  saveAppSettings,
  type TickStoreBroker,
} from '../src/features/settings/appSettingsCommands';
import type { AppSettingsData } from '../src/features/settings/appSettingsData';
import type { ClearingTarget } from '../src/features/settings/useStoredTicks';
import type { MT5BridgeSettings } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The two brokers the list shows: Broker-Demo holds 1.5 MB of ticks, Broker-Live holds none. */
const BROKERS: readonly TickStoreBroker[] = [
  { server: 'Broker-Demo', bytes: 1_572_864 },
  { server: 'Broker-Live', bytes: 0 },
];

type ClearCase = {
  readonly name: string;
  readonly clearing: ClearingTarget | null;
  /** The text each broker's Clear button carries, by the broker's position in BROKERS. */
  readonly clearTexts: readonly string[];
};

/** One state of the panel, with the clear button text each broker row must show in it. */
const CLEAR_CASES: readonly ClearCase[] = [
  { name: 'no clear in flight', clearing: null, clearTexts: ['Clear', 'Clear'] },
  {
    name: 'the first broker clearing',
    clearing: { kind: 'broker', server: 'Broker-Demo' },
    clearTexts: ['Clearing…', 'Clear'],
  },
  {
    name: 'the second broker clearing',
    clearing: { kind: 'broker', server: 'Broker-Live' },
    clearTexts: ['Clear', 'Clearing…'],
  },
  { name: 'the whole tick store clearing', clearing: { kind: 'all' }, clearTexts: ['Clear', 'Clear'] },
];

/** Renders the list with spies in place of its two broker callbacks. */
function renderBrokerList(clearing: ClearingTarget | null) {
  const onClearBroker = vi.fn<(server: string) => void>();
  const onFocusBroker = vi.fn<(server: string) => void>();
  render(
    <StoredTicksBrokerList
      brokers={BROKERS}
      clearing={clearing}
      onClearBroker={onClearBroker}
      onFocusBroker={onFocusBroker}
    />,
  );
  return { onClearBroker, onFocusBroker };
}

// StoredTicksBrokerList

for (const clearCase of CLEAR_CASES) {
  test(`the broker list with ${clearCase.name} shows one row per broker and its own clear button`, () => {
    renderBrokerList(clearCase.clearing);

    expect(screen.getAllByRole('listitem')).toHaveLength(BROKERS.length);
    const clearButtons = screen.getAllByRole('button');
    expect(clearButtons).toHaveLength(BROKERS.length);
    BROKERS.forEach((broker, position) => {
      const clearButton = clearButtons[position];
      const shown = [
        clearButton.getAttribute('aria-label'),
        clearButton.getAttribute('aria-disabled'),
        clearButton.textContent,
      ];
      const expected = [
        `Clear stored ticks of ${broker.server}`,
        String(clearCase.clearing !== null),
        clearCase.clearTexts[position],
      ];
      expect(shown).toEqual(expected);
    });
  });
}

test('clicking each Clear button asks to clear the broker of its own row', () => {
  const { onClearBroker } = renderBrokerList(null);

  for (const clearButton of screen.getAllByRole('button')) {
    fireEvent.click(clearButton);
  }

  expect(onClearBroker.mock.calls).toEqual([['Broker-Demo'], ['Broker-Live']]);
});

test('focusing each Clear button reports the broker of its own row', () => {
  const { onFocusBroker } = renderBrokerList(null);

  act(() => {
    for (const clearButton of screen.getAllByRole('button')) {
      clearButton.focus();
    }
  });

  expect(onFocusBroker.mock.calls).toEqual([['Broker-Demo'], ['Broker-Live']]);
});

// appSettingsCommands

/** The bridge settings the settings commands carry to and from the host. */
const BRIDGE_SETTINGS: MT5BridgeSettings = {
  token: 'secret-token',
  address: 'ws://127.0.0.1:8765',
  maxFrameBytes: 1_048_576,
  tradingEnabled: true,
  autoStartMt5: false,
  terminalPath: '/home/trader/mt5/terminal64.exe',
  winePrefix: '/home/trader/.wine',
  wineBinary: '/usr/bin/wine',
  configPath: '/home/trader/.config/mt5-bridge.toml',
};

const LOADED_SETTINGS: AppSettingsData = {
  mt5BridgeSettings: BRIDGE_SETTINGS,
  configured: true,
  firstLaunch: false,
  platform: 'linux',
  overriddenKeys: ['address'],
  detectedFields: ['terminalPath'],
  configurationError: null,
};

const SAVED_SETTINGS: AppSettingsData = { ...LOADED_SETTINGS, overriddenKeys: ['address', 'token'] };

/** The answer a command name that is no settings or tick store command earns. */
const UNKNOWN_COMMAND_REPLY = { unexpected: true };

let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({
    get_app_settings: () => LOADED_SETTINGS,
    save_app_settings: () => SAVED_SETTINGS,
    get_tick_store_brokers: () => BROKERS,
    clear_broker_ticks: () => null,
    clear_tick_store: () => null,
    '': () => UNKNOWN_COMMAND_REPLY,
  });
});

afterEach(() => {
  cleanup();
  host.restore();
});

test('loadAppSettings reads the settings with get_app_settings and returns its reply', async () => {
  expect(await loadAppSettings()).toEqual(LOADED_SETTINGS);
  expect(host.calls).toEqual([{ command: 'get_app_settings', payload: {} }]);
});

test('saveAppSettings sends the settings to save_app_settings in its payload', async () => {
  expect(await saveAppSettings(BRIDGE_SETTINGS)).toEqual(SAVED_SETTINGS);
  expect(host.calls).toEqual([{ command: 'save_app_settings', payload: { settings: BRIDGE_SETTINGS } }]);
});

test('loadTickStoreBrokers reads the brokers with get_tick_store_brokers', async () => {
  expect(await loadTickStoreBrokers()).toEqual(BROKERS);
  expect(host.calls).toEqual([{ command: 'get_tick_store_brokers', payload: {} }]);
});

test('clearBrokerTicks clears one broker with clear_broker_ticks and its server in the payload', async () => {
  await clearBrokerTicks('Broker-Demo');
  expect(host.calls).toEqual([{ command: 'clear_broker_ticks', payload: { server: 'Broker-Demo' } }]);
});

test('clearTickStore clears every broker with clear_tick_store and no payload', async () => {
  await clearTickStore();
  expect(host.calls).toEqual([{ command: 'clear_tick_store', payload: {} }]);
});
