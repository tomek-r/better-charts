import type { ChartLayout } from './chartLayouts';
import type { ChartLayoutSizes, ChartPaneRect } from './chartLayoutSizes';

export const MIN_PANE_WIDTH_PX = 160;

export const MIN_PANE_HEIGHT_PX = 100;

export type LayoutDivider =
  | { readonly kind: 'group'; readonly index: number }
  | { readonly kind: 'pane'; readonly group: number; readonly index: number };

export type DividerAxis = 'x' | 'y';

interface LayoutDividerDrag {
  readonly layout: ChartLayout;
  readonly sizes: ChartLayoutSizes;
  readonly divider: LayoutDivider;
  readonly deltaPx: number;
  readonly extentPx: number;
  readonly minPanePx: number;
}

/** The fractions a divider divides, and the share of the pair each of its two neighbours holds. */
interface DividerPair {
  readonly fractions: readonly number[];
  readonly first: number;
  readonly second: number;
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

export function minPanePxOf(axis: DividerAxis): number {
  return axis === 'x' ? MIN_PANE_WIDTH_PX : MIN_PANE_HEIGHT_PX;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

/** The fractions the divider divides and its two neighbours' shares of them; nothing for a pair the sizes lack. */
function dividerPair(layout: ChartLayout, sizes: ChartLayoutSizes, divider: LayoutDivider): DividerPair | undefined {
  let fractions: readonly number[] | undefined;
  if (divider.kind === 'group') {
    fractions = layout.groups.length === sizes.groups.length ? sizes.groups : undefined;
  } else if (divider.group >= 0 && divider.group < layout.groups.length) {
    fractions = sizes.panes[divider.group];
  }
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

function offsetOf(fractions: readonly number[], index: number): number {
  return fractions.slice(0, index).reduce((total, fraction) => total + fraction, 0);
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
  const extent = divider.kind === 'group' ? 1 : sizes.groups[divider.group];
  if (extent === undefined) {
    return undefined;
  }
  const start = divider.kind === 'group' ? 0 : offsetOf(sizes.groups, divider.group);
  const position = offsetOf(pair.fractions, divider.index + 1);
  if (dividerAxis(layout, divider) === 'x') {
    return { left: position, top: start, width: 0, height: extent };
  }
  return { left: start, top: position, width: extent, height: 0 };
}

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
  const updated = pair.fractions.map((fraction, position) => {
    if (position === divider.index) {
      return movedFraction;
    }
    if (position === divider.index + 1) {
      return pairSum - movedFraction;
    }
    return fraction;
  });
  if (divider.kind === 'group') {
    return { groups: updated, panes: sizes.panes };
  }
  return {
    groups: sizes.groups,
    panes: sizes.panes.map((paneFractions, group) => (group === divider.group ? updated : paneFractions)),
  };
}
