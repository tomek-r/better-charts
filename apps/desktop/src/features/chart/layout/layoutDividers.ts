import type { ChartLayout } from './chartLayouts';
import type { ChartLayoutSizes } from './chartLayoutSizes';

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
  const fractions = dividerFractions(layout, sizes, divider);
  if (fractions === undefined) {
    return sizes;
  }
  const first = fractions[divider.index];
  const second = fractions[divider.index + 1];
  if (first === undefined || second === undefined) {
    return sizes;
  }
  const pairSum = first + second;
  const minFraction = minPanePx / extentPx;
  if (pairSum < minFraction * 2) {
    return sizes;
  }
  const movedFraction = clamp(first + deltaPx / extentPx, minFraction, pairSum - minFraction);
  const updated = withDraggedPair(fractions, divider.index, movedFraction, pairSum - movedFraction);
  return withUpdatedFractions(sizes, divider, updated);
}
