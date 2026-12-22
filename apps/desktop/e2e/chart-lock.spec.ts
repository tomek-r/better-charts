import { expect, test } from '@playwright/test';
import {
  DEFAULT_LOCK_SETTINGS,
  LOCK_SETTINGS_KEY,
  createLockStore,
  isLockModeActive,
  loadLockSettings,
  type LockMode,
  type LockSettings,
  type LockSettingsState,
} from '../src/features/tools/lock/lockSettings';

/** A memory storage for one test; `seed` is written under the lock settings key before the first read. */
function lockStorage(seed?: unknown): Pick<Storage, 'getItem' | 'setItem'> {
  const entries: Array<[string, string]> = seed === undefined ? [] : [[LOCK_SETTINGS_KEY, JSON.stringify(seed)]];
  return {
    getItem: (key) => entries.find(([storedKey]) => storedKey === key)?.[1] ?? null,
    setItem: (key, value) => {
      const index = entries.findIndex(([storedKey]) => storedKey === key);
      if (index >= 0) {
        entries[index] = [key, value];
      } else {
        entries.push([key, value]);
      }
    },
  };
}

test('the lock starts on mode all with both locks off', () => {
  expect(DEFAULT_LOCK_SETTINGS).toEqual({ mode: 'all', drawingsLocked: false, indicatorsLocked: false });
  expect(loadLockSettings(lockStorage())).toEqual(DEFAULT_LOCK_SETTINGS);
});

test('each malformed lock field falls back to its own default', () => {
  const withMalformedMode = lockStorage({ mode: 'everything', drawingsLocked: true, indicatorsLocked: true });
  expect(loadLockSettings(withMalformedMode)).toEqual({
    mode: 'all',
    drawingsLocked: true,
    indicatorsLocked: true,
  });

  const withMalformedSwitches = lockStorage({ mode: 'drawings', drawingsLocked: 'yes', indicatorsLocked: 1 });
  expect(loadLockSettings(withMalformedSwitches)).toEqual({
    mode: 'drawings',
    drawingsLocked: false,
    indicatorsLocked: false,
  });
});

test('lock settings that cannot be read back read as the defaults', () => {
  const unreadable = lockStorage();
  unreadable.setItem(LOCK_SETTINGS_KEY, '{');
  expect(loadLockSettings(unreadable)).toEqual(DEFAULT_LOCK_SETTINGS);
});

/** One mode switch: the switches in force before it, and the switches it leaves on. */
interface ModeSwitchCase {
  readonly mode: LockMode;
  readonly before: Pick<LockSettings, 'drawingsLocked' | 'indicatorsLocked'>;
  readonly after: Pick<LockSettings, 'drawingsLocked' | 'indicatorsLocked'>;
}

/**
 * Every switch combination under every mode: mode all turns both off when both were on and both on otherwise;
 * a chosen mode turns its own lock on when it was off or both were on, and turns the other lock off.
 */
const MODE_SWITCH_CASES: readonly ModeSwitchCase[] = [
  {
    mode: 'all',
    before: { drawingsLocked: false, indicatorsLocked: false },
    after: { drawingsLocked: true, indicatorsLocked: true },
  },
  {
    mode: 'all',
    before: { drawingsLocked: false, indicatorsLocked: true },
    after: { drawingsLocked: true, indicatorsLocked: true },
  },
  {
    mode: 'all',
    before: { drawingsLocked: true, indicatorsLocked: false },
    after: { drawingsLocked: true, indicatorsLocked: true },
  },
  {
    mode: 'all',
    before: { drawingsLocked: true, indicatorsLocked: true },
    after: { drawingsLocked: false, indicatorsLocked: false },
  },
  {
    mode: 'drawings',
    before: { drawingsLocked: false, indicatorsLocked: false },
    after: { drawingsLocked: true, indicatorsLocked: false },
  },
  {
    mode: 'drawings',
    before: { drawingsLocked: false, indicatorsLocked: true },
    after: { drawingsLocked: true, indicatorsLocked: false },
  },
  {
    mode: 'drawings',
    before: { drawingsLocked: true, indicatorsLocked: false },
    after: { drawingsLocked: false, indicatorsLocked: false },
  },
  {
    mode: 'drawings',
    before: { drawingsLocked: true, indicatorsLocked: true },
    after: { drawingsLocked: true, indicatorsLocked: false },
  },
  {
    mode: 'indicators',
    before: { drawingsLocked: false, indicatorsLocked: false },
    after: { drawingsLocked: false, indicatorsLocked: true },
  },
  {
    mode: 'indicators',
    before: { drawingsLocked: false, indicatorsLocked: true },
    after: { drawingsLocked: false, indicatorsLocked: false },
  },
  {
    mode: 'indicators',
    before: { drawingsLocked: true, indicatorsLocked: false },
    after: { drawingsLocked: false, indicatorsLocked: true },
  },
  {
    mode: 'indicators',
    before: { drawingsLocked: true, indicatorsLocked: true },
    after: { drawingsLocked: false, indicatorsLocked: true },
  },
];

