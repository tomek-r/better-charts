import { findChartLayout, type ChartLayout } from '../chart/layout/chartLayouts';
import { readLayoutSizes, type ChartLayoutSizes } from '../chart/layout/chartLayoutSizes';
import { isFilledText, isRecord } from '../../shared/wire/unknownValues';

/** Raised for a saved list, group or chart this build cannot read; the file stays untouched. */
const UNREADABLE_GROUPS_MESSAGE = 'The saved charts could not be read';

/** The most charts one group holds: one per pane of the widest layout. */
const MAX_GROUP_CHARTS = 8;

/** How many active groups a saved list holds: the window shows the charts of one tab. */
const ACTIVE_GROUP_COUNT = 1;

/** The symbol and timeframe one chart last showed one account. */
export interface ChartSelection {
  readonly symbol: string;
  readonly timeframe: string;
}

/**
 * One chart of a group: the id its drawings and settings are saved under, the template it starts from, and
 * the selection it showed each account, keyed by the account the frontend scopes with.
 */
export interface SavedChart {
  readonly chartId: string;
  readonly templateId: string;
  readonly selections: ReadonlyMap<string, ChartSelection>;
}

/** The switches a group syncs its charts on, the same five the backend stores. */
export interface ChartSync {
  /** Whether a symbol change in one chart applies to every chart of the group. */
  readonly symbol: boolean;
  /** Whether a timeframe change in one chart applies to every chart of the group. */
  readonly interval: boolean;
  /** Whether the other charts show the crosshair at the same time. */
  readonly crosshair: boolean;
  /** Whether a click scrolls the other charts to that moment. */
  readonly time: boolean;
  /** Whether scrolling or zooming one chart gives the others the same visible dates. */
  readonly dateRange: boolean;
}

/** One tab the user saved: its layout, the switches it syncs on, the chart it shows and its charts. */
export interface ChartGroup {
  readonly groupId: string;
  /** The tab's name, or none for the symbol of the chart the group shows. */
  readonly name: string | undefined;
  /** The layout this build draws the group with, never an id it does not know. */
  readonly layout: ChartLayout;
  /** The sizes of the layout's charts, the even ones when the saved sizes did not fit the layout. */
  readonly sizes: ChartLayoutSizes;
  readonly sync: ChartSync;
  /** The chart the group shows: always one of its charts. */
  readonly activeChartId: string;
  /** Whether the window shows this group's tab; a saved list has exactly one active group. */
  readonly isActive: boolean;
  readonly charts: readonly SavedChart[];
}

/** Stops a reader on what this build cannot read: every reader throws rather than answering a default. */
function unreadable(): never {
  throw new Error(UNREADABLE_GROUPS_MESSAGE);
}

function isBoolean(raw: unknown): raw is boolean {
  return typeof raw === 'boolean';
}

/** A tab's name is filled text or none; nothing else is a name the tab could show. */
function isOptionalName(raw: unknown): raw is string | null {
  return raw === null || isFilledText(raw);
}

function readSelection(raw: unknown): ChartSelection {
  if (!isRecord(raw)) {
    unreadable();
  }
  const { symbol, timeframe } = raw;
  if (!isFilledText(symbol) || !isFilledText(timeframe)) {
    unreadable();
  }
  return { symbol, timeframe };
}

/** Each account's selection of one chart, keyed by the account the frontend scopes with. */
function readSelections(raw: unknown): ReadonlyMap<string, ChartSelection> {
  if (!isRecord(raw)) {
    unreadable();
  }
  const selections = new Map<string, ChartSelection>();
  for (const [accountKey, rawSelection] of Object.entries(raw)) {
    selections.set(accountKey, readSelection(rawSelection));
  }
  return selections;
}

function readChartEntry(raw: unknown): SavedChart {
  if (!isRecord(raw)) {
    unreadable();
  }
  const { chartId, templateId, selections } = raw;
  if (!isFilledText(chartId) || !isFilledText(templateId)) {
    unreadable();
  }
  return { chartId, templateId, selections: readSelections(selections) };
}

/**
 * The chart the backend answered when a group added one, read as strictly as the charts of a saved list:
 * a chart this build cannot read is an error, never a default template.
 */
export function readSavedChart(value: unknown): SavedChart {
  return readChartEntry(value);
}

function readSync(raw: unknown): ChartSync {
  if (!isRecord(raw)) {
    unreadable();
  }
  const { symbol, interval, crosshair, time, dateRange } = raw;
  if (
    !isBoolean(symbol) ||
    !isBoolean(interval) ||
    !isBoolean(crosshair) ||
    !isBoolean(time) ||
    !isBoolean(dateRange)
  ) {
    unreadable();
  }
  return { symbol, interval, crosshair, time, dateRange };
}

function readCharts(raw: unknown): readonly SavedChart[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_GROUP_CHARTS) {
    unreadable();
  }
  return raw.map(readChartEntry);
}

function readGroupEntry(raw: unknown): ChartGroup {
  if (!isRecord(raw)) {
    unreadable();
  }
  const { groupId, name, layoutId, layoutSizes, sync, activeChartId, isActive, charts } = raw;
  if (!isFilledText(groupId) || !isFilledText(layoutId) || !isFilledText(activeChartId)) {
    unreadable();
  }
  if (!isOptionalName(name) || !isBoolean(isActive)) {
    unreadable();
  }
  const layout = findChartLayout(layoutId);
  if (layout === undefined) {
    unreadable();
  }
  const groupSync = readSync(sync);
  const groupCharts = readCharts(charts);
  if (!groupCharts.some((chart) => chart.chartId === activeChartId)) {
    unreadable();
  }
  return {
    groupId,
    name: name ?? undefined,
    layout,
    sizes: readLayoutSizes(layout, layoutSizes),
    sync: groupSync,
    activeChartId,
    isActive,
    charts: groupCharts,
  };
}

/**
 * One group the backend answered, read as strictly as a group of a saved list: a group this build cannot
 * read is an error, never a default tab.
 */
export function readChartGroup(value: unknown): ChartGroup {
  return readGroupEntry(value);
}

/** Whether every chart has its own id: one id carries one set of drawings and one set of settings. */
function hasUniqueChartIds(groups: readonly ChartGroup[]): boolean {
  const chartIds = new Set<string>();
  for (const group of groups) {
    for (const chart of group.charts) {
      if (chartIds.has(chart.chartId)) {
        return false;
      }
      chartIds.add(chart.chartId);
    }
  }
  return true;
}

/**
 * The whole saved list, every field of every group checked: the window draws these tabs, so a list this
 * build cannot read is an error rather than whichever groups happened to survive.
 */
export function readChartGroups(value: unknown): readonly ChartGroup[] {
  if (!Array.isArray(value) || value.length === 0) {
    unreadable();
  }
  const groups = value.map(readGroupEntry);
  const activeGroupCount = groups.filter((group) => group.isActive).length;
  if (activeGroupCount !== ACTIVE_GROUP_COUNT || !hasUniqueChartIds(groups)) {
    unreadable();
  }
  return groups;
}
