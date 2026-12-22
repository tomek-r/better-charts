import type { ReactNode, Ref } from 'react';

/** How a rail head announces itself: the menu the arrow tab opens beside it, or the switch it presses. */
type RailHeadKind = 'menu' | 'switch';

/** The head button of a split button: what it shows, what it names, and what pressing it does. */
export interface RailHead {
  /** Its accessible name, which also names the menu the arrow tab opens. */
  readonly label: string;
  /** Its tooltip: the tool or the switch it currently names. */
  readonly title: string;
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly kind: RailHeadKind;
  readonly onPress: () => void;
}

interface RailSplitButtonProps {
  readonly head: RailHead;
  /** The button element, which Escape hands focus back to while the menu is open. */
  readonly headRef?: Ref<HTMLButtonElement>;
  readonly menuOpen: boolean;
  /** Whether the arrow tab shows: the pointer is on the split button, or its menu is open. */
  readonly revealed: boolean;
  readonly onReveal: () => void;
  readonly onRevealEnd: () => void;
  readonly onPressArrow: () => void;
}

/** The chevron of the arrow tab; CSS rotates it while the menu is open. */
function RailArrowGlyph() {
  return (
    <svg
      className="tool-rail-arrow-glyph"
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5.5 3.5 9 7l-3.5 3.5" />
    </svg>
  );
}

/**
 * One rail entry's head button and the arrow tab beside it. The head shows what the entry currently
 * names and does what pressing it means; the tab always opens the menu named after the head, and is
 * positioned absolutely so revealing it never shifts the rail.
 */
export function RailSplitButton({
  head,
  headRef,
  menuOpen,
  revealed,
  onReveal,
  onRevealEnd,
  onPressArrow,
}: RailSplitButtonProps) {
  const opensMenu = head.kind === 'menu';
  return (
    <div
      className={`tool-rail-split${revealed || menuOpen ? ' open' : ''}`}
      onPointerEnter={onReveal}
      onPointerLeave={onRevealEnd}
    >
      <button
        type="button"
        className={`tool-rail-btn${head.active ? ' active' : ''}`}
        aria-label={head.label}
        title={head.title}
        aria-haspopup={opensMenu ? 'menu' : undefined}
        aria-expanded={opensMenu ? menuOpen : undefined}
        aria-pressed={opensMenu ? undefined : head.active}
        ref={headRef}
        onClick={head.onPress}
      >
        {head.icon}
      </button>
      <button
        type="button"
        className="tool-rail-arrow"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={`Open ${head.label.toLowerCase()}`}
        onClick={onPressArrow}
      >
        <RailArrowGlyph />
      </button>
    </div>
  );
}
