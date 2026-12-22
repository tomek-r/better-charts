import { readStoredJson } from '../../shared/storedValue';

/** The stored entry as a field record; nothing object-shaped stored reads as no fields at all. */
export function storedFields(key: string, storage?: Pick<Storage, 'getItem'>): Record<string, unknown> {
  const stored = readStoredJson(key, storage);
  if (typeof stored !== 'object' || stored === null) {
    return {};
  }
  return stored as Record<string, unknown>;
}

/** A stored switch, or nothing when the field is missing or holds something a switch cannot be. */
export function storedSwitch(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}
