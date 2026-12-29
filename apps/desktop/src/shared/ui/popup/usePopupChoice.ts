import { useRef, useState } from 'react';

/**
 * The open state a popup field (a select's listbox, a date picker's calendar) shares with its toggle: choosing a
 * value reports it to `onChange` and closes the popup, and `close` hands focus back to the toggle when asked.
 * `focusRef` is the toggle's ref, the element the closed popup gives focus back to.
 */
export function usePopupChoice<T>(onChange: (value: T) => void) {
  const focusRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) {
      focusRef.current?.focus();
    }
  };
  const choose = (value: T) => {
    onChange(value);
    close(true);
  };

  return { open, setOpen, focusRef, close, choose };
}
