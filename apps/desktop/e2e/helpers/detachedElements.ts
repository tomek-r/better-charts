import type { CDPSession, Page } from '@playwright/test';

/** The object group the detached-element probe keeps its prototype in, released after each count. */
const DETACHED_ELEMENTS_OBJECT_GROUP = 'detached-elements';

/** The object group the window listener probe keeps the window in, released after each count. */
const WINDOW_OBJECT_GROUP = 'window-listeners';

/** The in-page filter that counts the elements off the page and matching the selector. */
const DETACHED_MATCHING_SELECTOR =
  'function (selector) { return this.filter((element) => !element.isConnected && element.matches(selector)).length; }';

/** A CDP session on the page, with the heap profiler ready for the garbage collections the probes ask for. */
export async function openDomProbe(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  return cdp;
}

/** The count a CDP call answered by value, whose protocol type carries that value opaquely. */
function numberOf(remote: { readonly value?: unknown }): number {
  if (typeof remote.value !== 'number') {
    throw new Error(`CDP answered with ${JSON.stringify(remote.value)} instead of a count`);
  }
  return remote.value;
}

/**
 * How many elements of the prototype `prototypeExpression` match `selector` without being on the
 * page, garbage collected first so only elements something still holds count.
 */
export async function detachedElementCount(
  cdp: CDPSession,
  prototypeExpression: string,
  selector: string,
): Promise<number> {
  await cdp.send('HeapProfiler.collectGarbage');
  const prototype = await cdp.send('Runtime.evaluate', {
    expression: prototypeExpression,
    objectGroup: DETACHED_ELEMENTS_OBJECT_GROUP,
  });
  const { objectId } = prototype.result;
  if (objectId === undefined) {
    throw new Error(`The page has no ${prototypeExpression} to count detached ${selector} elements on`);
  }
  const { objects } = await cdp.send('Runtime.queryObjects', {
    prototypeObjectId: objectId,
    objectGroup: DETACHED_ELEMENTS_OBJECT_GROUP,
  });
  try {
    const counted = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: DETACHED_MATCHING_SELECTOR,
      arguments: [{ value: selector }],
      returnByValue: true,
    });
    if (counted.exceptionDetails !== undefined) {
      throw new Error(`Counting the detached ${selector} elements threw: ${counted.exceptionDetails.text}`);
    }
    return numberOf(counted.result);
  } finally {
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup: DETACHED_ELEMENTS_OBJECT_GROUP });
  }
}

/** The live listeners of `eventType` the window itself holds, as the debugger sees them. */
export async function windowListenerCount(cdp: CDPSession, eventType: string): Promise<number> {
  const evaluated = await cdp.send('Runtime.evaluate', {
    expression: 'window',
    objectGroup: WINDOW_OBJECT_GROUP,
  });
  const { objectId } = evaluated.result;
  if (objectId === undefined) {
    throw new Error('The page has no window to count listeners on');
  }
  try {
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId });
    return listeners.filter((listener) => listener.type === eventType).length;
  } finally {
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup: WINDOW_OBJECT_GROUP });
  }
}

/** The live listener count of every event in `eventTypes` the window itself holds. */
export async function windowListenerCounts(
  cdp: CDPSession,
  eventTypes: readonly string[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const eventType of eventTypes) {
    counts[eventType] = await windowListenerCount(cdp, eventType);
  }
  return counts;
}
