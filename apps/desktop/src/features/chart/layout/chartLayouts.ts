export type ChartDirection = 'rows' | 'columns';

export interface ChartLayout {
  readonly id: string;
  readonly direction: ChartDirection;
  readonly groups: readonly number[];
  readonly paneCount: number;
  readonly iconNumber: number | undefined;
}

const SINGLE_LAYOUT_ID = 'single';
const SINGLE_LAYOUT_GROUPS: readonly number[] = [1];
const LAYOUT_ID_SEPARATOR = '-';
const ICON_MIN_PANE_COUNT = 5;

// The menu order, one row per chart count. Ids are saved to disk, so one never changes.
const LAYOUT_ID_ROWS: readonly string[] = [
  'columns-1-1 rows-1-1',
  'rows-1-1-1 columns-1-1-1 columns-1-2 rows-2-1 rows-1-2 columns-2-1',
  'rows-2-2 columns-1-1-1-1 rows-1-1-1-1 columns-1-3 rows-1-3 rows-2-1-1',
  'rows-1-4 columns-1-4 rows-2-3 columns-1-1-1-1-1',
  'rows-3-3 rows-2-2-2 columns-1-1-1-1-1-1',
  'columns-1-1-1-1-1-1-1',
  'rows-4-4 rows-2-2-2-2 columns-1-1-1-1-1-1-1-1',
];

function iconNumberFor(direction: ChartDirection, groups: readonly number[], paneCount: number): number | undefined {
  if (direction !== 'columns' || !groups.every((groupSize) => groupSize === 1) || paneCount < ICON_MIN_PANE_COUNT) {
    return undefined;
  }
  return paneCount;
}

function parseLayoutSpec(id: string): Pick<ChartLayout, 'direction' | 'groups'> {
  if (id === SINGLE_LAYOUT_ID) {
    return { direction: 'columns', groups: SINGLE_LAYOUT_GROUPS };
  }
  const [directionToken, ...groupTokens] = id.split(LAYOUT_ID_SEPARATOR);
  if (directionToken !== 'rows' && directionToken !== 'columns') {
    throw new Error(`Unsupported layout direction in id: ${id}`);
  }
  return { direction: directionToken, groups: groupTokens.map(Number) };
}

function buildLayout(id: string): ChartLayout {
  const { direction, groups } = parseLayoutSpec(id);
  const paneCount = groups.reduce((total, count) => total + count, 0);
  return { id, direction, groups, paneCount, iconNumber: iconNumberFor(direction, groups, paneCount) };
}

export const DEFAULT_CHART_LAYOUT: ChartLayout = buildLayout(SINGLE_LAYOUT_ID);

export const CHART_LAYOUTS: readonly ChartLayout[] = [
  DEFAULT_CHART_LAYOUT,
  ...LAYOUT_ID_ROWS.flatMap((row) => row.split(' ').map(buildLayout)),
];

const LAYOUT_BY_ID: ReadonlyMap<string, ChartLayout> = new Map(CHART_LAYOUTS.map((layout) => [layout.id, layout]));

export function findChartLayout(id: string): ChartLayout | undefined {
  return LAYOUT_BY_ID.get(id);
}

/**
 * Picks the layout that remains after removing `paneIndex` from `layout`: tries the exact reduced group
 * shape first, collapses a lone multi-pane group into the opposite direction's strip, then falls back to
 * any layout matching `paneCount - 1`.
 */
export function layoutAfterRemovingPane(layout: ChartLayout, paneIndex: number): ChartLayout {
  if (layout.paneCount <= 1) {
    return DEFAULT_CHART_LAYOUT;
  }
  const targetPane = Math.max(0, Math.min(paneIndex, layout.paneCount - 1));
  let offset = 0;
  let ownerGroup = 0;
  for (let index = 0; index < layout.groups.length; index += 1) {
    const size = layout.groups[index];
    if (targetPane < offset + size) {
      ownerGroup = index;
      break;
    }
    offset += size;
  }
  const reduced = layout.groups
    .map((count, index) => (index === ownerGroup ? count - 1 : count))
    .filter((count) => count > 0);
  const targetCount = layout.paneCount - 1;
  if (targetCount <= 1) {
    return DEFAULT_CHART_LAYOUT;
  }
  const exact = findChartLayout(`${layout.direction}-${reduced.join('-')}`);
  if (exact !== undefined) {
    return exact;
  }
  if (reduced.length === 1) {
    const opposite: ChartDirection = layout.direction === 'rows' ? 'columns' : 'rows';
    const collapsed = findChartLayout(`${opposite}-${Array.from({ length: reduced[0] }, () => 1).join('-')}`);
    if (collapsed !== undefined) {
      return collapsed;
    }
  }
  const candidates = CHART_LAYOUTS.filter((entry) => entry.paneCount === targetCount);
  return (
    candidates.find(
      (candidate) => candidate.direction === layout.direction && candidate.groups.length === reduced.length,
    ) ??
    candidates.find((candidate) => candidate.direction === layout.direction) ??
    candidates[0] ??
    DEFAULT_CHART_LAYOUT
  );
}
