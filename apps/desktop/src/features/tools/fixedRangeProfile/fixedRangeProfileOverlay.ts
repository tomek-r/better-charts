import type { RenderViewport } from '../../chart/engine/surface/overlayRenderer';
import type { ProfileResult } from '../../../shared/bridge/types';
import { drawSeparatedText } from '../../../shared/canvas/separatedText';
import { palette } from '../../../shared/theme/palette';
import { isFullyTransparent } from '../../../shared/theme/hexColor';
import type { HandleEdges } from './drawing/handles';
import { fillOpaqueRect, type PixelRect } from './pixelRect';
import { drawProfileBars, layoutProfileBars, type ProfileBarsLayout } from './profileBars';
import type { FixedRangeProfileState } from './profileState';
import { drawProfileValueLabels, MAX_VALUE_FONT_PX, valueFont } from './profileValueLabels';
import { DEFAULT_FIXED_RANGE_PROFILE_APPEARANCE, type FixedRangeProfileAppearance } from './fixedRangeProfileSettings';

// Level lines keep the TAP look: same alpha.
const LEVEL_ALPHA = 0.95;

// A bar's right edge is its centre plus half a bar slot.
const HALF_BAR = 0.5;

const BAR_LABEL_COLOR = palette.muted;
/** A profile whose history starts inside the range must not look complete. */
const BAR_LABEL_PARTIAL_COLOR = palette.warnText;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BAR_LABEL_FONT = valueFont(MAX_VALUE_FONT_PX);
const BAR_LABEL_INSET = 6;

type LevelKey = 'poc' | 'vah' | 'val';

const LEVEL_KEYS: readonly LevelKey[] = ['poc', 'vah', 'val'];

// Raw decimal string in, pixel y out; undefined = unset/invalid level.
function levelY(raw: string, viewport: RenderViewport): number | undefined {
  if (raw.trim() === '') {
    return undefined;
  }
  const price = Number(raw);
  if (!Number.isFinite(price)) {
    return undefined;
  }
  return viewport.priceToY(price);
}

/** The horizontal span a level line covers: from the range start to the newest bar or to the range end. */
interface LevelSpan {
  readonly startX: number;
  readonly endX: number;
}

/**
 * Where Extend Right reaches: the right edge of the newest bar, so the box covers it whole, unless the range
 * already ends after it.
 */
function extendedRightX(endX: number, newestBarX: number | undefined, barWidth: number): number {
  if (newestBarX === undefined || !Number.isFinite(newestBarX)) {
    return endX;
  }
  const newestBarRightX = newestBarX + barWidth * HALF_BAR;
  return Number.isFinite(newestBarRightX) ? Math.max(endX, newestBarRightX) : endX;
}

/**
 * Level lines of the TOTAL profile (never the per-mode bidLevels/askLevels sets), painted after the rows.
 * A hidden level paints nothing and reports no y. No text labels (owner). A frame without any painted line
 * reports no span.
 */
function drawLevelLines(
  ctx: CanvasRenderingContext2D,
  viewport: RenderViewport,
  profile: ProfileResult,
  appearance: FixedRangeProfileAppearance,
  span: LevelSpan,
  hit: FixedRangeProfileState['hit'],
): void {
  ctx.globalAlpha = LEVEL_ALPHA;
  let painted = false;
  for (const key of LEVEL_KEYS) {
    const style = appearance[key];
    const lineY = style.visible ? levelY(profile[key], viewport) : undefined;
    if (lineY === undefined) {
      continue;
    }
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.setLineDash([...style.dash]);
    ctx.beginPath();
    ctx.moveTo(span.startX, lineY);
    ctx.lineTo(span.endX, lineY);
    ctx.stroke();
    ctx.setLineDash([]);
    hit[`${key}Y`] = lineY;
    painted = true;
  }
  if (painted) {
    hit.levelLeft = span.startX;
    hit.levelRight = span.endX;
  }
}

/**
 * The painted histogram box: from the range's left edge to where Extend Right reaches, the rows' extent vertically.
 * Undefined when there are no rows, an edge is off the scale, or the colour is fully transparent.
 */
function histogramBoxOf(layout: ProfileBarsLayout, color: string, left: number, right: number): PixelRect | undefined {
  if (layout.rows.length === 0 || isFullyTransparent(color)) {
    return undefined;
  }
  const { top, bottom } = layout;
  return [left, right, top, bottom].every(Number.isFinite) ? { left, right, top, bottom } : undefined;
}

type ReportedRectPrefix = 'box' | 'valuesColumn' | 'valuesBox';

