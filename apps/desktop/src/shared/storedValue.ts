/**
 * Reading and writing the JSON values the app keeps in localStorage between sessions. Storage is optional
 * everywhere it is used: a missing, malformed or unreadable entry always reads as nothing, and a failed
 * write leaves the value lasting only until the window closes. The storage argument is injectable for tests.
 */
export function readStoredJson(key: string, storage?: Pick<Storage, 'getItem'>): unknown {
  try {
    const raw = (storage ?? localStorage).getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * The string list stored under key: the strings it holds that the keep predicate accepts, de-duplicated in
 * stored order. Nothing readable there — missing, malformed, not a list, unreadable storage — yields a copy
 * of the fallback; a stored empty list is a deliberate choice and stays empty.
 */
export function readStoredStringList(
  key: string,
  fallback: readonly string[],
  keep: (item: string) => boolean,
  storage?: Pick<Storage, 'getItem'>,
): string[] {
  const value = readStoredJson(key, storage);
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && keep(item)))];
}

/** Writes value as JSON under key, tolerating unavailable storage. */
export function writeStoredJson(key: string, value: unknown, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? localStorage).setItem(key, JSON.stringify(value));
  } catch {
    /* storage is optional: the value then lasts until the window closes */
  }
}

/** A persisted list with item removed when listed, appended when not, in the order it was added. */
export function toggledString(list: readonly string[], item: string): string[] {
  return list.includes(item) ? list.filter((existing) => existing !== item) : [...list, item];
}
