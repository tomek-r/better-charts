import type { CustomBarItemData, Time } from 'lightweight-charts';
import type { SeriesRenderingTarget } from '../customBarRenderer';
import { footprintStackedZones, type FootprintStackedZone } from './footprintStackedZones';
import type { FootprintTextMark } from './footprintSummary';
import { paintValueAreaMarkers, type FootprintValueAreaMark } from './footprintValueArea';
import type { VolumeFootprintPoint } from './volumeFootprintPoint';

/** The family the cells' numbers and the value area marker are written in. */
const FOOTPRINT_FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/** The font the numbers are written in at `size` css px, which every text is measured at the maximum of. */
export function footprintFont(size: number): string {
  return `${size}px ${FOOTPRINT_FONT_FAMILY}`;
}

/** The font a summary line's value is written in at `size` css px: the numbers' own font, in bold. */
export function footprintBoldFont(size: number): string {
  return `bold ${footprintFont(size)}`;
}

/** The most text widths one renderer remembers, past which it starts over rather than growing without a bound. */
const TEXT_WIDTH_CACHE_LIMIT = 4096;

/**
 * The last zone list the cache computed, kept with the points it computed it from: a paint that leaves every point
 * alone — a pan, a zoom, a hover — reads the zones it already has rather than scanning every bar of the series again.
 * The stack count is held beside the points because the settings change it under the very same bars.
 */
interface StackedZonesMemo {
  readonly points: readonly VolumeFootprintPoint[];
  readonly count: number;
  readonly zones: readonly FootprintStackedZone[];
}

/**
 * Whether `memo` holds the zones of exactly these bars and this stack. Every point is compared by its reference and
 * not by its contents: a middle bar's footprint page arriving, or a bar at `length - 2` being finalized, replaces
 * that one bar's point under a series whose length, first bar and last bar never move, so only the whole list of
 * points tells the zones computed before the change from the zones it asks for.
 */
function sameStackedZonesPoints(
  memo: StackedZonesMemo,
  bars: readonly CustomBarItemData<Time, VolumeFootprintPoint>[],
  count: number,
): boolean {
  if (memo.count !== count || memo.points.length !== bars.length) {
    return false;
  }
  for (let i = 0; i < bars.length; i += 1) {
    if (memo.points[i] !== bars[i]?.originalData) {
      return false;
    }
  }
  return true;
}

/**
 * What one footprint renderer remembers between its paints: the stacked zones of the whole series and the widths of
 * the texts it measured. A repaint of the same bars — a pan, a zoom, a hover — costs neither a scan of every bar nor a
 * canvas measure of a number it already knows, which are the two costliest parts of a paint.
 */
export class FootprintRenderCache {
  /** The zones the last paint asked for, kept for the paints that only move or redraw the same bars. */
  private zoneMemo: StackedZonesMemo | null = null;
  /** The widths measured so far, keyed by the font and the text, so a repaint measures only text it never saw. */
  private readonly textWidths = new Map<string, number>();

  /** The stacked zones of `bars`, computed only when one of their points or the stack `count` moved. */
  stackedZones(
    bars: readonly CustomBarItemData<Time, VolumeFootprintPoint>[],
    count: number,
  ): readonly FootprintStackedZone[] {
    const memo = this.zoneMemo;
    if (memo !== null && sameStackedZonesPoints(memo, bars, count)) {
      return memo.zones;
    }
    const points = bars.map((bar) => bar.originalData);
    const zones = footprintStackedZones(points, count);
    this.zoneMemo = { points, count, zones };
    return zones;
  }

  /**
   * How wide `text` measures in `font`, in css px. The font is set on the context only when the text was never
   * measured, because every paint writes the same numbers again and a canvas measure is the costliest part of it.
   */
  textWidth(context: CanvasRenderingContext2D, font: string, text: string): number {
    const key = `${font}\0${text}`;
    const measured = this.textWidths.get(key);
    if (measured !== undefined) {
      return measured;
    }
    context.font = font;
    const width = context.measureText(text).width;
    if (this.textWidths.size >= TEXT_WIDTH_CACHE_LIMIT) {
      this.textWidths.clear();
    }
    this.textWidths.set(key, width);
    return width;
  }
}

/** What a bitmap pass hands the media pass: the text it found room for and the value areas it marked. */
export interface FootprintMarks {
  readonly texts: FootprintTextMark[];
  readonly valueAreas: FootprintValueAreaMark[];
}

/**
 * Writes the cells' numbers, the box's values in bold, and the value area markers — each at its bar's own size — in
 * media pixels, which is the space the bitmap pass's marks were placed in.
 */
export function paintFootprintMarks(target: SeriesRenderingTarget, marks: FootprintMarks): void {
  if (marks.texts.length === 0 && marks.valueAreas.length === 0) {
    return;
  }
  target.useMediaCoordinateSpace(({ context }) => {
    context.save();
    context.textBaseline = 'middle';
    // The texts of one bar share its size, so the font is set only when a text asks for a different one.
    let lastFont = '';
    const applyFont = (font: string): void => {
      if (font !== lastFont) {
        context.font = font;
        lastFont = font;
      }
    };
    for (const text of marks.texts) {
      applyFont(text.bold === true ? footprintBoldFont(text.size) : footprintFont(text.size));
      context.textAlign = text.align;
      context.fillStyle = text.color;
      context.fillText(text.text, text.x, text.y);
    }
    // Each bar's marker is written at that bar's own size, so a bar zoomed narrow keeps a marker as small as its
    // numbers rather than one standing over its neighbours.
    for (const area of marks.valueAreas) {
      applyFont(footprintFont(area.size));
      paintValueAreaMarkers(context, area);
    }
    context.restore();
  });
}
