import { expect, test } from '@playwright/test';
import {
  readSavedIndicators,
  sameSavedIndicators,
  type SavedIndicator,
} from '../src/features/chart/chartSettings/savedIndicators';
import {
  DEFAULT_TIMEFRAME_VISIBILITY,
  type DrawingTimeframeVisibility,
} from '../src/features/chart/engine/drawings/timeframeVisibility';
import { indicatorPaintOrder, pricePaneIndicatorZOrders } from '../src/features/indicators/indicatorPaintOrder';
import { indicatorsShownOn } from '../src/features/indicators/indicatorsOnTimeframe';
import {
  withIndicatorHidden,
  withIndicatorMoved,
  withIndicatorPaneHeights,
  withIndicatorSettings,
  withIndicatorZOrders,
  withPricePaneOrder,
  withoutIndicator,
} from '../src/features/indicators/savedIndicatorEdits';
import { objectTreeIndicatorPanes } from '../src/features/object-tree/objectTreeIndicatorEntries';

/**
 * The edits the object tree makes to the chart's saved indicators, the timeframes an indicator is attached
 * on, and the question of which saved indicators earn a row and in which pane group. All of them are pure,
 * so these cases run without a browser.
 */

/** Two saved indicators of the same plugin, so an edit can be checked against its untouched neighbour. */
const SAVED_SMA_9: SavedIndicator = { instanceId: 'sma-1', definitionId: 'sma', settings: { length: 9 } };
const SAVED_SMA_21: SavedIndicator = { instanceId: 'sma-2', definitionId: 'sma', settings: { length: 21 } };

/** A saved indicator whose definition the registry does not know, so the tree cannot name it. */
const SAVED_UNREGISTERED: SavedIndicator = { instanceId: 'ghost-1', definitionId: 'not-registered', settings: {} };

/** A saved indicator that draws in a pane of its own, which the tree lists in a group of its own. */
const SAVED_RSI: SavedIndicator = { instanceId: 'rsi-1', definitionId: 'rsi', settings: { length: 14 } };

/** The minutes range the seeded chart opens on (M5), so an indicator limited away from it draws nowhere there. */
const OFF_MINUTES: DrawingTimeframeVisibility = {
  ...DEFAULT_TIMEFRAME_VISIBILITY,
  minutes: { shown: false, from: 1, to: 30 },
};

/** The same saved moving average, limited to the timeframes this chart's minutes range excludes. */
const SAVED_LIMITED_SMA_9: SavedIndicator = { ...SAVED_SMA_9, timeframeVisibility: OFF_MINUTES };

/** The own-pane indicator the height cases resize, hidden and limited, so an edit has to keep more than its id. */
const SAVED_LIMITED_RSI: SavedIndicator = { ...SAVED_RSI, hidden: true, timeframeVisibility: OFF_MINUTES };

/** A height the user dragged the RSI's pane to, relative to the price pane. */
const DRAGGED_RSI_PANE_HEIGHT = 0.4;

test('hiding marks only its own entry, and showing takes the key away again', () => {
  const hidden = withIndicatorHidden([SAVED_SMA_9, SAVED_SMA_21], SAVED_SMA_9.instanceId, true);

  expect(hidden).toEqual([{ ...SAVED_SMA_9, hidden: true }, SAVED_SMA_21]);

  const [shown] = withIndicatorHidden(hidden, SAVED_SMA_9.instanceId, false);

  expect(shown !== undefined && 'hidden' in shown).toBe(false);
  expect(shown).toEqual(SAVED_SMA_9);
});

test('showing a hidden entry keeps the timeframes it shows on', () => {
  const [shown] = withIndicatorHidden([{ ...SAVED_LIMITED_SMA_9, hidden: true }], SAVED_SMA_9.instanceId, false);

  expect(shown !== undefined && 'hidden' in shown).toBe(false);
  expect(shown).toEqual(SAVED_LIMITED_SMA_9);
});

test('new settings replace only those of their own entry', () => {
  const edited = withIndicatorSettings([SAVED_SMA_9, SAVED_SMA_21], SAVED_SMA_21.instanceId, { length: 50 });

  expect(edited).toEqual([SAVED_SMA_9, { ...SAVED_SMA_21, settings: { length: 50 } }]);
});

test('new settings carry a named visibility, and every timeframe takes the key away', () => {
  const limited = withIndicatorSettings([SAVED_SMA_9], SAVED_SMA_9.instanceId, { length: 9 }, OFF_MINUTES);

  expect(limited).toEqual([SAVED_LIMITED_SMA_9]);

  const [unlimited] = withIndicatorSettings(
    limited,
    SAVED_SMA_9.instanceId,
    { length: 9 },
    DEFAULT_TIMEFRAME_VISIBILITY,
  );

  expect(unlimited !== undefined && 'timeframeVisibility' in unlimited).toBe(false);
  expect(unlimited).toEqual(SAVED_SMA_9);
});

test('new settings without a visibility keep the one the entry stores', () => {
  const edited = withIndicatorSettings([SAVED_LIMITED_SMA_9], SAVED_SMA_9.instanceId, { length: 50 });

  expect(edited).toEqual([{ ...SAVED_LIMITED_SMA_9, settings: { length: 50 } }]);
});

