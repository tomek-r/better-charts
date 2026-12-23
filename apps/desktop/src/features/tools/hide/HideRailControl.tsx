import { useAppPlatform } from '../../settings/AppSettingsProvider';
import { controlAltShortcutLabel } from '../../../shared/ui/keyboard/shortcutKeys';
import { RailControlIcon } from '../rail/RailControlIcon';
import type { RailMenuProps } from '../rail/RailMenuEntry';
import { RailModeSwitch, type RailModeOption } from '../rail/RailModeSwitch';
import { isHideModeActive, useHide, type HideMode } from './hideSettings';
import { HIDE_SHORTCUT_KEY, useHideShortcut } from './useHideShortcut';

/** The rail's id for the hide's entry, which the one-open-menu state keys on and its wrapper goes by. */
export const HIDE_RAIL_ID = 'hide';

/** The rail entry's name, which its menu goes by too. */
const HIDE_LABEL = 'Hide';

/** The parts the menu offers, in the order it lists them. */
const HIDE_OPTIONS: readonly RailModeOption<HideMode>[] = [
  { mode: 'drawings', turnOn: 'Hide drawings', turnOff: 'Show drawings' },
  { mode: 'indicators', turnOn: 'Hide indicators', turnOff: 'Show indicators' },
  { mode: 'positions', turnOn: 'Hide positions and orders', turnOff: 'Show positions and orders' },
  { mode: 'all', turnOn: 'Hide all', turnOff: 'Show all' },
];

/**
 * The hide's rail entry: the head hides or shows the part its mode names, and the arrow tab beside it opens
 * the menu of the four parts. The hide is no drawing tool, so pressing any of it leaves the active tool
 * where it was. The head and the hide's keyboard shortcut do the same work.
 */
export function HideRailControl(props: RailMenuProps) {
  const hide = useHide();
  const macos = useAppPlatform() === 'macos';
  useHideShortcut(hide.toggle);
  const active = isHideModeActive(hide);
  const icon = <RailControlIcon name={active ? 'eye-crossed' : 'eye'} />;
  return (
    <RailModeSwitch
      railId={HIDE_RAIL_ID}
      label={HIDE_LABEL}
      options={HIDE_OPTIONS}
      mode={hide.mode}
      active={active}
      icon={icon}
      onToggle={hide.toggle}
      onChooseMode={hide.chooseMode}
      shortcut={controlAltShortcutLabel(HIDE_SHORTCUT_KEY, macos)}
      rail={props}
    />
  );
}
