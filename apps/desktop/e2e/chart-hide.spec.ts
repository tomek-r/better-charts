import { expect, test } from '@playwright/test';
import {
  HIDE_SETTINGS_KEY,
  createHideStore,
  isHideModeActive,
  type HiddenParts,
  type HideMode,
  type HideStore,
} from '../src/features/tools/hide/hideSettings';
import { settingsStorage } from './helpers/settingsStorage';

/**
 * The hide store's rules, on a memory storage instead of a browser window: what a store starts with, how
 * every mode switch moves the three parts, and what a new store reads back.
 */

/** The modes the hide settings offer, in the order their parts appear. */
const HIDE_MODES: readonly HideMode[] = ['drawings', 'indicators', 'positions', 'all'];

/** Nothing hidden: what a store starts with and what it returns to when the chosen mode is switched off. */
const NOTHING_HIDDEN: HiddenParts = { drawingsHidden: false, indicatorsHidden: false, positionsHidden: false };

/** The parts each mode hides, which a store has hidden after choosing that mode from nothing hidden. */
const PARTS_HIDDEN_BY_MODE: Record<HideMode, HiddenParts> = {
  drawings: { drawingsHidden: true, indicatorsHidden: false, positionsHidden: false },
  indicators: { drawingsHidden: false, indicatorsHidden: true, positionsHidden: false },
  positions: { drawingsHidden: false, indicatorsHidden: false, positionsHidden: true },
  all: { drawingsHidden: true, indicatorsHidden: true, positionsHidden: true },
};

/** The three switches of a state, which the assertions compare: the mode and the commands stay out. */
function hiddenParts(state: HiddenParts): HiddenParts {
  const { drawingsHidden, indicatorsHidden, positionsHidden } = state;
  return { drawingsHidden, indicatorsHidden, positionsHidden };
}

/**
 * A store whose parts are hidden as one choice leaves them: nothing hidden for null, otherwise by choosing
 * that mode on a fresh store, which hides that mode's part alone or, for mode all, every part.
 */
function storeHiddenBy(hiddenBy: HideMode | null): HideStore {
  const store = createHideStore(settingsStorage(HIDE_SETTINGS_KEY));
  if (hiddenBy !== null) {
    store.getState().chooseMode(hiddenBy);
  }
  return store;
}

/** A fresh store's state: the default mode drawings, with nothing hidden. */
function expectDefaultHide(store: HideStore): void {
  expect(store.getState().mode).toBe('drawings');
  expect(hiddenParts(store.getState())).toEqual(NOTHING_HIDDEN);
}

/** One choice of a mode: the parts hidden before it, named by the choice that left them so, and after it. */
interface ModeChoice {
  readonly mode: HideMode;
  /** The choice that leaves the store hidden as the case starts; null when nothing is hidden yet. */
  readonly hiddenBy: HideMode | null;
  readonly after: HiddenParts;
}

/**
 * Every state a mode switch starts from: nothing hidden, the mode's own part hidden, a part the mode does not
 * name hidden, and every part hidden. Mode all names every part, so it starts only from nothing hidden, one
 * part hidden and every part hidden.
 *
 * Each expectation follows the rules in their order: choosing a mode hides its part and shows the others,
 * choosing it again while it is on shows it, and mode all hides or shows every part.
 */
const MODE_CHOICES: readonly ModeChoice[] = [
  { mode: 'drawings', hiddenBy: null, after: PARTS_HIDDEN_BY_MODE.drawings },
  { mode: 'drawings', hiddenBy: 'drawings', after: NOTHING_HIDDEN },
  { mode: 'drawings', hiddenBy: 'indicators', after: PARTS_HIDDEN_BY_MODE.drawings },
  { mode: 'drawings', hiddenBy: 'all', after: PARTS_HIDDEN_BY_MODE.drawings },
  { mode: 'indicators', hiddenBy: null, after: PARTS_HIDDEN_BY_MODE.indicators },
  { mode: 'indicators', hiddenBy: 'indicators', after: NOTHING_HIDDEN },
  { mode: 'indicators', hiddenBy: 'drawings', after: PARTS_HIDDEN_BY_MODE.indicators },
  { mode: 'indicators', hiddenBy: 'all', after: PARTS_HIDDEN_BY_MODE.indicators },
  { mode: 'positions', hiddenBy: null, after: PARTS_HIDDEN_BY_MODE.positions },
  { mode: 'positions', hiddenBy: 'positions', after: NOTHING_HIDDEN },
  { mode: 'positions', hiddenBy: 'drawings', after: PARTS_HIDDEN_BY_MODE.positions },
  { mode: 'positions', hiddenBy: 'all', after: PARTS_HIDDEN_BY_MODE.positions },
  { mode: 'all', hiddenBy: null, after: PARTS_HIDDEN_BY_MODE.all },
  { mode: 'all', hiddenBy: 'drawings', after: PARTS_HIDDEN_BY_MODE.all },
  { mode: 'all', hiddenBy: 'indicators', after: PARTS_HIDDEN_BY_MODE.all },
  { mode: 'all', hiddenBy: 'all', after: NOTHING_HIDDEN },
];

