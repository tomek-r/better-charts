/**
 * A layout observer for jsdom, which ships none. The chart's pointer router only watches its host, and the cases
 * that stub the observer resize nothing, so it answers every call and reports no change.
 */
export class InertResizeObserver {
  observe = (): void => undefined;
  unobserve = (): void => undefined;
  disconnect = (): void => undefined;
}
