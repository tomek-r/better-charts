import { RailControlIcon } from '../rail/RailControlIcon';
import type { RailMenuProps } from '../rail/RailMenuEntry';
import { RailModeSwitch, type RailModeOption } from '../rail/RailModeSwitch';
import { isLockModeActive, useLock, type LockMode } from './lockSettings';

/** The rail's id for the lock's entry, which the one-open-menu state keys on and its wrapper goes by. */
export const LOCK_RAIL_ID = 'lock';

/** The rail entry's name, which its menu goes by too. */
const LOCK_LABEL = 'Lock';

/** The locks the menu offers, in the order it lists them. */
const LOCK_OPTIONS: readonly RailModeOption<LockMode>[] = [
  { mode: 'drawings', turnOn: 'Lock drawings', turnOff: 'Unlock drawings' },
  { mode: 'indicators', turnOn: 'Lock indicators', turnOff: 'Unlock indicators' },
  { mode: 'all', turnOn: 'Lock all', turnOff: 'Unlock all' },
];

/**
 * The lock's rail entry: the head switches the lock its mode names on or off, and the arrow tab beside it
 * opens the menu of the three locks. The lock is no drawing tool, so pressing any of it leaves the active
 * tool where it was.
 */
export function LockRailControl(props: RailMenuProps) {
  const lock = useLock();
  const active = isLockModeActive(lock);
  const icon = <RailControlIcon name={active ? 'lock-closed' : 'lock-open'} />;
  return (
    <RailModeSwitch
      railId={LOCK_RAIL_ID}
      label={LOCK_LABEL}
      options={LOCK_OPTIONS}
      mode={lock.mode}
      active={active}
      icon={icon}
      onToggle={lock.toggle}
      onChooseMode={lock.chooseMode}
      rail={props}
    />
  );
}
