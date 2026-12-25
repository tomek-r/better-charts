import { drawCrosshairLines } from '../../chart/engine/legend/crosshairLines';
import type { ChartDrawTarget, ChartTool, ChartToolHost } from '../../chart/engine/tools/toolContract';

/** What the e2e suite reads through `window.__chartTest.tool('crosshair')` (dev builds only). */
export interface CrosshairTestApi {
  /** Whether the lines are drawn right now: the tool is active and the pointer is over the pane. */
  linesVisible(): boolean;
}

/**
 * Draws full-width and full-height lines through the pointer while active and the pointer is
 * over the pane, in the colour, dash and thickness the chart's settings give the crosshair.
 * They continue over both axes, so the engine's time and price labels are visibly attached to
 * them. The labels themselves belong to the engine and follow every tool.
 */
export class CrosshairTool implements ChartTool {
  /** Pointer position in pane CSS px; null while it is outside the pane or the tool is not active. */
  private point: { x: number; y: number } | null = null;

  constructor(private readonly host: Pick<ChartToolHost, 'requestRepaint' | 'crosshairStyle'>) {}

  activate(): void {
    this.host.requestRepaint();
  }

  deactivate(): void {
    this.host.requestRepaint();
  }

  pointerHover(x: number, y: number): void {
    this.point = { x, y };
  }

  pointerLeave(): void {
    this.point = null;
  }

  draw(target: ChartDrawTarget): void {
    const point = this.point;
    if (point === null) {
      return;
    }
    drawCrosshairLines(target, point, this.host.crosshairStyle());
  }

  testApi(): CrosshairTestApi {
    return { linesVisible: () => this.point !== null };
  }
}
