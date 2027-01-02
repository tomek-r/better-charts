import { useState } from 'react';
import { CaretIcon } from '../../shared/ui/icons/CaretIcon';
import { PencilIcon } from '../../shared/ui/icons/sharedIcons';
import type { WatchlistRowItemProps } from './useWatchlistRowOrder';
import { WatchlistNameDialog } from './WatchlistNameDialog';

export interface WatchlistSectionRowProps {
  readonly title: string;
  readonly isCollapsed: boolean;
  /** The drag gestures and the row keys the row order gives this row. */
  readonly rowProps: WatchlistRowItemProps;
  /** Binds the section button under its key, so a move can hand the focus back to it. */
  readonly rowButtonRef: (button: HTMLButtonElement | null) => void;
  readonly onFold: () => void;
  readonly onRename: (nextTitle: string) => void;
  readonly onRemove: () => void;
}

/**
 * One section row: the heading whose button folds the section, and the quiet buttons that rename or remove
 * it. A rename asks for the new title and saves it only when it changed.
 */
export function WatchlistSectionRow({
  title,
  isCollapsed,
  rowProps,
  rowButtonRef,
  onFold,
  onRename,
  onRemove,
}: WatchlistSectionRowProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const closeRename = () => setIsRenaming(false);
  const saveTitle = (nextTitle: string) => {
    if (nextTitle !== title) {
      onRename(nextTitle);
    }
  };
  return (
    <>
      <li className="watchlist-row watchlist-section-row" {...rowProps}>
        <h3 className="watchlist-section-heading">
          <button
            ref={rowButtonRef}
            type="button"
            className="watchlist-section-button"
            aria-expanded={!isCollapsed}
            onClick={onFold}
          >
            <CaretIcon className="watchlist-section-caret" />
            <span className="watchlist-section-title">{title}</span>
          </button>
        </h3>
        <button
          type="button"
          className="watchlist-section-action"
          aria-label={`Rename section ${title}`}
          onClick={() => setIsRenaming(true)}
        >
          <PencilIcon className="watchlist-section-pencil" />
        </button>
        <button
          type="button"
          className="watchlist-section-action"
          aria-label={`Remove section ${title}`}
          onClick={onRemove}
        >
          ×
        </button>
      </li>
      {/* The dialog portals into the body but bubbles its keys through this tree, so it stands beside the row
          whose keys would remove it. */}
      {isRenaming ? (
        <WatchlistNameDialog title="Rename section" initialName={title} onSave={saveTitle} onClose={closeRename} />
      ) : null}
    </>
  );
}
