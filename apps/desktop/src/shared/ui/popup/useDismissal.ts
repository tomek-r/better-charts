import { useEffect, type RefObject } from 'react';

/**
 * Calls `onDismiss` when Escape is pressed while `onDismiss` is given, marking the press as handled so
 * later Escape shortcuts leave the dismissed popup alone; passing null adds no listener at all.
 */
export function useEscapeDismissal(onDismiss: (() => void) | null): void {
  useEffect(() => {
    if (onDismiss === null) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onDismiss]);
}

/** Calls `onDismiss` for a pointer press outside `ref`'s element. */
export function useOutsidePointerDismissal(ref: RefObject<HTMLElement | null>, onDismiss: () => void): void {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && ref.current && !ref.current.contains(event.target)) {
        onDismiss();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [ref, onDismiss]);
}
