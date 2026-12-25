import { useRef, useState, type RefObject } from 'react';

/** The open state of a popup menu and the button that opens it. */
export interface MenuTrigger {
  readonly open: boolean;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  /** Closes the menu and hands the focus back to the button. */
  readonly close: () => void;
  readonly toggle: () => void;
  /** Closes the menu for a press elsewhere on the page, leaving the focus where the press put it. */
  readonly dismiss: () => void;
}

/** The open state of a menu's button: toggle opens and closes it, and close gives the focus back. */
export function useMenuTrigger(): MenuTrigger {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const toggle = () => {
    // A disabled button opens no menu, so the menu stays shut even if something calls toggle.
    if (triggerRef.current?.disabled === true) {
      return;
    }
    setOpen((current) => !current);
  };
  // A press elsewhere on the page leaves the focus where the press put it, so only Escape and a choice refocus.
  const dismiss = () => setOpen(false);
  return { open, triggerRef, close, toggle, dismiss };
}
