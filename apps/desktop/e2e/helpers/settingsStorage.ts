/**
 * A memory storage for one settings store's test: `seed` is written under `key` before the first read, so
 * the store reads it back as if an earlier run had saved it.
 */
export function settingsStorage(key: string, seed?: unknown): Pick<Storage, 'getItem' | 'setItem'> {
  const entries: Array<[string, string]> = seed === undefined ? [] : [[key, JSON.stringify(seed)]];
  return {
    getItem: (storedKey) => entries.find(([entryKey]) => entryKey === storedKey)?.[1] ?? null,
    setItem: (storedKey, value) => {
      const index = entries.findIndex(([entryKey]) => entryKey === storedKey);
      if (index >= 0) {
        entries[index] = [storedKey, value];
      } else {
        entries.push([storedKey, value]);
      }
    },
  };
}
