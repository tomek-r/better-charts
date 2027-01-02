import { useId, useRef, useState, type SubmitEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ModalDialog,
  ModalDialogButton,
  ModalDialogCancelButton,
  ModalDialogCloseButton,
} from '../../shared/ui/dialog/ModalDialog';
import { useModalExit } from '../../shared/ui/dialog/useModalExit';

export interface WatchlistNameDialogProps {
  /** What the name is asked for, e.g. 'New list', 'Rename list' or 'Copy list'. */
  readonly title: string;
  /** The name the field starts with: none for a new list, the list's own name for a rename. */
  readonly initialName: string;
  /** Saves the list under the name the user typed, which is never blank. */
  readonly onSave: (name: string) => void;
  /** Runs once the dialog has left the page, so its owner unmounts it then. */
  readonly onClose: () => void;
}

/**
 * The one dialog the list commands ask a name with: a labelled Name field and a Save that waits for a name that
 * is not blank, which the button and Enter in the field both submit. It portals into `document.body`, so the
 * drawer it was opened from can neither clip it nor stack over it.
 */
export function WatchlistNameDialog({ title, initialName, onSave, onClose }: WatchlistNameDialogProps) {
  const [name, setName] = useState(initialName);
  const fieldId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  // The dialog leaves the page with the app's exit animation, and only then is its owner told to unmount it.
  const { backdropRef, closing, close } = useModalExit(onClose);
  const trimmed = name.trim();
  const save = () => {
    if (trimmed === '') {
      return;
    }
    onSave(trimmed);
    close();
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    save();
  };
  const dialog = (
    <ModalDialog
      size="compact"
      title={title}
      onDismiss={close}
      onSubmit={submit}
      initialFocusRef={fieldRef}
      closing={closing}
      backdropRef={backdropRef}
      headerActions={<ModalDialogCloseButton label="Close name dialog" onClick={close} />}
      actions={
        <>
          <ModalDialogCancelButton onClick={close} />
          <ModalDialogButton variant="primary" type="submit" disabled={trimmed === ''}>
            Save
          </ModalDialogButton>
        </>
      }
    >
      <div className="watchlist-name-field">
        <label className="watchlist-name-label" htmlFor={fieldId}>
          Name
        </label>
        <input
          ref={fieldRef}
          id={fieldId}
          className="watchlist-name-input"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
    </ModalDialog>
  );
  return createPortal(dialog, document.body);
}