/** A mode other than `mode`, so choosing `mode` also proves the stored mode is replaced. */
function otherMode(mode: LockMode): LockMode {
  return mode === 'all' ? 'drawings' : 'all';
}

/** One case of `MODE_SWITCH_CASES`, on a store whose settings were saved under `storedMode`. */
interface ModeSwitchRun {
  readonly transition: ModeSwitchCase;
  readonly storedMode: LockMode;
}

/** The command one test under way uses to switch the lock. */
type SwitchCommand = (lockState: LockSettingsState) => void;

/**
 * Runs one case's switch on a store saved under the run's mode with the case's own switches, then checks
 * that both the store and the settings it saved end on the mode and the switches the case expects.
 */
function expectSwitchedTo({ transition, storedMode }: ModeSwitchRun, switchLock: SwitchCommand): void {
  const storage = lockStorage({ mode: storedMode, ...transition.before });
  const store = createLockStore(storage);
  switchLock(store.getState());

  const expected = { mode: transition.mode, ...transition.after };
  expect(store.getState()).toMatchObject(expected);
  expect(loadLockSettings(storage)).toEqual(expected);
}

test('choosing a mode stores it and switches the locks as that mode asks', () => {
  for (const transition of MODE_SWITCH_CASES) {
    const run: ModeSwitchRun = { transition, storedMode: otherMode(transition.mode) };
    expectSwitchedTo(run, (lockState) => lockState.chooseMode(transition.mode));
  }
});

test('toggling switches the stored mode as choosing it again would', () => {
  for (const transition of MODE_SWITCH_CASES) {
    const run: ModeSwitchRun = { transition, storedMode: transition.mode };
    expectSwitchedTo(run, (lockState) => lockState.toggle());
  }
});

test('releasing the drawings lock switches only the drawings lock off', () => {
  const storage = lockStorage({ mode: 'all', drawingsLocked: true, indicatorsLocked: true });
  const store = createLockStore(storage);

  store.getState().releaseDrawings();

  const expected = { mode: 'all', drawingsLocked: false, indicatorsLocked: true };
  expect(store.getState()).toMatchObject(expected);
  expect(loadLockSettings(storage)).toEqual(expected);
});

test('the stored mode is active only when the locks it names are on', () => {
  expect(isLockModeActive({ mode: 'all', drawingsLocked: true, indicatorsLocked: true })).toBe(true);
  expect(isLockModeActive({ mode: 'all', drawingsLocked: true, indicatorsLocked: false })).toBe(false);
  expect(isLockModeActive({ mode: 'all', drawingsLocked: false, indicatorsLocked: true })).toBe(false);
  expect(isLockModeActive({ mode: 'all', drawingsLocked: false, indicatorsLocked: false })).toBe(false);
  expect(isLockModeActive({ mode: 'drawings', drawingsLocked: true, indicatorsLocked: false })).toBe(true);
  expect(isLockModeActive({ mode: 'drawings', drawingsLocked: false, indicatorsLocked: true })).toBe(false);
  expect(isLockModeActive({ mode: 'indicators', drawingsLocked: false, indicatorsLocked: true })).toBe(true);
  expect(isLockModeActive({ mode: 'indicators', drawingsLocked: true, indicatorsLocked: false })).toBe(false);
});

test('a reload reads back the lock settings that were saved', () => {
  const storage = lockStorage();
  const store = createLockStore(storage);
  store.getState().chooseMode('all');
  store.getState().releaseDrawings();

  const reopened = createLockStore(storage);
  const saved = { mode: 'all', drawingsLocked: false, indicatorsLocked: true };
  expect(reopened.getState()).toMatchObject(saved);
  expect(loadLockSettings(storage)).toEqual(saved);
});