test('removing drops only its own entry', () => {
  const remaining = withoutIndicator([SAVED_SMA_9, SAVED_SMA_21], SAVED_SMA_9.instanceId);

  expect(remaining).toEqual([SAVED_SMA_21]);
});

test('moving an indicator takes the place another holds and leaves every other entry in order', () => {
  const moved = withIndicatorMoved(
    [SAVED_SMA_9, SAVED_RSI, SAVED_SMA_21],
    SAVED_SMA_9.instanceId,
    SAVED_SMA_21.instanceId,
  );

  expect(moved.map((entry) => entry.instanceId)).toEqual([
    SAVED_RSI.instanceId,
    SAVED_SMA_21.instanceId,
    SAVED_SMA_9.instanceId,
  ]);
});

test('moving an indicator the list does not hold leaves the order as it was', () => {
  const unchanged = withIndicatorMoved([SAVED_SMA_9, SAVED_SMA_21], 'ghost-2', SAVED_SMA_21.instanceId);

  expect(unchanged).toEqual([SAVED_SMA_9, SAVED_SMA_21]);
});

test('a dragged pane height lands on its own entry and keeps everything else it stores', () => {
  const resized = withIndicatorPaneHeights(
    [SAVED_LIMITED_RSI, SAVED_SMA_9],
    [{ instanceId: SAVED_RSI.instanceId, paneHeight: DRAGGED_RSI_PANE_HEIGHT }],
  );

  expect(resized).toEqual([{ ...SAVED_LIMITED_RSI, paneHeight: DRAGGED_RSI_PANE_HEIGHT }, SAVED_SMA_9]);
});

test('a price-pane order takes its entries in the rows order and flags the ones under the bars', () => {
  const ordered = withPricePaneOrder([SAVED_SMA_9, SAVED_SMA_21], ['sma-2', 'sma-1'], 1);

  expect(ordered).toEqual([SAVED_SMA_21, { ...SAVED_SMA_9, belowBars: true }]);
});

test('a price-pane order flags every entry under the bars and leaves the panes below theirs', () => {
  const ordered = withPricePaneOrder([SAVED_SMA_9, SAVED_RSI], ['sma-1'], 0);

  expect(ordered).toEqual([{ ...SAVED_SMA_9, belowBars: true }, SAVED_RSI]);
});

test('a price-pane order that names no saved entry leaves every entry where it is', () => {
  expect(withPricePaneOrder([SAVED_SMA_9], ['ghost-2'], 0)).toEqual([SAVED_SMA_9]);
});

test('a price-pane order drops the height an entry stored, since its new place decides where it paints', () => {
  const stored: SavedIndicator = { ...SAVED_SMA_9, zOrder: 300 };

  expect(withPricePaneOrder([stored], ['sma-1'], 1)).toEqual([SAVED_SMA_9]);
  expect(withPricePaneOrder([stored], ['sma-1'], 0)).toEqual([{ ...SAVED_SMA_9, belowBars: true }]);
});

test('named heights land on their own entries, on the side of the bars their sign names', () => {
  const heights = new Map([
    [SAVED_SMA_9.instanceId, -5],
    [SAVED_SMA_21.instanceId, 9],
    [SAVED_RSI.instanceId, 0],
  ]);

  const placed = withIndicatorZOrders([SAVED_SMA_9, { ...SAVED_SMA_21, belowBars: true }, SAVED_RSI], heights);

  expect(placed).toEqual([{ ...SAVED_SMA_9, zOrder: -5, belowBars: true }, { ...SAVED_SMA_21, zOrder: 9 }, SAVED_RSI]);
});

test('sameSavedIndicators tells two entries apart by their side of the price bars', () => {
  const underBars: SavedIndicator = { ...SAVED_SMA_9, belowBars: true };

  expect(sameSavedIndicators([SAVED_SMA_9], [underBars])).toBe(false);
  expect(sameSavedIndicators([underBars], [underBars])).toBe(true);
});

test('readSavedIndicators keeps a limited visibility and drops a default or unreadable one', () => {
  const read = readSavedIndicators([
    { instanceId: 'a', definitionId: 'sma', settings: {}, timeframeVisibility: OFF_MINUTES },
    { instanceId: 'b', definitionId: 'sma', settings: {}, timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY },
    { instanceId: 'c', definitionId: 'sma', settings: {}, timeframeVisibility: 'minutes' },
  ]);

  expect(read?.map((entry) => entry.instanceId)).toEqual(['a', 'b', 'c']);
  expect(read?.[0]?.timeframeVisibility).toEqual(OFF_MINUTES);
  // The default and an unreadable value both read as every timeframe, which stores no key at all.
  expect(read?.slice(1).some((entry) => 'timeframeVisibility' in entry)).toBe(false);
});

test('sameSavedIndicators tells two entries apart by the timeframes they show on', () => {
  expect(sameSavedIndicators([SAVED_SMA_9], [SAVED_LIMITED_SMA_9])).toBe(false);
  expect(sameSavedIndicators([SAVED_LIMITED_SMA_9], [SAVED_LIMITED_SMA_9])).toBe(true);
});

