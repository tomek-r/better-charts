import type { PayloadEvent } from './bridgeEventTypes';

/**
 * Holds the events that land before the first state is on screen, so they are handled after that state,
 * in the order they arrived.
 */
export interface HeldEvents {
  /** Returns the wrapper to register: it handles the event at once, or holds it until `release`. */
  hold<Payload>(handle: (event: PayloadEvent<Payload>) => void): (event: PayloadEvent<Payload>) => void;
  /** Handles every held event in arrival order; later events are handled at once. */
  release(): void;
}

export function createHeldEvents(): HeldEvents {
  let released = false;
  const held: Array<() => void> = [];

  return {
    hold<Payload>(handle: (event: PayloadEvent<Payload>) => void) {
      return (event: PayloadEvent<Payload>): void => {
        if (released) {
          handle(event);
          return;
        }
        held.push(() => handle(event));
      };
    },
    release() {
      released = true;
      for (const handleHeld of held.splice(0)) {
        handleHeld();
      }
    },
  };
}