/** Writes a painted rect's edges into the hit geometry, under the prefix the dev hook and the e2e tests read. */
function reportRect(hit: FixedRangeProfileState['hit'], prefix: ReportedRectPrefix, rect: PixelRect): void {
  hit[`${prefix}Left`] = rect.left;
  hit[`${prefix}Right`] = rect.right;
  hit[`${prefix}Top`] = rect.top;
  hit[`${prefix}Bottom`] = rect.bottom;
}

/** `20 Mar`: UTC day and short English month, independent of the browser locale. */
function formatUtcDayMonth(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]}`;
}

/**
 * Top-left corner of the range band, kept inside the pane when the band starts off screen. Canvas units are CSS
 * pixels (the context is already scaled by the device pixel ratio), so the inset and font size need no DPR factor.
 */
function drawBarTimeframeLabel(
  ctx: CanvasRenderingContext2D,
  viewport: RenderViewport,
  bandLeft: number,
  timeframe: string,
  coveredFromMs: number | null,
): void {
  const { x, y } = viewport.chartRect;
  ctx.globalAlpha = 1;
  ctx.fillStyle = coveredFromMs === null ? BAR_LABEL_COLOR : BAR_LABEL_PARTIAL_COLOR;
  ctx.font = BAR_LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const parts = coveredFromMs === null ? [timeframe] : [timeframe, `from ${formatUtcDayMonth(coveredFromMs)}`];
  drawSeparatedText(ctx, parts, Math.max(x, bandLeft) + BAR_LABEL_INSET, y + BAR_LABEL_INSET);
}

/**
 * The profile of the drawn range. The bars hang from the anchor line, the range start (placement left) or the range
 * end (placement right); Total and Delta grow inward, Up/Down mirrors around the line so one side leaves the range.
 * Everything is clipped to the pane only. `handles` gives the end x, which is otherwise the end of the requested
 * range; `newestBarX` is the centre x of the newest loaded bar, whose right edge is where Extend Right reaches.
 */
export function drawFixedRangeProfile(
  ctx: CanvasRenderingContext2D,
  viewport: RenderViewport,
  state: FixedRangeProfileState,
  appearance: FixedRangeProfileAppearance = DEFAULT_FIXED_RANGE_PROFILE_APPEARANCE,
  handles?: HandleEdges,
  newestBarX?: number,
): void {
  const range = state.range;
  const profile = state.profile;
  if (!range || !profile || state.previewing || profile.bins.length === 0) {
    state.hit = {};
    return;
  }
  const { x, width } = viewport.chartRect;
  const startX = viewport.timeToX(range.fromMs);
  const endX = handles?.toX ?? viewport.timeToX(range.toMs);
  const anchorX = appearance.placement === 'right' ? endX : startX;
  if (!Number.isFinite(anchorX) || !Number.isFinite(startX)) {
    state.hit = {};
    return;
  }
  const rightX = appearance.extendRight ? extendedRightX(endX, newestBarX, viewport.barWidth) : endX;
  const layout = layoutProfileBars(profile, viewport, appearance, Math.max(0, endX - startX));
  const hit: FixedRangeProfileState['hit'] = {
    anchorX,
    profileLeft: anchorX + layout.reachLeft,
    profileRight: anchorX + layout.reachRight,
    profileTop: layout.top,
    profileBottom: layout.bottom,
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, viewport.chartRect.y, width, viewport.chartRect.height);
  ctx.clip();
  const box = histogramBoxOf(layout, appearance.histogramBoxColor, handles?.fromX ?? startX, rightX);
  if (box !== undefined) {
    fillOpaqueRect(ctx, box, appearance.histogramBoxColor);
    reportRect(hit, 'box', box);
  }
  drawProfileBars(ctx, anchorX, layout, appearance);
  const valueLabels = drawProfileValueLabels(ctx, anchorX, layout, appearance);
  hit.valueLabels = valueLabels.rowLabels;
  hit.headerTopY = valueLabels.headerTopY;
  hit.headerBottomY = valueLabels.headerBottomY;
  if (valueLabels.column !== undefined) {
    reportRect(hit, 'valuesColumn', valueLabels.column);
  }
  if (valueLabels.box !== undefined) {
    reportRect(hit, 'valuesBox', valueLabels.box);
  }
  hit.valueLabelX = valueLabels.textX;
  hit.valueLabelAlign = valueLabels.textAlign;
  if (Number.isFinite(rightX)) {
    drawLevelLines(ctx, viewport, profile, appearance, { startX, endX: rightX }, hit);
  }
  if (profile.source === 'bars' && profile.barTimeframe) {
    drawBarTimeframeLabel(ctx, viewport, startX, profile.barTimeframe, profile.coveredFromMs);
  }
  ctx.restore();
  state.hit = hit;
}
