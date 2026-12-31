import { invoke } from '@tauri-apps/api/core';
import type { MT5BridgeSettings } from '../../shared/bridge/types';
import type { AppSettingsData } from './appSettingsData';

export interface TickStoreBroker {
  readonly server: string;
  readonly bytes: number;
}

export function loadAppSettings(): Promise<AppSettingsData> {
  return invoke<AppSettingsData>('get_app_settings');
}

export function saveAppSettings(settings: MT5BridgeSettings): Promise<AppSettingsData> {
  return invoke<AppSettingsData>('save_app_settings', { settings });
}

export function loadTickStoreBrokers(): Promise<TickStoreBroker[]> {
  return invoke<TickStoreBroker[]>('get_tick_store_brokers');
}

export async function clearBrokerTicks(server: string): Promise<void> {
  await invoke<null>('clear_broker_ticks', { server });
}

export async function clearTickStore(): Promise<void> {
  await invoke<null>('clear_tick_store');
}

export function loadTickStoreLimit(): Promise<number | null> {
  return invoke<number | null>('get_tick_store_limit');
}

export async function saveTickStoreLimit(maxBytes: number | null): Promise<void> {
  await invoke<null>('set_tick_store_limit', { maxBytes });
}
