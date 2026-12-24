import type { ChartLayout } from './chartLayouts';
import type { ChartLayoutSizes, ChartPaneRect } from './chartLayoutSizes';

/** The narrowest a pane keeps when a divider moves along the grid's width. */
export const MIN_PANE_WIDTH_PX = 160;

/** The shortest a pane keeps when a divider moves along the grid's height. */
export const MIN_PANE_HEIGHT_PX = 100;

export type LayoutDivider =
  | { readonly kind: 'group'; readonly index: number }
  | { readonly kind: 'pane'; readonly group: number; readonly index: number };

export type DividerAxis = 'x' | 'y';

export interface LayoutDividerDrag {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
  readonly divider: LayoutDivider;
  readonly deltaPx: number;
  readonly extentPx: number;
  readonly minPanePx: number;
}

/** Where the two panes a divider separates meet: the fractions it divides, and the share of the pair each holds. */
interface DividerPair {
  readonly fractions: readonly number[];
  readonly first: number;
  readonly second: number;
}

/** The length of the grid a divider lies across: all of it for a group divider, one group's share for a pane one. */
interface DividerSpan {
  readonly start: number;
  readonly size: number;
}

export function layoutDividers(layout: ChartLayout): LayoutDivider[] {
  const dividers: LayoutDivider[] = [];
  for (let index = 0; index < layout.groups.length - 1; index += 1) {
    dividers.push({ kind: 'group', index });
  }
  layout.groups.forEach((paneCount, group) => {
    for (let index = 0; index < paneCount - 1; index += 1) {
      dividers.push({ kind: 'pane', group, index });
    }
  });
  return dividers;
}

export function dividerAxis(layout: ChartLayout, divider: LayoutDivider): DividerAxis {
  if (layout.direction === 'rows') {
    return divider.kind === 'group' ? 'y' : 'x';
  }
  return divider.kind === 'group' ? 'x' : 'y';
}

/** The pane size a divider moving along `axis` stops at: the width for a sideways move, else the height. */
export function minPanePxOf(axis: DividerAxis): number {
  return axis === 'x' ? MIN_PANE_WIDTH_PX : MIN_PANE_HEIGHT_PX;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function dividerFractions(
  layout: ChartLayout,
  sizes: ChartLayoutSizes,
  divider: LayoutDivider,
): readonly number[] | undefined {
  if (divider.kind === 'group') {
    return layout.groups.length === sizes.groups.length ? sizes.groups : undefined;
  }
  if (divider.group < 0 || divider.group >= layout.groups.length) {
    return undefined;
  }
  return sizes.panes[divider.group];
}

/** The fractions the divider divides and its two neighbours' shares of them; nothing for a pair the sizes lack. */
function dividerPair(layout: ChartLayout, sizes: ChartLayoutSizes, divider: LayoutDivider): DividerPair | undefined {
  const fractions = dividerFractions(layout, sizes, divider);
  if (fractions === undefined) {
    return undefined;
  }
  const first = fractions[divider.index];
  const second = fractions[divider.index + 1];
  if (first === undefined || second === undefined) {
    return undefined;
  }
  return { fractions, first, second };
}

/** How far along their shared length the fractions before `index` reach. */
function offsetOf(fractions: readonly number[], index: number): number {
  return fractions.slice(0, index).reduce((total, fraction) => total + fraction, 0);
}

/** The length the divider lies across: the whole grid, or the share its group holds along that length. */
function dividerSpan(sizes: ChartLayoutSizes, divider: LayoutDivider): DividerSpan | undefined {
  if (divider.kind === 'group') {
    return { start: 0, size: 1 };
  }
  const size = sizes.groups[divider.group];
  if (size === undefined) {
    return undefined;
  }
  return { start: offsetOf(sizes.groups, divider.group), size };
}

/**
 * Where one divider stands in the grid, as fractions of it: a divider of the groups spans the whole grid across
 * its axis, a divider of the panes only the group it separates, and the line it stands for has no thickness.
 */
export function layoutDividerRect(
  layout: ChartLayout,
  sizes: ChartLayoutSizes,
  divider: LayoutDivider,
): ChartPaneRect | undefined {
  const pair = dividerPair(layout, sizes, divider);
  if (pair === undefined) {
    return undefined;
  }
  const span = dividerSpan(sizes, divider);
  if (span === undefined) {
    return undefined;
  }
  const position = offsetOf(pair.fractions, divider.index + 1);
  if (dividerAxis(layout, divider) === 'x') {
    return { left: position, top: span.start, width: 0, height: span.size };
  }
  return { left: span.start, top: position, width: span.size, height: 0 };
}

/** The share of the two panes a divider separates that the first of them holds, as a whole percentage. */
export function firstPaneSharePercent(layout: ChartLayout, sizes: ChartLayoutSizes, divider: LayoutDivider): number {
  const pair = dividerPair(layout, sizes, divider);
  if (pair === undefined) {
    return 50;
  }
  const pairSum = pair.first + pair.second;
  if (pairSum <= 0) {
    return 50;
  }
  return Math.round((pair.first / pairSum) * 100);
}

function withDraggedPair(
  fractions: readonly number[],
  index: number,
  movedFraction: number,
  remainingFraction: number,
): readonly number[] {
  return fractions.map((fraction, position) => {
    if (position === index) {
      return movedFraction;
    }
    if (position === index + 1) {
      return remainingFraction;
    }
    return fraction;
  });
}

function withUpdatedFractions(
  sizes: ChartLayoutSizes,
  divider: LayoutDivider,
  updated: readonly number[],
): ChartLayoutSizes {
  if (divider.kind === 'group') {
    return { groups: updated, panes: sizes.panes };
  }
  return {
    groups: sizes.groups,
    panes: sizes.panes.map((paneFractions, group) => (group === divider.group ? updated : paneFractions)),
  };
}

export function dragLayoutDivider({
  layout,
  sizes,
  divider,
  deltaPx,
  extentPx,
  minPanePx,
}: LayoutDividerDrag): ChartLayoutSizes {
  if (!Number.isFinite(extentPx) || extentPx <= 0 || !Number.isFinite(deltaPx)) {
    return sizes;
  }
  if (!Number.isFinite(minPanePx) || minPanePx < 0) {
    return sizes;
  }
  const pair = dividerPair(layout, sizes, divider);
  if (pair === undefined) {
    return sizes;
  }
  const pairSum = pair.first + pair.second;
  const minFraction = minPanePx / extentPx;
  if (pairSum < minFraction * 2) {
    return sizes;
  }
  const movedFraction = clamp(pair.first + deltaPx / extentPx, minFraction, pairSum - minFraction);
  const updated = withDraggedPair(pair.fractions, divider.index, movedFraction, pairSum - movedFraction);
  return withUpdatedFractions(sizes, divider, updated);
}