test('the hide starts on mode drawings with nothing hidden', () => {
  const store = createHideStore(settingsStorage(HIDE_SETTINGS_KEY));
  expectDefaultHide(store);
});

test('a malformed stored mode falls back to the default', () => {
  const store = createHideStore(settingsStorage(HIDE_SETTINGS_KEY, { mode: 'everything' }));
  expect(store.getState().mode).toBe('drawings');
});

test('hide settings that cannot be read back read as the defaults', () => {
  const storage = settingsStorage(HIDE_SETTINGS_KEY);
  storage.setItem(HIDE_SETTINGS_KEY, '{');
  const store = createHideStore(storage);
  expectDefaultHide(store);
});

test('choosing a mode hides its part and shows the others, and choosing it again shows it', () => {
  for (const choice of MODE_CHOICES) {
    const store = storeHiddenBy(choice.hiddenBy);

    store.getState().chooseMode(choice.mode);

    expect(hiddenParts(store.getState())).toEqual(choice.after);
    expect(store.getState().mode).toBe(choice.mode);
  }
});

test('toggling switches the remembered mode as choosing it again does', () => {
  for (const mode of HIDE_MODES) {
    const toggled = createHideStore(settingsStorage(HIDE_SETTINGS_KEY, { mode }));
    const chosen = createHideStore(settingsStorage(HIDE_SETTINGS_KEY, { mode }));

    toggled.getState().toggle();
    chosen.getState().chooseMode(mode);

    expect(hiddenParts(toggled.getState())).toEqual(PARTS_HIDDEN_BY_MODE[mode]);
    expect(hiddenParts(toggled.getState())).toEqual(hiddenParts(chosen.getState()));
    expect(toggled.getState().mode).toBe(mode);

    toggled.getState().toggle();

    expect(hiddenParts(toggled.getState())).toEqual(NOTHING_HIDDEN);
    expect(toggled.getState().mode).toBe(mode);
  }
});

test('a new drawing shows every part when the drawings were hidden', () => {
  const store = storeHiddenBy('all');

  store.getState().showAllForNewDrawing();

  expect(hiddenParts(store.getState())).toEqual(NOTHING_HIDDEN);
  expect(store.getState().mode).toBe('all');
});

test('a new drawing leaves the indicators or the positions hidden when only they were', () => {
  for (const mode of ['indicators', 'positions'] as const) {
    const store = storeHiddenBy(mode);

    store.getState().showAllForNewDrawing();

    expect(hiddenParts(store.getState())).toEqual(PARTS_HIDDEN_BY_MODE[mode]);
  }
});

test('a new store reads back the mode and starts with every part shown', () => {
  const storage = settingsStorage(HIDE_SETTINGS_KEY);
  const store = createHideStore(storage);
  store.getState().chooseMode('all');

  const reopened = createHideStore(storage);

  expect(reopened.getState().mode).toBe('all');
  expect(hiddenParts(reopened.getState())).toEqual(NOTHING_HIDDEN);
});

test('the stored mode is active only while the parts it names are hidden', () => {
  expect(isHideModeActive({ mode: 'all', ...PARTS_HIDDEN_BY_MODE.all })).toBe(true);
  expect(isHideModeActive({ mode: 'all', ...PARTS_HIDDEN_BY_MODE.drawings })).toBe(false);
  expect(isHideModeActive({ mode: 'all', ...NOTHING_HIDDEN })).toBe(false);
  expect(isHideModeActive({ mode: 'drawings', ...PARTS_HIDDEN_BY_MODE.drawings })).toBe(true);
  expect(isHideModeActive({ mode: 'drawings', ...PARTS_HIDDEN_BY_MODE.positions })).toBe(false);
  expect(isHideModeActive({ mode: 'drawings', ...NOTHING_HIDDEN })).toBe(false);
  expect(isHideModeActive({ mode: 'indicators', ...PARTS_HIDDEN_BY_MODE.indicators })).toBe(true);
  expect(isHideModeActive({ mode: 'indicators', ...PARTS_HIDDEN_BY_MODE.drawings })).toBe(false);
  expect(isHideModeActive({ mode: 'indicators', ...NOTHING_HIDDEN })).toBe(false);
  expect(isHideModeActive({ mode: 'positions', ...PARTS_HIDDEN_BY_MODE.positions })).toBe(true);
  expect(isHideModeActive({ mode: 'positions', ...PARTS_HIDDEN_BY_MODE.drawings })).toBe(false);
  expect(isHideModeActive({ mode: 'positions', ...NOTHING_HIDDEN })).toBe(false);
});
