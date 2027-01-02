// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { DropIndicator } from '../src/shared/ui/reorder/rowDropTarget';
import { useRowDrag } from '../src/shared/ui/reorder/useRowDrag';
import {
  ABOVE_MIDDLE,
  BELOW_MIDDLE,
  bandRows,
  dragOn,
  dragOverRow,
  dropOnRow,
  pointerAt,
  startDrag,
} from './helpers/rowBands';

type DropRow = (fromIndex: number, landing: DropIndicator) => void;
type LandingAt = (fromIndex: number, hovered: DropIndicator) => DropIndicator;

interface DragListProps {
  readonly dropRow: DropRow;
  readonly landingAt?: LandingAt;
  /** The row the list holds in place, which starts no drag. */
  readonly fixedRow?: number;
}

/** A three-row list whose rows take their drag props from the hook. */
function DragList({ dropRow, landingAt, fixedRow }: DragListProps) {
  const rowProps = useRowDrag(dropRow, landingAt);
  return (
    <ul>
      {[0, 1, 2].map((index) => (
        <li key={index} {...rowProps(index, index !== fixedRow)}>
          Row {index}
        </li>
      ))}
    </ul>
  );
}

/** Renders the list and hands back its rows, each with a band to aim a pointer at. */
function renderList(dropRow: DropRow, options: Omit<DragListProps, 'dropRow'> = {}): HTMLLIElement[] {
  const { container } = render(<DragList dropRow={dropRow} {...options} />);
  const rows = Array.from(container.querySelectorAll('li'));
  bandRows(rows);
  return rows;
}

afterEach(cleanup);

/** One pair a dragged row wrote onto the transfer it carries. */
interface TransferWrite {
  readonly type: string;
  readonly value: string;
}

/** The transfer one drag carries: the effects a row sets on it, and every pair the row writes onto it. */
interface DragTransfer {
  effectAllowed: string;
  dropEffect: string;
  readonly writes: readonly TransferWrite[];
  setData(type: string, value: string): void;
}

/** One drag event a case fired: the transfer its row wrote onto, and whether the row prevented the default. */
interface FiredDrag {
  readonly transfer: DragTransfer;
  readonly prevented: boolean;
}

/** A transfer a row writes onto, starting at the effects a browser gives a drag no row has touched yet. */
function readableTransfer(): DragTransfer {
  const writes: TransferWrite[] = [];
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    writes,
    setData: (type, value) => {
      writes.push({ type, value });
    },
  };
}

/** Fires one drag event of `type` on a row at `clientY`, keeping its transfer for the case to read back. */
function fireDragOn(row: HTMLElement, type: string, clientY: number): FiredDrag {
  const transfer = readableTransfer();
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, 'dataTransfer', { value: transfer });
  fireEvent(row, event);
  return { transfer, prevented: event.defaultPrevented };
}

test('dragging over a row shows the edge a drop lands on', () => {
  const rows = renderList(vi.fn());

  dragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  dragOn(rows[1], 'dragover', pointerAt(1, ABOVE_MIDDLE));

  expect(rows[0].getAttribute('data-dragging')).toBe('true');
  expect(rows[1].getAttribute('data-drop-edge')).toBe('before');
  expect(rows[2].getAttribute('data-drop-edge')).toBeNull();
});

test('a dragover and a drop on a row are default-prevented while a row is dragged', () => {
  const rows = renderList(vi.fn());

  startDrag(rows, 0, ABOVE_MIDDLE);
  const over = fireDragOn(rows[1], 'dragover', pointerAt(1, BELOW_MIDDLE));
  const drop = fireDragOn(rows[1], 'drop', pointerAt(1, BELOW_MIDDLE));

  expect(over.prevented).toBe(true);
  expect(drop.prevented).toBe(true);
});

