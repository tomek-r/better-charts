import { fireEvent } from '@testing-library/react';

/** The band each row reports to a drag: jsdom lays nothing out, so the test states it. */
const ROW_HEIGHT = 40;

/** A pointer this far down a 40px band is above its middle, which lands before the row. */
export const ABOVE_MIDDLE = 10;

/** A pointer this far down a 40px band is below its middle, which lands after the row. */
export const BELOW_MIDDLE = 30;

/** Gives every row a 40px band stacked under the rows above it, so a pointer height names a row and a side. */
export function bandRows(rows: readonly HTMLElement[]): void {
  rows.forEach((row, index) => {
    const top = index * ROW_HEIGHT;
    row.getBoundingClientRect = () => ({
      x: 0,
      y: top,
      top,
      left: 0,
      right: 0,
      bottom: top + ROW_HEIGHT,
      width: 0,
      height: ROW_HEIGHT,
      toJSON: () => ({}),
    });
  });
}

/** A pointer `offset` px down the band of the row at `rowIndex`, measured from the top of the list. */
export function pointerAt(rowIndex: number, offset: number): number {
  return rowIndex * ROW_HEIGHT + offset;
}

/** The DataTransfer a drag carries: the rows only set its move effect and the dragged row's text. */
function dragTransfer(): DataTransfer {
  return { effectAllowed: 'none', dropEffect: 'none', setData: () => undefined } as unknown as DataTransfer;
}

/** Fires one drag event on a row: the mouse event carries the pointer height, a transfer rides along. */
export function dragOn(row: HTMLElement, type: string, clientY: number): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: dragTransfer() });
  fireEvent(row, event);
}

/** Starts dragging the row at `rowIndex`, the pointer `offset` px down its band. */
export function startDrag(rows: readonly HTMLElement[], rowIndex: number, offset: number): void {
  dragOn(rows[rowIndex], 'dragstart', pointerAt(rowIndex, offset));
}

/** Hovers the pointer over the row at `rowIndex`, `offset` px down its band, as a drag passes it. */
export function dragOverRow(rows: readonly HTMLElement[], rowIndex: number, offset: number): void {
  dragOn(rows[rowIndex], 'dragover', pointerAt(rowIndex, offset));
}

/** Drops the drag on the row at `rowIndex`, its pointer `offset` px down the row's band. */
export function dropOnRow(rows: readonly HTMLElement[], rowIndex: number, offset: number): void {
  dragOn(rows[rowIndex], 'drop', pointerAt(rowIndex, offset));
}
