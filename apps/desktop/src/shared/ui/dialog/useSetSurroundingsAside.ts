import { useEffect, type RefObject } from 'react';

import './set-aside.css';

/** Marker on the siblings around the surface holding the window, so CSS hides them and dialogs inside yield keys. */
export const SET_ASIDE_ATTRIBUTE = 'data-set-aside';

/** Marks the siblings of `node` under `parent` that are neither kept nor already marked. */
function markSiblingsAside(
  node: HTMLElement,
  parent: HTMLElement,
  keptSelector: string,
  setAside: HTMLElement[],
): void {
  for (const sibling of Array.from(parent.children)) {
    if (!(sibling instanceof HTMLElement) || sibling === node) {
      continue;
    }
    if (sibling.matches(keptSelector) || sibling.hasAttribute(SET_ASIDE_ATTRIBUTE)) {
      continue;
    }
    sibling.setAttribute(SET_ASIDE_ATTRIBUTE, '');
    setAside.push(sibling);
  }
}

/** Marks every sibling of the element and of each ancestor, walking up to `document.body`. */
function setSurroundingsAside(element: HTMLElement, keptSelector: string): HTMLElement[] {
  const setAside: HTMLElement[] = [];
  let node = element;
  let parent = node.parentElement;
  while (parent !== null && node !== document.body) {
    markSiblingsAside(node, parent, keptSelector, setAside);
    node = parent;
    parent = node.parentElement;
  }
  return setAside;
}

/** Lifts the attribute from the siblings this owner marked, leaving the ones another owner marked alone. */
function restoreSurroundings(setAside: readonly HTMLElement[]): void {
  for (const element of setAside) {
    element.removeAttribute(SET_ASIDE_ATTRIBUTE);
  }
}

/**
 * Hides and disables everything around `elementRef` while `active`: every sibling on the way up to
 * `document.body` that neither matches `keptSelector` nor already carries the attribute, with its descendants
 * (see set-aside.css). Deactivating or unmounting lifts the attribute from exactly the siblings it marked.
 */
export function useSetSurroundingsAside(
  elementRef: RefObject<HTMLElement | null>,
  active: boolean,
  keptSelector: string,
): void {
  useEffect(() => {
    const element = elementRef.current;
    if (!active || element === null) {
      return;
    }
    const setAside = setSurroundingsAside(element, keptSelector);
    return () => restoreSurroundings(setAside);
  }, [active, elementRef, keptSelector]);
}
