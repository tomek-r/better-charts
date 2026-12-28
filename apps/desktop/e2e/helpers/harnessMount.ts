import { type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

/**
 * Mounts `element` in a fresh container beside the app's own root, which is hidden so a spec sees only the harness.
 * A harness that stands in for padded chrome, such as a modal panel, passes that chrome's `padding`.
 */
export function mountHarnessElement(element: ReactElement, padding?: string): void {
  const appRoot = document.getElementById('root');
  if (appRoot) {
    appRoot.style.display = 'none';
  }
  const container = document.createElement('div');
  if (padding !== undefined) {
    container.style.padding = padding;
  }
  document.body.append(container);
  // Renders synchronously so the spec can query the DOM at once; act() is for test runners, not a real browser.
  flushSync(() => {
    createRoot(container).render(element);
  });
}
