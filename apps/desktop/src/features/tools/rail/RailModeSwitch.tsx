import type { ReactNode } from 'react';
import { RailFlyout } from './RailFlyout';
import { RailMenuEntry, type RailMenuProps } from './RailMenuEntry';

/**
 * One mode a rail switch offers: the menu's row reads `turnOn`, and the head's tooltip reads `turnOn` while
 * the switch is off and `turnOff` while it is on.
 */
export interface RailModeOption<Mode extends string> {
  readonly mode: Mode;
  readonly turnOn: string;
  readonly turnOff: string;
}

/** A tooltip that ends with the keys the switch answers to, in parentheses, where it has a shortcut. */
function withShortcutKeys(title: string, shortcut: string | undefined): string {
  if (shortcut === undefined) {
    return title;
  }
  return `${title} (${shortcut})`;
}

/**
 * The head's tooltip: the option of the current mode names what pressing the head does next, and a switch
 * with a shortcut names the keys in parentheses after it.
 */
function headTitle<Mode extends string>(
  options: readonly RailModeOption<Mode>[],
  mode: Mode,
  active: boolean,
  label: string,
  shortcut: string | undefined,
): string {
  const option = options.find((candidate) => candidate.mode === mode);
  if (option === undefined) {
    return withShortcutKeys(label, shortcut);
  }
  return withShortcutKeys(active ? option.turnOff : option.turnOn, shortcut);
}

interface ModeMenuProps<Mode extends string> {
  readonly label: string;
  readonly options: readonly RailModeOption<Mode>[];
  readonly mode: Mode;
  readonly active: boolean;
  readonly onChooseMode: (mode: Mode) => void;
}

/** The switch's menu: one row per mode, checked while that mode is the one the switch shows and it is on. */
function ModeMenu<Mode extends string>({ label, options, mode, active, onChooseMode }: ModeMenuProps<Mode>) {
  return (
    <RailFlyout label={label}>
      {options.map((option) => {
        // A row is checked while its mode is the one on: with the switch off, none of the rows holds.
        const checked = active && option.mode === mode;
        return (
          <button
            key={option.mode}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            className={`tool-flyout-row${checked ? ' selected' : ''}`}
            onClick={() => onChooseMode(option.mode)}
          >
            <span className="tool-flyout-label">{option.turnOn}</span>
          </button>
        );
      })}
    </RailFlyout>
  );
}

interface RailModeSwitchProps<Mode extends string> {
  readonly railId: string;
  readonly label: string;
  readonly options: readonly RailModeOption<Mode>[];
  readonly mode: Mode;
  readonly active: boolean;
  readonly icon: ReactNode;
  readonly onToggle: () => void;
  readonly onChooseMode: (mode: Mode) => void;
  readonly shortcut?: string;
  readonly rail: RailMenuProps;
}

/**
 * The head and menu of one rail switch that names one mode at a time: the head toggles what its mode names,
 * and the arrow tab beside it opens the menu of every mode the switch offers. Choosing a row asks for that
 * mode and closes the menu.
 */
export function RailModeSwitch<Mode extends string>({
  railId,
  label,
  options,
  mode,
  active,
  icon,
  onToggle,
  onChooseMode,
  shortcut,
  rail,
}: RailModeSwitchProps<Mode>) {
  const { menuOpen, onCloseMenu, ...entryRail } = rail;
  /** Choosing a row asks for that mode, so the menu's work is done and it closes. */
  const pickMode = (chosen: Mode) => {
    onChooseMode(chosen);
    onCloseMenu();
  };
  return (
    <RailMenuEntry
      groupId={railId}
      menuOpen={menuOpen}
      head={{
        label,
        title: headTitle(options, mode, active, label, shortcut),
        icon,
        active,
        kind: 'switch',
        onPress: onToggle,
      }}
      {...entryRail}
    >
      <ModeMenu label={label} options={options} mode={mode} active={active} onChooseMode={pickMode} />
    </RailMenuEntry>
  );
}
