/**
 * Keeps existing bar draw entries when their source row has not changed.
 *
 * Lightweight Charts rebuilds an entry for every loaded bar on each update.
 * A row is replaced with a new object whenever its values change, while a
 * row that moves keeps its object with a new index. Therefore an entry can
 * be reused only when it was made from the very same row object and its
 * stored index still matches that row's index.
 */
export function reuseRawItems<Row extends object, Entry extends object & { sourceRow?: Row }>(
  items: Entry[],
  rows: readonly Row[],
  itemIndexKey: string,
  rowIndexKey: string,
  makeItem: (row: Row) => Entry,
): Entry[] {
  // Shortening only: a longer length would leave holes where no row makes an entry.
  if (items.length > rows.length) {
    items.length = rows.length;
  }

  for (let rowPosition = 0; rowPosition < rows.length; rowPosition += 1) {
    const row = rows[rowPosition];
    const existingEntry: Entry | undefined = items[rowPosition];

    if (
      existingEntry !== undefined &&
      existingEntry.sourceRow === row &&
      readProperty(existingEntry, itemIndexKey) === readProperty(row, rowIndexKey)
    ) {
      continue;
    }

    const newEntry = makeItem(row);
    newEntry.sourceRow = row;
    items[rowPosition] = newEntry;
  }

  return items;
}

function readProperty(record: object, key: string): unknown {
  return (record as Record<string, unknown>)[key];
}
