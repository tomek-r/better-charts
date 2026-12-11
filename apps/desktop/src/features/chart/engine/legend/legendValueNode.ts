/** One value span of a legend line, with the text and colour it shows, so a refresh writes only what moved. */
export interface LegendValueNode {
  readonly element: HTMLSpanElement;
  text: string;
  color: string | null;
}

/** One element of the given tag carrying the given class. */
export function createElementWithClass<K extends keyof HTMLElementTagNameMap>(
  tagName: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tagName);
  element.className = className;
  return element;
}

/** A value span showing text in color (null clears the colour), made to be rewritten in place. */
export function createLegendValueNode(className: string, text: string, color: string | null): LegendValueNode {
  const element = createElementWithClass('span', className);
  element.textContent = text;
  element.style.color = color ?? '';
  return { element, text, color };
}

/**
 * Writes a value into the span that holds it, touching the text and the colour only when they moved. The
 * colour is compared with the one last written because the browser rewrites style.color as rgb(...), so
 * reading it back would never equal the colour a value names; a null colour writes the empty colour.
 */
export function writeLegendValue(node: LegendValueNode, text: string, color: string | null): void {
  if (node.text !== text) {
    node.text = text;
    node.element.textContent = text;
  }
  if (node.color !== color) {
    node.color = color;
    node.element.style.color = color ?? '';
  }
}
