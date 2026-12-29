interface BitmapSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Frees the canvas bitmaps of a hidden chart and gives them back when the chart shows again.
 *
 * A hidden chart needs no pixels, and its canvases are most of a chart's memory. While released no
 * canvas in the host holds a bitmap; the library may give a canvas a new size at any time (resize,
 * device pixel ratio change, new pane), so the host stays observed until restore(). The caller
 * repaints after restore() because the canvases come back blank.
 */
export class HiddenCanvasMemory {
  private readonly host: HTMLElement;
  private readonly sizes = new WeakMap<HTMLCanvasElement, BitmapSize>();
  private observer: MutationObserver | null = null;
  private released = false;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  release(): void {
    if (this.released) {
      return;
    }
    this.released = true;
    this.emptySizedCanvases();
    this.observer = new MutationObserver(() => {
      this.emptySizedCanvases();
    });
    this.observer.observe(this.host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['width', 'height'],
    });
  }

  restore(): boolean {
    if (!this.released) {
      return false;
    }
    this.disconnectObserver();
    for (const canvas of this.canvases()) {
      const size = this.sizes.get(canvas);
      if (!size) {
        continue;
      }
      this.sizes.delete(canvas);
      if (canvas.width === 0 && canvas.height === 0) {
        canvas.width = size.width;
        canvas.height = size.height;
      }
    }
    this.released = false;
    return true;
  }

  destroy(): void {
    this.disconnectObserver();
  }

  private emptySizedCanvases(): void {
    for (const canvas of this.canvases()) {
      if (canvas.width <= 0 || canvas.height <= 0) {
        continue;
      }
      this.sizes.set(canvas, { width: canvas.width, height: canvas.height });
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  private canvases(): HTMLCanvasElement[] {
    return Array.from(this.host.querySelectorAll('canvas'));
  }

  private disconnectObserver(): void {
    if (!this.observer) {
      return;
    }
    this.observer.disconnect();
    this.observer = null;
  }
}
