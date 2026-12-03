import { separatorCellAbove } from '../indicators/indicatorPaneOverlay';
import type { ChartDrawTarget } from '../tools/toolContract';
import { OTHER_PANE_ABOVE_TRADING_OVERLAYS, OTHER_PANE_BELOW_TRADING_OVERLAYS } from './drawTarget';
import type { RenderViewport } from './overlayRenderer';

const SEAM_CLASS = 'chart-pane-seam-canvas';
/** The separator row plus the indicator pane's own top border: the rows no pane canvas paints over. */
const SEAM_HEIGHT_CSS = 2;
/** The tools' passes the seam repeats, in the order the price pane paints them. */
const SEAM_LAYERS = [OTHER_PANE_BELOW_TRADING_OVERLAYS, OTHER_PANE_ABOVE_TRADING_OVERLAYS];

/** The slices of a pane's drawing bitmap the seam mirrors, so both canvases share one pixel grid. */
export interface SeamBitmap {
  readonly horizontalPixelRatio: number;
  readonly verticalPixelRatio: number;
  readonly width: number;
}

/**
 * Paints the tools' pass again into the horizontal edge above a pane below the price pane, where no
 * pane canvas reaches: a vertical line crosses that edge without a gap.
 */
export class OtherPaneSeam {
  private canvas: HTMLCanvasElement | null = null;

  /**
   * Paints the seam above the pane whose content wrapper is `wrapper`. `bitmap` comes from the pane's
   * own canvas so the seam shares its pixel grid, and `viewport` keeps the tools on the same x axis.
   */
  paint(
    wrapper: HTMLElement | null,
    bitmap: SeamBitmap,
    draw: (target: ChartDrawTarget) => void,
    viewport: RenderViewport,
  ): void {
    if (wrapper === null) {
      return;
    }
    const cell = separatorCellAbove(wrapper);
    const paneCell = wrapper.parentElement;
    if (cell === null || paneCell === null) {
      return;
    }
    const canvas = this.ensureCanvas();
    if (canvas.parentElement !== cell) {
      cell.append(canvas);
    }
    canvas.style.left = `${paneCell.offsetLeft}px`;
    canvas.style.width = `${wrapper.clientWidth}px`;
    const bitmapHeight = Math.max(1, Math.round(SEAM_HEIGHT_CSS * bitmap.verticalPixelRatio));
    if (canvas.width !== bitmap.width) {
      canvas.width = bitmap.width;
    }
    if (canvas.height !== bitmapHeight) {
      canvas.height = bitmapHeight;
    }
    const context = canvas.getContext('2d');
    if (context === null) {
      return;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, bitmap.width, bitmapHeight);
    context.setTransform(bitmap.horizontalPixelRatio, 0, 0, bitmap.verticalPixelRatio, 0, 0);
    const seamViewport: RenderViewport = {
      ...viewport,
      chartRect: { ...viewport.chartRect, height: SEAM_HEIGHT_CSS },
    };
    const seamBitmap: ChartDrawTarget['bitmap'] = {
      horizontalPixelRatio: bitmap.horizontalPixelRatio,
      verticalPixelRatio: bitmap.verticalPixelRatio,
      width: bitmap.width,
      height: bitmapHeight,
      withContext: (paint) => {
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        try {
          paint(context);
        } finally {
          context.restore();
        }
      },
    };
    for (const layer of SEAM_LAYERS) {
      context.save();
      try {
        draw({ context, viewport: seamViewport, layer, bitmap: seamBitmap });
      } finally {
        context.restore();
      }
    }
  }

  remove(): void {
    this.canvas?.remove();
    this.canvas = null;
  }

  private ensureCanvas(): HTMLCanvasElement {
    if (this.canvas === null) {
      this.canvas = document.createElement('canvas');
      this.canvas.className = SEAM_CLASS;
    }
    return this.canvas;
  }
}
