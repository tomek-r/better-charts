import { useCallback } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, MoreIcon } from '../../shared/ui/icons/sharedIcons';
import { handleMenuKey } from '../../shared/ui/popup/popupMenuKeys';
import { PopupMenuPanel } from '../../shared/ui/popup/PopupMenuPanel';
import { useMenuTrigger } from '../../shared/ui/popup/useMenuTrigger';
import { useSideDrawerPlaceOpen } from './SideDrawerProvider';
import { SIDE_DRAWERS, type SideDrawerId } from './sideDrawerCatalog';
import { COMPANION_DOCKS, setCompanionDock, useCompanionDock, type CompanionDock } from './companionDock';
import { companionDropAt } from './companionDrop';
import { useCompanionDrag } from './useCompanionDrag';
import { useSideDrawerWidth } from './sideDrawerWidthStore';

/** The label each dock carries in the panel's position menu. */
const DOCK_LABELS: Readonly<Record<CompanionDock, string>> = {
  chartLeft: 'Left of the chart',
  tradeLeft: 'Left of the trade panel',
  tradeRight: 'Right of the trade panel',
};

/**
 * The companion drawer's title bar: its heading and the quiet button that opens the position menu,
 * which docks it left of the chart or on either side of the trade panel. Dragging the bar itself
 * moves the panel, and while a drag runs a drop line marks where the release will dock it.
 */
export function CompanionTitleBar({ drawer }: { readonly drawer: SideDrawerId }) {
  const { label } = SIDE_DRAWERS[drawer];
  const dock = useCompanionDock();
  const tradeOpen = useSideDrawerPlaceOpen('trade');
  const tradeWidth = useSideDrawerWidth('trade');
  const companionWidth = useSideDrawerWidth('companion');
  const readDrop = useCallback(
    (pointerX: number) =>
      companionDropAt(pointerX, {
        windowWidth: window.innerWidth,
        tradeWidth: tradeOpen ? tradeWidth : null,
        companionWidth,
        dock,
      }),
    [companionWidth, dock, tradeOpen, tradeWidth],
  );
  const { drop, dragging, beginDrag } = useCompanionDrag(readDrop, setCompanionDock);
  const { open, triggerRef, close, toggle, dismiss } = useMenuTrigger();

  const chooseDock = (nextDock: CompanionDock) => {
    close();
    setCompanionDock(nextDock);
  };

  return (
    <>
      <div className={`companion-title-bar${dragging ? ' dragging' : ''}`} onPointerDown={beginDrag}>
        <h2 className="companion-title-bar-label">{label}</h2>
        <button
          ref={triggerRef}
          type="button"
          className="companion-title-bar-move"
          aria-label={`Move ${label}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
        >
          <MoreIcon className="companion-title-bar-move-icon" />
        </button>
      </div>
      {open
        ? createPortal(
            // The drawer transforms and clips its children, so the fixed menu lives on the body.
            <PopupMenuPanel
              triggerRef={triggerRef}
              className="companion-position-menu"
              label="Panel position"
              onKeyDown={handleMenuKey}
              onClose={close}
              onDismiss={dismiss}
            >
              {COMPANION_DOCKS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={dock === option}
                  className="popup-menu-row companion-position-row"
                  tabIndex={-1}
                  onClick={() => chooseDock(option)}
                >
                  <span>{DOCK_LABELS[option]}</span>
                  {dock === option ? <CheckIcon className="companion-position-check" /> : null}
                </button>
              ))}
            </PopupMenuPanel>,
            document.body,
          )
        : null}
      {drop === undefined
        ? null
        : createPortal(
            <div className="companion-drop-line" aria-hidden="true" style={{ left: drop.lineX }} />,
            document.body,
          )}
    </>
  );
}
