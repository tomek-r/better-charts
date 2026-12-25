import type { ChartLayout } from './chartLayouts';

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

function isUnitSum(fractions: readonly number[]): boolean {
  return Math.abs(fractions.reduce((total, fraction) => total + fraction, 0) - 1) <= SUM_TOLERANCE;
}

function readUnitFractions(value: unknown, expectedLength: number): readonly number[] | undefined {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    return undefined;
  }
  const entries: readonly unknown[] = value;
  const fractions: number[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0) {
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

export function readLayoutSizes(layout: ChartLayout, raw: unknown): ChartLayoutSizes {
  if (typeof raw !== 'object' || raw === null) {
    return evenLayoutSizes(layout);
  }
  const record = raw as Record<string, unknown>;
  const groups = readUnitFractions(record.groups, layout.groups.length);
  const rawPanes = record.panes;
  if (groups === undefined || !Array.isArray(rawPanes) || rawPanes.length !== layout.groups.length) {
    return evenLayoutSizes(layout);
  }
  const panes: (readonly number[])[] = [];
  for (const [groupIndex, paneCount] of layout.groups.entries()) {
    const paneSizes = readUnitFractions(rawPanes[groupIndex], paneCount);
    if (paneSizes === undefined) {
      return evenLayoutSizes(layout);
    }
    panes.push(paneSizes);
  }
  return { groups, panes };
}

export function layoutPaneRects(layout: ChartLayout, sizes: ChartLayoutSizes): ChartPaneRect[] {
  const rects: ChartPaneRect[] = [];
  let groupOffset = 0;
  for (const [groupIndex, groupFraction] of sizes.groups.entries()) {
    const paneFractions = sizes.panes[groupIndex] ?? [];
    let paneOffset = 0;
    for (const paneFraction of paneFractions) {
      const rect =
        layout.direction === 'rows'
          ? { left: paneOffset, top: groupOffset, width: paneFraction, height: groupFraction }
          : { left: groupOffset, top: paneOffset, width: groupFraction, height: paneFraction };
      rects.push(rect);
      paneOffset += paneFraction;
    }
    groupOffset += groupFraction;
  }
  return rects;
}