test('readSavedIndicators keeps a height the store accepts on its own side of the bars and drops the rest', () => {
  const read = readSavedIndicators([
    { instanceId: 'over', definitionId: 'sma', settings: {}, zOrder: 300 },
    { instanceId: 'under', definitionId: 'sma', settings: {}, belowBars: true, zOrder: -40 },
    { instanceId: 'at-the-bars', definitionId: 'sma', settings: {}, zOrder: 0 },
    { instanceId: 'fractional', definitionId: 'sma', settings: {}, zOrder: 2.5 },
    { instanceId: 'too-far', definitionId: 'sma', settings: {}, zOrder: 1_000_001 },
    { instanceId: 'a-string', definitionId: 'sma', settings: {}, zOrder: '7' },
    { instanceId: 'contradiction', definitionId: 'sma', settings: {}, belowBars: true, zOrder: 300 },
  ]);

  expect(read?.slice(0, 2).map((entry) => entry.zOrder)).toEqual([300, -40]);
  expect(read?.[1]?.belowBars).toBe(true);
  // A height that does not read keeps no key at all, so the entry keeps the place its list position gives it.
  expect(read?.slice(2).some((entry) => 'zOrder' in entry)).toBe(false);
});

test('sameSavedIndicators tells two entries apart by the height of their pane', () => {
  const resized: SavedIndicator = { ...SAVED_RSI, paneHeight: DRAGGED_RSI_PANE_HEIGHT };

  expect(sameSavedIndicators([SAVED_RSI], [resized])).toBe(false);
  expect(sameSavedIndicators([resized], [resized])).toBe(true);
});

test('sameSavedIndicators tells two entries apart by their height in the price pane', () => {
  const high: SavedIndicator = { ...SAVED_SMA_9, belowBars: true, zOrder: -300 };
  const low: SavedIndicator = { ...SAVED_SMA_9, belowBars: true, zOrder: -700 };

  expect(sameSavedIndicators([high], [low])).toBe(false);
  expect(sameSavedIndicators([high], [high])).toBe(true);
});

test('an indicator limited away from a timeframe is attached only on the other ones', () => {
  const saved = [SAVED_LIMITED_SMA_9, SAVED_SMA_21];

  expect(indicatorsShownOn(saved, 'M5')).toEqual([SAVED_SMA_21]);
  expect(indicatorsShownOn(saved, 'H1')).toEqual(saved);
  expect(indicatorsShownOn(saved, undefined)).toEqual(saved);
});

test('the tree lists a registered price-pane indicator and drops an unknown definition', () => {
  const { pricePane, ownPanes } = objectTreeIndicatorPanes([SAVED_SMA_9, SAVED_UNREGISTERED]);

  expect(pricePane).toHaveLength(1);
  expect(pricePane[0]?.saved.definitionId).toBe('sma');
  expect(pricePane[0]?.plugin.pane).toBe('overlay');
  expect(ownPanes).toEqual([]);
});

test('the tree puts a saved own-pane indicator in a pane of its own and keeps the price-pane one', () => {
  const { pricePane, ownPanes } = objectTreeIndicatorPanes([SAVED_RSI, SAVED_SMA_9]);

  expect(pricePane.map((entry) => entry.saved.definitionId)).toEqual(['sma']);
  expect(ownPanes.map((entry) => entry.saved.definitionId)).toEqual(['rsi']);
});

test('a price-pane height comes from the list position until the entry stores one of its own', () => {
  const heights = pricePaneIndicatorZOrders([SAVED_SMA_9, SAVED_SMA_21]);

  expect(heights.get(SAVED_SMA_9.instanceId)).toBe(683);
  expect(heights.get(SAVED_SMA_21.instanceId)).toBe(341);
});

test('a stored height wins over the list position and leaves its neighbour on its legacy height', () => {
  const heights = pricePaneIndicatorZOrders([{ ...SAVED_SMA_9, zOrder: 5000 }, SAVED_SMA_21]);

  expect(heights.get(SAVED_SMA_9.instanceId)).toBe(5000);
  expect(heights.get(SAVED_SMA_21.instanceId)).toBe(341);
});

test('the price pane heights its indicators where the saved heights put them, whatever order the list holds them in', () => {
  const heights = indicatorPaintOrder([
    { ...SAVED_SMA_9, zOrder: 10 },
    { ...SAVED_SMA_21, zOrder: 20 },
    { instanceId: 'sma-3', definitionId: 'sma', settings: {}, belowBars: true, zOrder: -3 },
    SAVED_RSI,
  ]);

  expect(heights).toEqual(
    new Map([
      ['sma-2', 20],
      ['sma-1', 10],
      ['sma-3', -3],
    ]),
  );
});

test('indicators without a stored height keep the height their list position and side of the bars gave them', () => {
  const heights = indicatorPaintOrder([SAVED_SMA_9, { ...SAVED_SMA_21, belowBars: true }]);

  expect(heights).toEqual(
    new Map([
      ['sma-1', 512],
      ['sma-2', -512],
    ]),
  );
});