test('a dragover on a row without a drag running is left unprevented and shows no drop line', () => {
  const rows = renderList(vi.fn());

  const over = fireDragOn(rows[1], 'dragover', pointerAt(1, BELOW_MIDDLE));

  expect(over.prevented).toBe(false);
  expect(rows.map((row) => row.getAttribute('data-drop-edge'))).toEqual([null, null, null]);
});

test('a drag carries the move effect and the dragged row as plain text', () => {
  const rows = renderList(vi.fn());

  const start = fireDragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  const over = fireDragOn(rows[1], 'dragover', pointerAt(1, BELOW_MIDDLE));

  expect(start.transfer.effectAllowed).toBe('move');
  expect(start.transfer.writes).toEqual([{ type: 'text/plain', value: '0' }]);
  expect(over.transfer.dropEffect).toBe('move');
});

test('a drop reports the dragged row and the place it lands on', () => {
  const dropRow = vi.fn();
  const rows = renderList(dropRow);

  dragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  dragOn(rows[2], 'dragover', pointerAt(2, BELOW_MIDDLE));
  dragOn(rows[2], 'drop', pointerAt(2, BELOW_MIDDLE));

  expect(dropRow).toHaveBeenCalledWith(0, { index: 2, edge: 'after' });
  expect(rows[0].getAttribute('data-dragging')).toBeNull();
  expect(rows[2].getAttribute('data-drop-edge')).toBeNull();
});

test('landingAt moves the drop line and the landing a drop reports', () => {
  const dropRow = vi.fn();
  /** A list that lands every row one place up and on the other edge: the line and the drop both follow it. */
  const landingAt: LandingAt = (_fromIndex, hovered) => ({
    index: hovered.index - 1,
    edge: hovered.edge === 'before' ? 'after' : 'before',
  });
  const rows = renderList(dropRow, { landingAt });

  startDrag(rows, 0, ABOVE_MIDDLE);
  dragOverRow(rows, 2, ABOVE_MIDDLE);

  expect(rows[1].getAttribute('data-drop-edge')).toBe('after');
  expect(rows[2].getAttribute('data-drop-edge')).toBeNull();

  dropOnRow(rows, 2, ABOVE_MIDDLE);

  expect(dropRow).toHaveBeenCalledWith(0, { index: 1, edge: 'after' });
});

test('drag end clears the drop line and the dragged look', () => {
  const rows = renderList(vi.fn());

  dragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  dragOn(rows[1], 'dragover', pointerAt(1, BELOW_MIDDLE));
  expect(rows[1].getAttribute('data-drop-edge')).toBe('after');

  dragOn(rows[0], 'dragend', pointerAt(0, ABOVE_MIDDLE));

  expect(rows[0].getAttribute('data-dragging')).toBeNull();
  expect(rows[1].getAttribute('data-drop-edge')).toBeNull();
});

test('drag leave clears the drop line', () => {
  const rows = renderList(vi.fn());

  dragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  dragOn(rows[1], 'dragover', pointerAt(1, BELOW_MIDDLE));
  dragOn(rows[1], 'dragleave', pointerAt(1, BELOW_MIDDLE));

  expect(rows[1].getAttribute('data-drop-edge')).toBeNull();
});

test('a row held in place starts no drag', () => {
  const dropRow = vi.fn();
  const rows = renderList(dropRow, { fixedRow: 0 });

  expect(rows[0].getAttribute('draggable')).toBe('false');
  expect(rows[1].getAttribute('draggable')).toBe('true');

  dragOn(rows[0], 'dragstart', pointerAt(0, ABOVE_MIDDLE));
  dragOn(rows[1], 'dragover', pointerAt(1, ABOVE_MIDDLE));
  dragOn(rows[1], 'drop', pointerAt(1, ABOVE_MIDDLE));

  expect(rows[0].getAttribute('data-dragging')).toBeNull();
  expect(rows[1].getAttribute('data-drop-edge')).toBeNull();
  expect(dropRow).not.toHaveBeenCalled();
});
