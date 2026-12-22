import type { ReactNode } from 'react';
import { RailSplitButton, type RailHead } from './RailSplitButton';

/**
 * The seven props a rail entry takes from the rail: the one menu open at a time, the arrow tab the pointer
 * reveals, and the commands that move both.
 */
export interface RailMenuProps {
  readonly menuOpen: boolean;
  readonly revealed: boolean;
  readonly onToggleMenu: () => void;
  readonly onCloseMenu: () => void;
  readonly onReveal: () => void;
  readonly onRevealEnd: () => void;
  /** The head button, which Escape hands focus back to while the menu is open. */
  readonly onRegisterHead: (element: HTMLButtonElement | null) => void;
}

interface RailMenuEntryProps extends Omit<RailMenuProps, 'onCloseMenu'> {
  /** The entry's rail id, which its wrapper announces as the group it stands in. */
  readonly groupId: string;
  readonly head: RailHead;
  /** The menu the arrow tab opens, which the entry shows beside the head while it is open. */
  readonly children: ReactNode;
}

/**
 * One rail entry whose head does something of its own and whose arrow tab opens the menu beside it: the head
 * with its arrow tab, and that menu while it is open. The entries that switch something rather than pick a
 * tool all stand in the rail this way.
 */
export function RailMenuEntry({
  groupId,
  head,
  menuOpen,
  revealed,
  onToggleMenu,
  onReveal,
  onRevealEnd,
  onRegisterHead,
  children,
}: RailMenuEntryProps) {
  return (
    <div className="tool-rail-group" data-tool-group={groupId}>
      <RailSplitButton
        head={head}
        headRef={onRegisterHead}
        menuOpen={menuOpen}
        revealed={revealed}
        onPressArrow={onToggleMenu}
        onReveal={onReveal}
        onRevealEnd={onRevealEnd}
      />
      {menuOpen && children}
    </div>
  );
}
