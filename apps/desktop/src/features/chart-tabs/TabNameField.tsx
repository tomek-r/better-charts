import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { fitsTabName } from './tabName';

/** What editing a tab's label takes: the name it holds now, and where the edit ends. */
interface TabNameFieldProps {
  /** The tab's name now, empty while it has none. */
  readonly name: string;
  /** Saves the typed text as the tab's name, the keyboard's Enter returning the focus to the tab. */
  saveName(text: string): void;
  /** Ends the edit keeping the name the tab already has, Escape returning the focus to the tab. */
  cancelRename(): void;
  /** Puts the focus back on the tab this field sits in. */
  focusTab(): void;
}

/** The tab's label as a text field: Enter and leaving it save the name typed, Escape leaves the name alone. */
export function TabNameField({ name, saveName, cancelRename, focusTab }: TabNameFieldProps) {
  const [draft, setDraft] = useState(name);
  const settled = useRef(false);
  const fieldRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fieldRef.current?.select();
  }, []);

  /** Ends the edit once, answering whether it did, so the blur that follows a settled edit saves no second time. */
  const settle = (end: () => void): boolean => {
    if (settled.current) {
      return false;
    }
    settled.current = true;
    end();
    return true;
  };

  /** Ends the edit from the keyboard, which hands the focus the field gives up back to its tab. */
  const settleToTab = (end: () => void): void => {
    if (settle(end)) {
      focusTab();
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      settleToTab(() => saveName(draft));
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      settleToTab(cancelRename);
    }
  };

  return (
    <input
      ref={fieldRef}
      className="chart-tab-name-field"
      aria-label="Tab name"
      value={draft}
      onChange={(event) => {
        const typed = event.target.value;
        // Text the backend would not take is not typed at all, so the field keeps the name it had.
        if (fitsTabName(typed)) {
          setDraft(typed);
        }
      }}
      onKeyDown={onKeyDown}
      onBlur={() => {
        settle(() => saveName(draft));
      }}
    />
  );
}
