/** An axis-aligned rectangle in canvas pixels. */
export interface PixelRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Fills the rect opaquely: a box behind the profile keeps its own opacity, whatever alpha the bars set. */
export function fillOpaqueRect(ctx: CanvasRenderingContext2D, rect: PixelRect, color: string): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
  ctx.restore();
}
