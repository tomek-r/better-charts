import { MagnetIcon } from './MagnetIcon';
import { useMagnet } from './magnetSettings';
import { RAIL_CONTROL_ICON_SIZE_PX } from '../rail/RailControlIcon';
import { RailFlyout } from '../rail/RailFlyout';
import { RailMenuEntry, type RailMenuProps } from '../rail/RailMenuEntry';
import { MenuSwitch } from '../../../shared/ui/popup/MenuSwitch';
import type { MagnetMode } from '../../chart/engine/tools/magnet';

const ROW_ICON_SIZE_PX = 20;

/** The rail's id for the magnet's entry, which the one-open-menu state keys on and its wrapper goes by. */
export const MAGNET_RAIL_ID = 'magnet';

/** The rail entry's name, which its menu goes by too. */
const MAGNET_LABEL = 'Magnet';

/** The modes the menu offers, in the order it lists them. */
const MAGNET_MODES: readonly MagnetMode[] = ['weak', 'strong'];

/** What each mode is called, both as the head's tooltip and as the menu's row. */
const MODE_LABELS: Record<MagnetMode, string> = { weak: 'Weak magnet', strong: 'Strong magnet' };

const SNAP_LABEL = 'Snap to indicators';

interface MagnetMenuProps {
  readonly enabled: boolean;
  readonly mode: MagnetMode;
  readonly snapToIndicators: boolean;
  readonly onChooseMode: (mode: MagnetMode) => void;
  readonly onToggleSnap: () => void;
}

/** The magnet's menu: its two modes, then whether indicator plots offer prices. */
function MagnetMenu({ enabled, mode, snapToIndicators, onChooseMode, onToggleSnap }: MagnetMenuProps) {
  return (
    <RailFlyout label={MAGNET_LABEL}>
      {MAGNET_MODES.map((option) => {
        // A mode is the magnet's only while the magnet is on: off, neither of them holds the magnet.
        const checked = enabled && option === mode;
        return (
          <button
            key={option}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            className={`tool-flyout-row${checked ? ' selected' : ''}`}
            onClick={() => onChooseMode(option)}
          >
            <MagnetIcon mode={option} size={ROW_ICON_SIZE_PX} />
            <span className="tool-flyout-label">{MODE_LABELS[option]}</span>
          </button>
        );
      })}
      <div className="tool-flyout-divider" role="separator" />
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={snapToIndicators}
        disabled={!enabled}
        className="tool-flyout-row"
        onClick={onToggleSnap}
      >
        <span className="tool-flyout-label">{SNAP_LABEL}</span>
        <MenuSwitch />
      </button>
    </RailFlyout>
  );
}

/**
 * The magnet's rail entry: the head switches the magnet on or off, the arrow tab beside it opens the
 * menu of its modes and of indicator snapping. The magnet is no drawing tool, so pressing any of it
 * leaves the active tool where it was.
 */
export function MagnetRailControl({ menuOpen, onCloseMenu, ...rail }: RailMenuProps) {
  const { enabled, mode, snapToIndicators, setEnabled, chooseMode, setSnapToIndicators } = useMagnet();
  /** Choosing a mode asks for the magnet, so the menu's work is done and it closes. */
  const pickMode = (chosen: MagnetMode) => {
    chooseMode(chosen);
    onCloseMenu();
  };
  return (
    <RailMenuEntry
      groupId={MAGNET_RAIL_ID}
      menuOpen={menuOpen}
      head={{
        label: MAGNET_LABEL,
        title: MODE_LABELS[mode],
        icon: <MagnetIcon mode={mode} size={RAIL_CONTROL_ICON_SIZE_PX} />,
        active: enabled,
        kind: 'switch',
        onPress: () => setEnabled(!enabled),
      }}
      {...rail}
    >
      <MagnetMenu
        enabled={enabled}
        mode={mode}
        snapToIndicators={snapToIndicators}
        onChooseMode={pickMode}
        onToggleSnap={() => setSnapToIndicators(!snapToIndicators)}
      />
    </RailMenuEntry>
  );
}
