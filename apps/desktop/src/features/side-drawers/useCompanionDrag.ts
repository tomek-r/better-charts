import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { capturePointerDrag } from '../../shared/ui/pointerDrag/capturePointerDrag';
import type { CompanionDrop } from './companionDrop';
import type { CompanionDock } from './companionDock';

/** How far the pointer travels before a press on the title bar turns into a drag. */
const DRAG_START_DISTANCE_PX = 4;

/** The primary button: only it picks the title bar up, so a right press keeps whatever it opens. */
const PRIMARY_BUTTON = 0;

/** Dragging the companion panel: the drop it would land on and the press that starts it. */
export interface CompanionDrag {
  readonly drop: CompanionDrop | undefined;
  readonly dragging: boolean;
  /** Starts dragging the companion from the press `event`, which the drag then owns. */
  readonly beginDrag: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** Whether a press lands on a button or inside one, which keeps its own click instead of dragging. */
function isButtonTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button') !== null;
}

/** Whether a press starts a drag: the primary button, off any button, with no drag already running. */
function isDragPress(event: ReactPointerEvent<HTMLElement>, dragRunning: boolean): boolean {
  return event.button === PRIMARY_BUTTON && !dragRunning && !isButtonTarget(event.target);
}

/**
 * Drags the companion panel by its title bar: a press travels past the start distance, reports the
 * drop the pointer marks, and the release drops the panel there. Escape or a cancelled pointer
 * leaves the panel where it was, and unmounting mid-drag removes every listener the press added.
 */
export function useCompanionDrag(
  readDrop: (pointerX: number) => CompanionDrop,
  dropCompanion: (dock: CompanionDock) => void,
): CompanionDrag {
  const [drop, setDrop] = useState<CompanionDrop | undefined>(undefined);
  const capture = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => capture.current?.abort(), []);

  const beginDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      // A press while a drag already runs is ignored, so the running drag keeps the panel.
      if (!isDragPress(event, capture.current !== undefined)) {
        return;
      }
      const startX = event.clientX;
      /** Whether the press has travelled far enough to be a drag, after which it stays one. */
      let dragging = false;
      /** Ends the press: the drop line goes and the pointer stops reaching the drag. */
      const endDrag = (): void => {
        capture.current?.abort();
        capture.current = undefined;
        setDrop(undefined);
      };
      /** Escape puts the panel back where it was, and the release that follows docks nothing. */
      const cancelOnEscape = (key: KeyboardEvent): void => {
        if (key.key === 'Escape') {
          key.preventDefault();
          endDrag();
        }
      };
      const pointerDrag = capturePointerDrag(event, {
        onMove: (move) => {
          // A press that has become a drag stays one, however near its start the pointer comes back.
          if (!dragging && Math.abs(move.clientX - startX) < DRAG_START_DISTANCE_PX) {
            return;
          }
          dragging = true;
          setDrop(readDrop(move.clientX));
        },
        onRelease: (release) => {
          const landed = dragging ? readDrop(release.clientX) : undefined;
          endDrag();
          if (landed !== undefined) {
            dropCompanion(landed.dock);
          }
        },
        onCancel: endDrag,
      });
      capture.current = pointerDrag;
      // The press's own signal, so the key listener leaves as soon as the press ends; capture marks
      // the Escape press before the panel-level Escape shortcuts run.
      window.addEventListener('keydown', cancelOnEscape, { capture: true, signal: pointerDrag.signal });
    },
    [readDrop, dropCompanion],
  );

  return { drop, dragging: drop !== undefined, beginDrag };
}
