import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { focusCheckedRow } from './popupMenuKeys';
import { useOutsidePress } from './useOutsidePress';
import { usePopupPlacement } from './usePopupPlacement';

/** How a menu answers the keys pressed in it: the event, the menu it fired on and what closes the menu. */
type MenuKeyHandler = (event: KeyboardEvent<HTMLElement>, menu: HTMLElement | null, onClose: () => void) => void;

/**
 * The open menu both popup menus draw: the surface hangs under its trigger, a press elsewhere dismisses it, and
 * the focus takes its checked row as it opens so the keys walk the rows straight away.
 */
export function PopupMenuPanel({
  triggerRef,
  className,
  label,
  onKeyDown,
  onClose,
  onDismiss,
  children,
}: {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  /** The menu's own class, on top of the shared popup surface. */
  readonly className: string;
  /** The menu's name for assistive tech. */
  readonly label: string;
  readonly onKeyDown: MenuKeyHandler;
  /** Closes the menu and hands the focus back to the trigger. */
  readonly onClose: () => void;
  /** Closes the menu for a press elsewhere on the page. */
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  usePopupPlacement(triggerRef, menuRef);
  useOutsidePress(menuRef, triggerRef, onDismiss);
  // The menu hands the focus to its checked row as it attaches, so the keys walk the rows straight away.
  const [attachMenu] = useState<(menu: HTMLDivElement | null) => void>(() => (menu: HTMLDivElement | null) => {
    menuRef.current = menu;
    focusCheckedRow(menu);
  });
  return (
    <div
      ref={attachMenu}
      className={`popup-surface ${className}`}
      role="menu"
      aria-label={label}
      onKeyDown={(event) => onKeyDown(event, menuRef.current, onClose)}
    >
      {children}
    </div>
  );
}
