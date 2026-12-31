import type { Page } from '@playwright/test';

/** The rect a canvas paints, as the `fillRect` call named it. */
interface PaintedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type FillRectObserver = (context: CanvasRenderingContext2D, rect: PaintedRect) => void;

/**
 * Observes every `fillRect` the page's canvases paint, before the real draw: the loader and its
 * loading wash are canvas draws no chart object exposes. `createObserver` runs once in the page,
 * before any app script, on `arg` as plain data, and returns the callback each draw reports to; it
 * must not close over test-side variables because it is serialised.
 */
export async function observeFillRect<Arg>(
  page: Page,
  createObserver: (arg: Arg) => FillRectObserver,
  arg: Arg,
): Promise<void> {
  const install = (create: (arg: unknown) => FillRectObserver, data: unknown) => {
    const observe = create(data);
    const fillRect = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (
      this: CanvasRenderingContext2D,
      x: number,
      y: number,
      width: number,
      height: number,
    ) {
      observe(this, { x, y, width, height });
      fillRect.call(this, x, y, width, height);
    };
  };
  await page.addInitScript(`(${install.toString()})(${createObserver.toString()}, ${JSON.stringify(arg)})`);
}
