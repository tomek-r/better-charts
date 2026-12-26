import type { RefObject } from 'react';

/** Components hand their focus moves here so the empty-ref case lives in one tested place. */
export function focusElement(elementRef: RefObject<HTMLElement | null>): void {
  elementRef.current?.focus();
}
