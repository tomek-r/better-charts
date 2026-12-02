import {
  DEFAULT_TIMEFRAME_VISIBILITY,
  readTimeframeVisibility,
  sameTimeframeVisibility,
  type DrawingTimeframeVisibility,
} from '../engine/drawings/timeframeVisibility';
import type { SettingValue, SettingValues } from '../engine/settings/settingInputs';
import { isPlainRecord } from '../engine/settings/settingInputs';
import { isStoredZOrder } from '../engine/surface/pricePaneOrder';

/** A chart indicator as it travels in the chart's settings document. */
export interface SavedIndicator {
  readonly instanceId: string;
  readonly definitionId: string;
  /** What the user changed; omitted settings take their defaults. */
  readonly settings: SettingValues;
  /** Present only while the user has hidden the indicator: it stays attached and draws nothing. */
  readonly hidden?: true;
  /** Present only when the user limited the timeframes it shows on; absent means every timeframe. */
  readonly timeframeVisibility?: DrawingTimeframeVisibility;
  /**
   * Present only when the user resized the indicator's own pane: its height relative to the price pane, which an
   * overlay never has. Absent keeps the pane at its default height, as every document saved before it does.
   */
  readonly paneHeight?: number;
  /**
   * Present only while the indicator paints under the price bars, which the object tree's bars row moves: the
   * candles then paint over its plots. Absent keeps it over the candles, where every document saved before this
   * field puts it.
   */
  readonly belowBars?: true;
  /**
   * The height it paints at in the price pane's paint order shared with the drawings and the price bars: positive
   * over the bars, negative under them. Absent on an entry saved before heights existed, which keeps the place its
   * list position and its side of the bars give it. Its sign always agrees with belowBars.
   */
  readonly zOrder?: number;
}

/**
 * Reads the indicators stored in a chart settings document.
 * Entries that do not read are dropped; unknown definition ids are kept,
 * because a newer build may have saved them. The first entry wins for a
 * repeated instance id, since a chart can only attach one instance per id.
 */
export function readSavedIndicators(raw: unknown): readonly SavedIndicator[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }

  const indicators: SavedIndicator[] = [];
  const seenInstanceIds = new Set<string>();

  for (const entry of raw) {
    const indicator = readSavedIndicator(entry);
    if (indicator === undefined) {
      continue;
    }
    if (seenInstanceIds.has(indicator.instanceId)) {
      continue;
    }
    seenInstanceIds.add(indicator.instanceId);
    indicators.push(indicator);
  }

  return indicators;
}

/**
 * True when both lists hold the same indicators, in the same order, the same settings, the same hidden state,
 * the same timeframes they show on, the same pane heights, the same height in the price pane's paint order and the
 * same side of the price bars.
 */
export function sameSavedIndicators(left: readonly SavedIndicator[], right: readonly SavedIndicator[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((indicator, index) => sameSavedIndicator(indicator, right[index]));
}

function readSavedIndicator(raw: unknown): SavedIndicator | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }

  const instanceId = raw.instanceId;
  const definitionId = raw.definitionId;
  if (!isNonEmptyString(instanceId) || !isNonEmptyString(definitionId)) {
    return undefined;
  }

  return {
    instanceId,
    definitionId,
    settings: readSettingValues(raw.settings),
    ...hiddenFlag(raw.hidden),
    ...timeframeVisibilityField(raw.timeframeVisibility),
    ...paneHeightField(raw.paneHeight),
    ...belowBarsFlag(raw.belowBars),
    ...zOrderField(raw.zOrder, raw.belowBars === true),
  };
}

/** The `hidden` flag as a spreadable field, so a shown indicator carries no `hidden` key at all. */
function hiddenFlag(raw: unknown): { hidden?: true } {
  return raw === true ? { hidden: true } : {};
}

/** The `belowBars` flag as a spreadable field, so an indicator over the candles carries no key at all. */
function belowBarsFlag(raw: unknown): Pick<SavedIndicator, 'belowBars'> {
  return raw === true ? { belowBars: true } : {};
}

/**
 * The height the indicator paints at in the price pane's shared order as a spreadable field. A height the store
 * does not accept, and one whose sign contradicts the side of the bars the entry stores, keep no key: the entry
 * then keeps the place its list position and its side of the bars give it.
 */
function zOrderField(raw: unknown, underBars: boolean): Pick<SavedIndicator, 'zOrder'> {
  return isStoredZOrder(raw) && raw < 0 === underBars ? { zOrder: raw } : {};
}

/**
 * The timeframes the indicator shows on as a spreadable field. Showing on every timeframe stores no key at all,
 * which is also what a missing or an unreadable value reads as.
 */
export function timeframeVisibilityField(raw: unknown): Pick<SavedIndicator, 'timeframeVisibility'> {
  const timeframeVisibility = readTimeframeVisibility(raw);
  return sameTimeframeVisibility(timeframeVisibility, DEFAULT_TIMEFRAME_VISIBILITY) ? {} : { timeframeVisibility };
}

/**
 * The height of the indicator's own pane as a spreadable field. A height that is not a positive number, and one
 * the indicator never had, store no key: both keep the pane at its default height.
 */
export function paneHeightField(raw: unknown): Pick<SavedIndicator, 'paneHeight'> {
  return isPaneHeight(raw) ? { paneHeight: raw } : {};
}

/** Whether the indicator paints under the price bars, the side of the bars row its object tree row stands on. */
export function paintsUnderBars(indicator: SavedIndicator): boolean {
  return indicator.belowBars === true;
}

function readSettingValues(raw: unknown): SettingValues {
  if (!isPlainRecord(raw)) {
    return {};
  }

  const settings: Record<string, SettingValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isSettingValue(value)) {
      settings[key] = value;
    }
  }

  return settings;
}

function isSettingValue(value: unknown): value is SettingValue {
  if (typeof value === 'boolean' || typeof value === 'string') {
    return true;
  }

  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/** A pane height the chart can restore: a finite stretch ratio above zero. */
function isPaneHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function sameSavedIndicator(left: SavedIndicator, right: SavedIndicator): boolean {
  return (
    left.instanceId === right.instanceId &&
    left.definitionId === right.definitionId &&
    left.hidden === right.hidden &&
    left.paneHeight === right.paneHeight &&
    left.zOrder === right.zOrder &&
    left.belowBars === right.belowBars &&
    sameTimeframeVisibility(
      left.timeframeVisibility ?? DEFAULT_TIMEFRAME_VISIBILITY,
      right.timeframeVisibility ?? DEFAULT_TIMEFRAME_VISIBILITY,
    ) &&
    sameSettingValues(left.settings, right.settings)
  );
}

function sameSettingValues(left: SettingValues, right: SettingValues): boolean {
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) {
    return false;
  }

  return leftKeys.every((key) => left[key] === right[key]);
}
