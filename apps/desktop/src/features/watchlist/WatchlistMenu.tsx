import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretIcon } from '../../shared/ui/icons/CaretIcon';
import { CheckIcon } from '../../shared/ui/icons/sharedIcons';
import { handleMenuKey } from '../../shared/ui/popup/popupMenuKeys';
import { PopupMenuPanel } from '../../shared/ui/popup/PopupMenuPanel';
import { useMenuTrigger } from '../../shared/ui/popup/useMenuTrigger';
import { ConfirmModalDialog } from '../execution/ConfirmModalDialog';
import type { WatchlistAccount } from './useWatchlistAccount';
import { WatchlistNameDialog } from './WatchlistNameDialog';
import type { Watchlist, WatchlistEntry } from './watchlists';

/** The modal a command opened: a name to type for the active list, or a command the user confirms. */
type MenuDialog =
  | {
      readonly kind: 'name';
      readonly title: string;
      readonly initialName: string;
      readonly save: (name: string) => void;
    }
  | {
      readonly kind: 'confirm';
      readonly title: string;
      readonly confirmLabel: string;
      readonly body: string;
      readonly run: () => void;
    };

/** One row of the command block: its label and whether the lists of the account allow it. */
interface WatchlistCommand {
  readonly label: string;
  readonly disabled: boolean;
  readonly run: () => void;
}

/** The modal a command opened, drawn over the page either way: a name to type or a command to confirm. */
function WatchlistMenuDialog({ dialog, onClose }: { readonly dialog: MenuDialog; readonly onClose: () => void }) {
  if (dialog.kind === 'name') {
    return (
      <WatchlistNameDialog
        title={dialog.title}
        initialName={dialog.initialName}
        onSave={dialog.save}
        onClose={onClose}
      />
    );
  }
  return (
    <ConfirmModalDialog
      title={dialog.title}
      confirmLabel={dialog.confirmLabel}
      portal
      onConfirm={dialog.run}
      onCancel={onClose}
    >
      <p>{dialog.body}</p>
    </ConfirmModalDialog>
  );
}

/** One row of the list block: the list's name, with a tick on the row of the list the account shows. */
function WatchlistMenuListRow({ list, onChoose }: { readonly list: Watchlist; readonly onChoose: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={list.isActive}
      className="popup-menu-row watchlist-menu-list"
      tabIndex={-1}
      onClick={onChoose}
    >
      <span className="watchlist-menu-list-name">{list.name}</span>
      {list.isActive ? <CheckIcon className="watchlist-menu-check" /> : null}
    </button>
  );
}

/** The menu's first line: the login and the server, then the holder's name last, so a long name cuts nothing off. */
function accountLineOf(account: WatchlistAccount): string {
  if (account.name === undefined) {
    return `${account.login}, ${account.server}`;
  }
  return `${account.login}, ${account.server}, ${account.name}`;
}

export interface WatchlistMenuProps {
  /** The account whose lists the menu shows, named by login, server and holder's name on its first line. */
  readonly account: WatchlistAccount;
  /** Every list of the account, in the order the menu offers them. */
  readonly lists: readonly Watchlist[];
  /** The list the account shows, which the trigger names and every command but Create acts on. */
  readonly active: Watchlist;
  readonly onActivate: (watchlistId: string) => void;
  readonly onCreate: (name: string, entries: readonly WatchlistEntry[]) => void;
  readonly onRename: (watchlistId: string, name: string) => void;
  readonly onAddSection: (watchlistId: string, title: string) => void;
  readonly onClear: (watchlistId: string) => void;
  readonly onDelete: (watchlistId: string) => void;
}

/**
 * The list button of the panel's header and the menu it opens: the account the lists are of, one radio per list,
 * then the commands that create, rename, copy and add a section to, clear and delete a list. Clear and Delete
 * ask first, naming the list they change; Create, Rename, Copy and Add section ask for a name, a copy starting
 * at the name it copies, with its rows.
 */
export function WatchlistMenu({
  account,
  lists,
  active,
  onActivate,
  onCreate,
  onRename,
  onAddSection,
  onClear,
  onDelete,
}: WatchlistMenuProps) {
  const { open, triggerRef, close, toggle, dismiss } = useMenuTrigger();
  const [dialog, setDialog] = useState<MenuDialog | undefined>(undefined);
  const closeDialog = () => setDialog(undefined);

  /** Closes the menu, then asks the name the list is created, renamed or copied under. */
  const askName = (title: string, initialName: string, save: (name: string) => void) => {
    close();
    setDialog({ kind: 'name', title, initialName, save });
  };

  /** Closes the menu, then asks to confirm a command the body names the list for. */
  const askConfirm = (title: string, confirmLabel: string, body: string, run: () => void) => {
    close();
    setDialog({ kind: 'confirm', title, confirmLabel, body, run });
  };

  const chooseList = (watchlistId: string) => {
    close();
    onActivate(watchlistId);
  };

  const clearBody = `Every symbol in ${active.name} is removed.`;
  const deleteBody = `The list ${active.name} and every symbol in it is deleted.`;
  const commands: readonly WatchlistCommand[] = [
    {
      label: 'Create new list…',
      disabled: false,
      run: () => askName('New list', '', (name) => onCreate(name, [])),
    },
    {
      label: 'Rename…',
      disabled: false,
      run: () => askName('Rename list', active.name, (name) => onRename(active.watchlistId, name)),
    },
    {
      label: 'Make a copy…',
      disabled: false,
      run: () => askName('Copy list', `${active.name} copy`, (name) => onCreate(name, active.entries)),
    },
    {
      label: 'Add section…',
      disabled: false,
      run: () => askName('New section', '', (title) => onAddSection(active.watchlistId, title)),
    },
    {
      label: 'Clear list',
      disabled: active.entries.length === 0,
      run: () => askConfirm('Clear list', 'Clear', clearBody, () => onClear(active.watchlistId)),
    },
    {
      label: 'Delete list',
      disabled: lists.length === 1,
      run: () => askConfirm('Delete list', 'Delete', deleteBody, () => onDelete(active.watchlistId)),
    },
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="watchlist-list-button"
        aria-label={`Current list: ${active.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="watchlist-list-name">{active.name}</span>
        <CaretIcon className="watchlist-list-caret" />
      </button>
      {open
        ? createPortal(
            // The drawer clips its overflow and transforms its contents, so the fixed menu lives on the body.
            <PopupMenuPanel
              triggerRef={triggerRef}
              className="watchlist-menu"
              label="Watchlists"
              onKeyDown={handleMenuKey}
              onClose={close}
              onDismiss={dismiss}
            >
              <p className="watchlist-menu-account">{accountLineOf(account)}</p>
              {lists.map((list) => (
                <WatchlistMenuListRow
                  key={list.watchlistId}
                  list={list}
                  onChoose={() => chooseList(list.watchlistId)}
                />
              ))}
              <div className="watchlist-menu-separator" role="separator" />
              {commands.map((command) => (
                <button
                  key={command.label}
                  type="button"
                  role="menuitem"
                  className="popup-menu-row watchlist-menu-command"
                  tabIndex={-1}
                  disabled={command.disabled}
                  onClick={command.run}
                >
                  {command.label}
                </button>
              ))}
            </PopupMenuPanel>,
            document.body,
          )
        : null}
      {dialog === undefined ? null : <WatchlistMenuDialog dialog={dialog} onClose={closeDialog} />}
    </>
  );
}
