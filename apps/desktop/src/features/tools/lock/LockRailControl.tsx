import { LockClosedIcon, LockOpenIcon } from '../../../shared/ui/icons/drawingActionIcons';
import { RailMenuEntry, type RailMenuProps } from '../rail/RailMenuEntry';
import { isLockModeActive, useLock, type LockMode } from './lockSettings';

/** The rail's id for the lock's entry, which the one-open-menu state keys on and its wrapper goes by. */
export const LOCK_RAIL_ID = 'lock';

/** The rail entry's name, which its menu goes by too. */
const LOCK_LABEL = 'Lock';

/** The class every rail head draws its icon with. */
const HEAD_ICON_CLASS = 'drawing-tool-icon';

/** The locks the menu offers, in the order it lists them. */
const LOCK_MODES: readonly LockMode[] = ['drawings', 'indicators', 'all'];

/** What each lock is called as the menu's row, and as the head's tooltip while pressing it locks or unlocks. */
const MODE_ACTIONS: Record<LockMode, { readonly lock: string; readonly unlock: string }> = {
  drawings: { lock: 'Lock drawings', unlock: 'Unlock drawings' },
  indicators: { lock: 'Lock indicators', unlock: 'Unlock indicators' },
  all: { lock: 'Lock all', unlock: 'Unlock all' },
};

/** The action the head does next: it unlocks while the lock its mode names is on and locks while it is off. */
function headTitle(mode: LockMode, active: boolean): string {
  const actions = MODE_ACTIONS[mode];
  return active ? actions.unlock : actions.lock;
}

interface LockMenuProps {
  readonly mode: LockMode;
  readonly active: boolean;
  readonly onChooseMode: (mode: LockMode) => void;
}

/** The lock's menu: the three locks it holds, each of them a mode the head switches. */
function LockMenu({ mode, active, onChooseMode }: LockMenuProps) {
  return (
    <div className="tool-flyout" role="menu" aria-label={LOCK_LABEL}>
      {LOCK_MODES.map((option) => {
        // A row is checked while its lock is the one on: with the lock off, none of the three holds.
        const checked = active && option === mode;
        return (
          <button
            key={option}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            className={`tool-flyout-row${checked ? ' selected' : ''}`}
            onClick={() => onChooseMode(option)}
          >
            <span className="tool-flyout-label">{MODE_ACTIONS[option].lock}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The lock's rail entry: the head switches the lock its mode names on or off, and the arrow tab beside it
 * opens the menu of the three locks. The lock is no drawing tool, so pressing any of it leaves the active
 * tool where it was.
 */
export function LockRailControl({ menuOpen, onCloseMenu, ...rail }: RailMenuProps) {
  const lock = useLock();
  const active = isLockModeActive(lock);
  /** Choosing a row asks for that lock, so the menu's work is done and it closes. */
  const pickMode = (chosen: LockMode) => {
    lock.chooseMode(chosen);
    onCloseMenu();
  };
  return (
    <RailMenuEntry
      groupId={LOCK_RAIL_ID}
      menuOpen={menuOpen}
      head={{
        label: LOCK_LABEL,
        title: headTitle(lock.mode, active),
        icon: active ? <LockClosedIcon className={HEAD_ICON_CLASS} /> : <LockOpenIcon className={HEAD_ICON_CLASS} />,
        active,
        kind: 'switch',
        onPress: lock.toggle,
      }}
      {...rail}
    >
      <LockMenu mode={lock.mode} active={active} onChooseMode={pickMode} />
    </RailMenuEntry>
  );
}
