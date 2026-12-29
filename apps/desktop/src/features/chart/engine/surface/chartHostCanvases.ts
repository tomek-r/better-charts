import { HiddenCanvasMemory } from './hiddenCanvasMemory';

/** Events a chart host reports back to its owner as the host and its canvases change. */
export interface HostCanvasEvents {
  /** The host changed its size. */
  resized(): void;
  /** The canvases came back blank and need a repaint. */
  restored(): void;
}

/** Owns the chart host's resize watching and hidden canvas memory. */
export class ChartHostCanvases {
  private readonly events: HostCanvasEvents;
  private readonly resizeObserver: ResizeObserver;
  private readonly canvasMemory: HiddenCanvasMemory;

  constructor(host: HTMLElement, events: HostCanvasEvents) {
    this.events = events;
    this.resizeObserver = new ResizeObserver(() => this.events.resized());
    this.resizeObserver.observe(host);
    this.canvasMemory = new HiddenCanvasMemory(host);
  }

  setVisible(visible: boolean): void {
    if (!visible) {
      this.canvasMemory.release();
      return;
    }

    if (this.canvasMemory.restore()) {
      this.events.restored();
    }
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    this.canvasMemory.destroy();
  }
}
