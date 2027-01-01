import type { AppSettingsData } from '../../src/features/settings/appSettingsData';
import type { MT5BridgeSettings } from '../../src/shared/bridge/types';

/** The bridge settings the settings commands carry to and from the host. */
export const BRIDGE_SETTINGS: MT5BridgeSettings = {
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

/** A complete settings file, with the given fields overridden. */
export function createAppSettingsData(overrides: Partial<AppSettingsData> = {}): AppSettingsData {
  return {
    mt5BridgeSettings: BRIDGE_SETTINGS,
    configured: true,
    firstLaunch: false,
    platform: 'linux',
    overriddenKeys: ['address'],
    detectedFields: ['terminalPath'],
    configurationError: null,
    ...overrides,
  };
}
