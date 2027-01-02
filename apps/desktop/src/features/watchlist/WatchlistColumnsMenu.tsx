import { createPortal } from 'react-dom';
import { CheckIcon, SettingsIcon } from '../../shared/ui/icons/sharedIcons';
import { handleMenuKey } from '../../shared/ui/popup/popupMenuKeys';
import { PopupMenuPanel } from '../../shared/ui/popup/PopupMenuPanel';
import { useMenuTrigger } from '../../shared/ui/popup/useMenuTrigger';
import { WATCHLIST_PRICE_COLUMNS, type WatchlistPriceColumn } from './watchlistSort';

/** What the header's settings button is named by, for pointer and assistive tech alike. */
const SETTINGS_LABEL = 'Settings';

/** The name each price column goes by in the columns menu, as its heading names it. */
const COLUMN_LABELS: Record<WatchlistPriceColumn, string> = {
  last: 'Last',
  change: 'Change',
  changePercent: 'Change %',
};

interface WatchlistColumnRowProps {
  readonly column: WatchlistPriceColumn;
  /** Whether the table shows the column, which the row ticks and announces. */
  readonly isVisible: boolean;
  /** Whether the row is the menu's first, which takes the focus as the menu opens. */
  readonly isFirst: boolean;
  readonly onToggleColumn: (column: WatchlistPriceColumn) => void;
}

/** One column's checkbox row: a tick while the table shows the column, and a press that leaves the menu open. */
function WatchlistColumnRow({ column, isVisible, isFirst, onToggleColumn }: WatchlistColumnRowProps) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={isVisible}
      className="popup-menu-row watchlist-menu-list"
      tabIndex={-1}
      autoFocus={isFirst}
      onClick={() => onToggleColumn(column)}
    >
      <span className="watchlist-menu-list-name">{COLUMN_LABELS[column]}</span>
      {isVisible ? <CheckIcon className="watchlist-menu-check" /> : null}
    </button>
  );
}

export interface WatchlistColumnsMenuProps {
  /** The price columns the table shows, which the menu ticks. */
  readonly columns: readonly WatchlistPriceColumn[];
  readonly onToggleColumn: (column: WatchlistPriceColumn) => void;
}

/**
 * The header's settings button and the menu it opens: one checkbox per price column, ticked while the table
 * shows it. A press toggles its column and leaves the menu open, so several columns change in one visit, and
 * Escape closes the menu and hands the focus back to the button.
 */
export function WatchlistColumnsMenu({ columns, onToggleColumn }: WatchlistColumnsMenuProps) {
  const { open, triggerRef, close, toggle, dismiss } = useMenuTrigger();
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="watchlist-settings-button"
        aria-label={SETTINGS_LABEL}
        title={SETTINGS_LABEL}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <SettingsIcon className="watchlist-settings-icon" />
      </button>
      {open
        ? createPortal(
            // The drawer clips its overflow and holds a transform, so the fixed menu hangs on the body.
            <PopupMenuPanel
              triggerRef={triggerRef}
              className="watchlist-menu"
              label="Columns"
              onKeyDown={handleMenuKey}
              onClose={close}
              onDismiss={dismiss}
            >
              {WATCHLIST_PRICE_COLUMNS.map((column, index) => (
                <WatchlistColumnRow
                  key={column}
                  column={column}
                  isVisible={columns.includes(column)}
                  isFirst={index === 0}
                  onToggleColumn={onToggleColumn}
                />
              ))}
            </PopupMenuPanel>,
            document.body,
          )
        : null}
    </>
  );
}
