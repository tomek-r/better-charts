import type { PointerEvent as ReactPointerEvent } from 'react';

/** What the drag does with the pointer it captured: every move on it, and the release or the cancel that ends it. */
export interface CapturedPointerDrag {
  readonly onMove: (event: PointerEvent) => void;
  readonly onRelease: (event: PointerEvent) => void;
  readonly onCancel: (event: PointerEvent) => void;
}

/**
 * Makes the pressed handle own the drag: it captures the pointer, so the moves and the release keep arriving at
 * the handle even when the pointer leaves it, and it swallows the press, so a drag selects nothing. Every listener
 * is bound to the returned controller's signal, so aborting it leaves no listener on the handle behind. The handle
 * reports only the pointer that pressed it: a move of any other pointer never reaches the drag.
 */
export function capturePointerDrag(event: ReactPointerEvent<HTMLElement>, drag: CapturedPointerDrag): AbortController {
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  const controller = new AbortController();
  const pressedPointerId = event.pointerId;
  /** Hands the drag only the moves of the pointer that pressed the handle, never those of another one. */
  function reportPressedPointerMove(move: PointerEvent): void {
    if (move.pointerId === pressedPointerId) {
      drag.onMove(move);
    }
  }
  event.currentTarget.addEventListener('pointermove', reportPressedPointerMove, { signal: controller.signal });
  event.currentTarget.addEventListener('pointerup', drag.onRelease, { signal: controller.signal });
  event.currentTarget.addEventListener('pointercancel', drag.onCancel, { signal: controller.signal });
  return controller;
}
