// @vitest-environment jsdom
import type { PointerEvent as ReactPointerEvent } from 'react';
import { expect, test } from 'vitest';
import { capturePointerDrag, type CapturedPointerDrag } from '../src/shared/ui/pointerDrag/capturePointerDrag';

/** The pointer that presses the handle in every case; a move it emits is the only one the drag may hear. */
const PRESSED_POINTER = 7;

/** A pointer that never pressed the handle. */
const OTHER_POINTER = 11;

/** The drag callbacks as the rig records them: every move the drag kept, its release and its cancel. */
type DragCallback = 'moves' | 'releases' | 'cancels';

/** What the drag heard since the press. */
interface DragHeard {
  readonly moves: Event[];
  readonly releases: Event[];
  readonly cancels: Event[];
}

/** One drag in flight: the handle that captured the pointer, the press it swallowed and all the drag heard. */
interface DragRig {
  readonly handle: HTMLElement;
  readonly press: Event;
  readonly capturedPointers: number[];
  readonly heard: DragHeard;
  readonly controller: AbortController;
}

/** One pointer event on the handle: the drag callback it must reach, or must never reach. */
interface PointerCase {
  readonly name: string;
  readonly type: string;
  readonly pointerId: number;
  readonly callback: DragCallback;
  readonly reached: boolean;
}

function pointerCase(
  name: string,
  type: string,
  pointerId: number,
  callback: DragCallback,
  reached: boolean,
): PointerCase {
  return { name, type, pointerId, callback, reached };
}

/** The pointer event the browser sends a handle: its type, and the id of the pointer that emitted it. */
function pointerEventOf(type: string, pointerId: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

/** The press the handle hands the drag: the pointer id, the element that captures it and its default prevention. */
function pressEventOf(handle: HTMLElement, press: Event): ReactPointerEvent<HTMLElement> {
  return {
    pointerId: PRESSED_POINTER,
    currentTarget: handle,
    preventDefault: () => press.preventDefault(),
  } as unknown as ReactPointerEvent<HTMLElement>;
}

/** Presses a fresh handle with the pressed pointer, the way the handle does on pointerdown. */
function startDrag(): DragRig {
  const handle = document.createElement('div');
  const capturedPointers: number[] = [];
  handle.setPointerCapture = (pointerId) => {
    capturedPointers.push(pointerId);
  };
  const press = new Event('pointerdown', { cancelable: true });
  const heard: DragHeard = { moves: [], releases: [], cancels: [] };
  const drag: CapturedPointerDrag = {
    onMove: (event) => {
      heard.moves.push(event);
    },
    onRelease: (event) => {
      heard.releases.push(event);
    },
    onCancel: (event) => {
      heard.cancels.push(event);
    },
  };
  const controller = capturePointerDrag(pressEventOf(handle, press), drag);
  return { handle, press, capturedPointers, heard, controller };
}

test('the press is swallowed and the pressed pointer is captured by the handle', () => {
  const { press, capturedPointers } = startDrag();

  expect(press.defaultPrevented).toBe(true);
  expect(capturedPointers).toEqual([PRESSED_POINTER]);
});

const POINTER_CASES: readonly PointerCase[] = [
  pointerCase('a pointermove of the pressed pointer reaches onMove', 'pointermove', PRESSED_POINTER, 'moves', true),
  pointerCase('a pointermove of another pointer never reaches onMove', 'pointermove', OTHER_POINTER, 'moves', false),
  pointerCase('pointerup reaches onRelease', 'pointerup', PRESSED_POINTER, 'releases', true),
  pointerCase('pointercancel reaches onCancel', 'pointercancel', PRESSED_POINTER, 'cancels', true),
];

for (const eventCase of POINTER_CASES) {
  test(eventCase.name, () => {
    const { handle, heard } = startDrag();
    const event = pointerEventOf(eventCase.type, eventCase.pointerId);

    handle.dispatchEvent(event);

    expect(heard[eventCase.callback]).toEqual(eventCase.reached ? [event] : []);
  });
}

test('aborting the controller silences the move, the release and the cancel on the handle', () => {
  const { handle, heard, controller } = startDrag();

  controller.abort();
  handle.dispatchEvent(pointerEventOf('pointermove', PRESSED_POINTER));
  handle.dispatchEvent(pointerEventOf('pointerup', PRESSED_POINTER));
  handle.dispatchEvent(pointerEventOf('pointercancel', PRESSED_POINTER));

  expect(heard).toStrictEqual({ moves: [], releases: [], cancels: [] });
});
