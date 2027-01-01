import type { AppSettingsData } from '../settings/appSettingsData';

/** macOS draws its own window buttons; Windows and Linux windows have none but the app's. */
export function showsWindowControls(
  tauriAvailable: boolean,
  platform: AppSettingsData['platform'] | undefined,
): boolean {
  return tauriAvailable && platform !== undefined && platform !== 'macos';
}
