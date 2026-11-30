import type { IChartApi } from 'lightweight-charts';
import { SETTINGS_ICON_PATH } from '../../../../shared/ui/icons/SettingsIcon';
import { PRICE_SCALE_ID } from './priceScaleId';

/**
 * The event the gear raises on the chart's host when it is pressed. The Scales and lines menu listens for it,
 * so the engine asks for the menu without ever holding a React callback.
 */
export const SCALES_AND_LINES_MENU_REQUESTED_EVENT = 'chart-scales-and-lines-menu-requested';

/** The square OutlineIcon draws in, which the gear the settings menu shows is drawn in too. */
const GEAR_VIEW_BOX = '0 0 24 24';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const BUTTON_LABEL = 'Chart settings';

/** The border the library paints on the price axis' left edge and on the time axis' top edge. */
const AXIS_BORDER_PX = 1;

/** The cell the gear is drawn in, in CSS pixels from the host's corner. */
interface CornerPlacement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The gear glyph: the same outline `SettingsIcon` renders, as an element the DOM button can hold. */
function gearGlyph(): SVGSVGElement {
  const glyph = document.createElementNS(SVG_NAMESPACE, 'svg');
  glyph.setAttribute('viewBox', GEAR_VIEW_BOX);
  glyph.setAttribute('aria-hidden', 'true');
  glyph.setAttribute('focusable', 'false');
  const outline = document.createElementNS(SVG_NAMESPACE, 'path');
  outline.setAttribute('d', SETTINGS_ICON_PATH);
  glyph.append(outline);
  return glyph;
}

/**
 * Writes one edge of the button's box, in CSS pixels from the host's corner. Nothing below zero is
 * written: an axis the chart hides reports no width or height, and a collapsed box reads as absent
 * instead of being drawn backwards over the chart.
 */
function setEdge(button: HTMLButtonElement, edge: 'left' | 'top' | 'width' | 'height', pixels: number): void {
  const next = `${Math.max(0, pixels)}px`;
  if (button.style[edge] !== next) {
    button.style[edge] = next;
  }
}

/** Whether two placements draw the gear in the same cell, so the second one has nothing to write. */
function samePlacement(first: CornerPlacement, second: CornerPlacement | null): boolean {
  if (second === null) {
    return false;
  }
  return (
    first.left === second.left &&
    first.top === second.top &&
    first.width === second.width &&
    first.height === second.height
  );
}

/**
 * The settings gear in the corner where the price axis meets the time axis: it asks for the Scales and lines
 * menu, which is also the way into the chart's settings.
 *
 * It is an ordinary HTML button for the same reason as the A/L toggles: the library paints both axes on
 * its own canvas, which no button can be clicked on or reached through. Its box is the corner cell inside
 * the two axis borders — the axis column's width between the price axis' border line and the chart frame,
 * by the time axis' height between its own border line and the frame — so the rounded chip CSS paints
 * inside it is centred in that cell and covers neither axis line nor the frame's rounded corner.
 *
 * The host's box is kept rather than measured on every sync: the overlays are re-placed on every live tick,
 * and measuring there would flush the legend's own writes and lay the page out again before each tick.
 */
export class ChartSettingsCornerButton {
  private readonly button: HTMLButtonElement;
  /** The host's box as last measured, which the tick path reads instead of measuring it again. */
  private hostWidth = 0;
  private hostHeight = 0;
  /** The cell last written to the button, so a sync that moves nothing writes no style at all. */
  private placement: CornerPlacement | null = null;
  private readonly hostResizeObserver: ResizeObserver;

  constructor(
    private readonly host: HTMLElement,
    private readonly chart: IChartApi,
  ) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'chart-settings-corner-button';
    this.button.title = BUTTON_LABEL;
    this.button.setAttribute('aria-label', BUTTON_LABEL);
    this.button.setAttribute('aria-haspopup', 'menu');
    this.button.append(gearGlyph());
    this.button.addEventListener('click', this.requestMenu);
    host.appendChild(this.button);
    this.measure();
    this.hostResizeObserver = new ResizeObserver(this.onHostResize);
    this.hostResizeObserver.observe(host);
    this.sync();
  }

  /**
   * Keeps the host's box for the syncs that follow. It runs when the gear is made, when the host is resized,
   * and from the controller's own `sync`, which already re-reads the chart's geometry.
   */
  measure(): void {
    const { width, height } = this.host.getBoundingClientRect();
    this.hostWidth = width;
    this.hostHeight = height;
  }

  /**
   * Re-places the corner cell on both axes: they change with the pane's size, and the price axis also
   * with the width of its labels. The cell is measured from the frame's right and bottom edges inwards,
   * which is where the axes themselves end, and each side stops one border line short of an axis edge.
   * Every edge is snapped inwards to whole pixels — the left and top edges round up, the width and height
   * round down — so a fraction of a pixel in the axes' geometry can never cover a border line or reach
   * past the frame. A cell that is the one already written is left alone.
   */
  sync(): void {
    this.ensureMeasured();
    const axisWidth = this.chart.priceScale(PRICE_SCALE_ID).width();
    const timeAxisHeight = this.chart.timeScale().height();
    const placement: CornerPlacement = {
      left: Math.ceil(this.hostWidth - axisWidth + AXIS_BORDER_PX),
      top: Math.ceil(this.hostHeight - timeAxisHeight + AXIS_BORDER_PX),
      width: Math.floor(axisWidth) - AXIS_BORDER_PX,
      height: Math.floor(timeAxisHeight) - AXIS_BORDER_PX,
    };
    if (samePlacement(placement, this.placement)) {
      return;
    }
    this.placement = placement;
    setEdge(this.button, 'left', placement.left);
    setEdge(this.button, 'top', placement.top);
    setEdge(this.button, 'width', placement.width);
    setEdge(this.button, 'height', placement.height);
  }

  destroy(): void {
    this.hostResizeObserver.disconnect();
    this.button.removeEventListener('click', this.requestMenu);
    this.button.remove();
  }

  /** A box nothing has measured yet is measured now: a host the pane has not laid out reports no size. */
  private ensureMeasured(): void {
    if (this.hostWidth === 0 || this.hostHeight === 0) {
      this.measure();
    }
  }

  /** The press travels up to the chart's host as an event, which is the only way out of the engine. */
  private readonly requestMenu = (): void => {
    this.button.dispatchEvent(new Event(SCALES_AND_LINES_MENU_REQUESTED_EVENT, { bubbles: true }));
  };

  /**
   * The host's box moved without the chart re-reading its axes, so the gear re-reads the box and re-places
   * itself: a quiet or paused chart raises no tick, and nothing else would move it back into the corner.
   * A cell that is the one already written is left alone, so an unchanged box writes no style at all.
   */
  private readonly onHostResize = (): void => {
    this.measure();
    this.sync();
  };
}
