import type { ChartDirection, ChartLayout } from './chartLayouts';

export interface ChartLayoutSizes {
  readonly groups: readonly number[];
  readonly panes: readonly (readonly number[])[];
}

export interface ChartPaneRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const SUM_TOLERANCE = 1e-6;

function sumFractions(fractions: readonly number[]): number {
  return fractions.reduce((total, fraction) => total + fraction, 0);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isUnitSum(fractions: readonly number[]): boolean {
  return Math.abs(sumFractions(fractions) - 1) <= SUM_TOLERANCE;
}

function readUnitFractions(value: unknown, expectedLength: number): readonly number[] | undefined {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    return undefined;
  }
  const entries: readonly unknown[] = value;
  const fractions: number[] = [];
  for (const entry of entries) {
    if (!isPositiveFiniteNumber(entry)) {
      return undefined;
    }
    fractions.push(entry);
  }
  return isUnitSum(fractions) ? fractions : undefined;
}

function evenFractions(count: number): readonly number[] {
  const fraction = 1 / count;
  return Array.from({ length: count }, () => fraction);
}

export function evenLayoutSizes(layout: ChartLayout): ChartLayoutSizes {
  return {
    groups: evenFractions(layout.groups.length),
    panes: layout.groups.map((paneCount) => evenFractions(paneCount)),
  };
}

function readObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function readValidSizes(layout: ChartLayout, raw: unknown): ChartLayoutSizes | undefined {
  const record = readObject(raw);
  if (record === undefined) {
    return undefined;
  }
  const groups = readUnitFractions(record.groups, layout.groups.length);
  const rawPanes = record.panes;
  if (groups === undefined || !Array.isArray(rawPanes) || rawPanes.length !== layout.groups.length) {
    return undefined;
  }
  const panes: (readonly number[])[] = [];
  for (const [groupIndex, paneCount] of layout.groups.entries()) {
    const paneSizes = readUnitFractions(rawPanes[groupIndex], paneCount);
    if (paneSizes === undefined) {
      return undefined;
    }
    panes.push(paneSizes);
  }
  return { groups, panes };
}

export function readLayoutSizes(layout: ChartLayout, raw: unknown): ChartLayoutSizes {
  return readValidSizes(layout, raw) ?? evenLayoutSizes(layout);
}

function paneRect(
  direction: ChartDirection,
  groupOffset: number,
  groupFraction: number,
  paneOffset: number,
  paneFraction: number,
): ChartPaneRect {
  if (direction === 'rows') {
    return { left: paneOffset, top: groupOffset, width: paneFraction, height: groupFraction };
  }
  return { left: groupOffset, top: paneOffset, width: groupFraction, height: paneFraction };
}

export function layoutPaneRects(layout: ChartLayout, sizes: ChartLayoutSizes): ChartPaneRect[] {
  const rects: ChartPaneRect[] = [];
  let groupOffset = 0;
  for (const [groupIndex, groupFraction] of sizes.groups.entries()) {
    const paneFractions = sizes.panes[groupIndex] ?? [];
    let paneOffset = 0;
    for (const paneFraction of paneFractions) {
      rects.push(paneRect(layout.direction, groupOffset, groupFraction, paneOffset, paneFraction));
      paneOffset += paneFraction;
    }
    groupOffset += groupFraction;
  }
  return rects;
}
