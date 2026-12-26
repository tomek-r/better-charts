import type { KeyboardEvent } from 'react';
import { volumeWithUnit } from '../../shared/format';
import { PARTIAL_CLOSE_PERCENTS, presetVolume, type PartialCloseLimits } from '../../shared/trading/partialCloseVolume';

interface PartialCloseMenuProps {
  limits: PartialCloseLimits;
  onClosePart: (volume: string) => void;
  onCustomVolume: () => void;
}

/**
 * Moves focus onto the menu's first entry as the menu attaches, so a keyboard user starts inside the menu.
 * React calls the returned cleanup instead of this callback with `null` when the menu detaches.
 */
function focusFirstEntry(menu: HTMLDivElement): () => void {
  // The custom-volume entry is always rendered, so the menu always has a first entry to focus.
  menu.querySelectorAll<HTMLElement>('[role="menuitem"]')[0].focus();
  return () => {
    // Nothing to undo: focus leaves with the entry that unmounted.
  };
}

/** Preset percentages (rounded to the lot step; invalid ones are omitted) plus `Custom volume…`. */
export function PartialCloseMenu({ limits, onClosePart, onCustomVolume }: PartialCloseMenuProps) {
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const offset = event.key === 'ArrowDown' ? 1 : -1;
    const index = entries.indexOf(document.activeElement as HTMLElement);
    entries[(index + offset + entries.length) % entries.length]?.focus();
  };

  return (
    <div
      className="ticket-menu partial-menu"
      role="menu"
      aria-label="Close part of position"
      ref={focusFirstEntry}
      onKeyDown={moveFocus}
    >
      {PARTIAL_CLOSE_PERCENTS.map((percent) => {
        const volume = presetVolume(limits, percent);
        return (
          volume && (
            <button
              key={percent}
              type="button"
              role="menuitem"
              className="ticket-menu-item"
              onClick={() => onClosePart(volume)}
            >
              <span>Close {percent}%</span>
              <span className="partial-menu-lots">{volumeWithUnit(volume)}</span>
            </button>
          )
        );
      })}
      <div className="partial-menu-separator" role="separator" />
      <button type="button" role="menuitem" className="ticket-menu-item" onClick={onCustomVolume}>
        Custom volume…
      </button>
    </div>
  );
}
