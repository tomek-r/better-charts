/** The row a menu drew at one position, named so a failing case shows the position it missed. */
export function rowAt(rows: readonly HTMLButtonElement[], index: number): HTMLButtonElement {
  const row = rows.at(index);
  if (row === undefined) {
    throw new Error(`the menu drew no row at ${index}`);
  }
  return row;
}
