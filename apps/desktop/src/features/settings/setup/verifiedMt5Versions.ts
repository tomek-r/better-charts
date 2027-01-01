/**
 * The MT5 file versions this app requires — read from the shared config `config/mq5-versions.json`, the one
 * file the Rust handshake and this gate both take, so a drifting copy here would wait for (or accept) files
 * the handshake refuses — and the note of the versions that last passed the bridge's check.
 *
 * A launch that carries the note shows its chart at once; while the note is missing or names other versions,
 * the launch waits for the bridge's answer behind the loading screen instead of showing a chart the handshake
 * may refuse a moment later.
 */
import config from '../../../../../../config/mq5-versions.json' with { type: 'json' };
import { readStoredJson, writeStoredJson } from '../../../shared/storedValue';

/** The localStorage key the versions that last passed the bridge's check are kept under. */
export const VERIFIED_MT5_VERSIONS_KEY = 'better-charts.verified-mt5-versions';

/** The MT5 files this app's handshake accepts, as the expert adviser and the history reader it ships with. */
export const REQUIRED_MT5_VERSIONS = `${config.expertAdviserVersion}/${config.historyReaderVersion}`;

/** Whether the device last passed the bridge's check with the versions this app requires. */
export function requiredMt5VersionsVerified(): boolean {
  return readStoredJson(VERIFIED_MT5_VERSIONS_KEY) === REQUIRED_MT5_VERSIONS;
}

/** Remembers that the bridge accepted the MT5 files this device runs, so the next launch waits for nothing. */
export function rememberMt5VersionsVerified(): void {
  writeStoredJson(VERIFIED_MT5_VERSIONS_KEY, REQUIRED_MT5_VERSIONS);
}

/** Forgets the accepted versions, so the next launch waits for the bridge's check again. */
export function forgetMt5VersionsVerified(): void {
  writeStoredJson(VERIFIED_MT5_VERSIONS_KEY, null);
}
