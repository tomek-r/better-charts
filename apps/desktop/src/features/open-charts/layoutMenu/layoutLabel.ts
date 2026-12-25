import type { ChartLayout } from '../../chart/layout/chartLayouts';

const SINGLE_CHART_LABEL = 'One chart';
const GROUP_SEPARATOR = ', ';
const LAST_GROUP_JOIN = ' and ';

function joinGroupSizes(groups: readonly number[]): string {
  const sizes = groups.map((size) => String(size));
  if (sizes.length <= 1) {
    return sizes[0] ?? '';
  }
  const last = sizes.at(-1) ?? '';
  return `${sizes.slice(0, -1).join(GROUP_SEPARATOR)}${LAST_GROUP_JOIN}${last}`;
}

/** The layout's accessible name: its chart count and, unless every group holds one chart, its group sizes. */
export function layoutLabel(layout: ChartLayout): string {
  if (layout.paneCount === 1) {
    return SINGLE_CHART_LABEL;
  }
  if (layout.groups.every((size) => size === 1)) {
    return `${layout.paneCount} ${layout.direction}`;
  }
  return `${layout.paneCount} charts, ${layout.direction} of ${joinGroupSizes(layout.groups)}`;
}
