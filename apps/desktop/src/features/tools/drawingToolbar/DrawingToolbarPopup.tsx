import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ColorPickerPopover } from '../../../shared/ui/colorPicker/ColorPickerPopover';
import { focusFirstRow, handleMenuKey } from '../../../shared/ui/popup/popupMenuKeys';
import { useOutsidePress } from '../../../shared/ui/popup/useOutsidePress';
import { usePopupPlacement } from '../../../shared/ui/popup/usePopupPlacement';
import type { ToolbarTabStop } from './drawingToolbarButtons';
import { TOOLBAR_BUTTON_CLASS, TOOLBAR_COLOR_BUTTON_CLASS } from './drawingToolbarClasses';

/** Closes a toolbar popup; `returnFocus` is false when the user pressed elsewhere and focus should stay there. */
export type CloseToolbarPopup = (returnFocus: boolean) => void;

/**
 * The open state of one toolbar button's popup, closed again by a chosen row, Escape or a press elsewhere.
 * The button's own ref is passed in rather than handed back, so a caller reads a ref only when it closes
 * the popup, never while it renders.
 */
function useToolbarPopup(
  buttonRef: RefObject<HTMLButtonElement | null>,
): readonly [open: boolean, toggle: () => void, close: CloseToolbarPopup] {
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((current) => !current);
  const close: CloseToolbarPopup = (returnFocus) => {
    setOpen(false);
    if (!returnFocus) {
      return;
    }
    buttonRef.current?.focus();
  };
  return [open, toggle, close];
}

interface ToolbarPopupProps {
  readonly label: string;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly onClose: CloseToolbarPopup;
  readonly children: ReactNode;
}

/**
 * A compact menu hung under one toolbar button. It is portalled to the page body because the chart frame
 * clips what it holds, and it owns the keyboard as it opens: its first row takes the focus, the arrow keys
 * walk its rows, Escape closes it back to its button and a press elsewhere closes it where the pointer is.
 */
function ToolbarPopup({ label, anchorRef, onClose, children }: ToolbarPopupProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  usePopupPlacement(anchorRef, popupRef);
  useOutsidePress(popupRef, anchorRef, () => onClose(false));
  useEffect(() => {
    focusFirstRow(popupRef.current);
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
    handleMenuKey(event, popupRef.current, () => onClose(true));
  return createPortal(
    <div
      ref={popupRef}
      className="popup-surface drawing-toolbar-popup"
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>,
    document.body,
  );
}

interface DrawingToolbarPopupRowProps {
  readonly label: string;
  /** The state of a row that picks one of a few values; a command row leaves it out. */
  readonly checked?: boolean;
  /** A row whose command cannot run from here: it stays listed and takes neither a press nor the focus. */
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  /** The row's face, e.g. a sample of the line it sets; undefined draws the words alone. */
  readonly children?: ReactNode;
}

/** One row of a toolbar popup: a command, or one of the values a quick-style button offers. */
export function DrawingToolbarPopupRow({ label, checked, disabled, onSelect, children }: DrawingToolbarPopupRowProps) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled ?? false}
      className="popup-menu-row drawing-toolbar-popup-row"
      onClick={onSelect}
    >
      {children}
      <span>{label}</span>
    </button>
  );
}

interface DrawingToolbarPopupButtonProps extends ToolbarTabStop {
  readonly label: string;
  /** What the button shows; the label names it for assistive tech either way. */
  readonly face: ReactNode;
  readonly renderMenu: (close: CloseToolbarPopup) => ReactNode;
}

/** A toolbar button that opens a compact menu of its own under itself. */
export function DrawingToolbarPopupButton({
  label,
  face,
  renderMenu,
  tabIndex,
  onFocus,
}: DrawingToolbarPopupButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, toggle, close] = useToolbarPopup(buttonRef);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={TOOLBAR_BUTTON_CLASS}
        tabIndex={tabIndex}
        onFocus={onFocus}
        onClick={toggle}
      >
        {face}
      </button>
      {open ? (
        <ToolbarPopup label={label} anchorRef={buttonRef} onClose={close}>
          {renderMenu(close)}
        </ToolbarPopup>
      ) : null}
    </>
  );
}

interface DrawingToolbarColorButtonProps extends ToolbarTabStop {
  readonly label: string;
  /** The colour in use, `#rrggbb` or `#rrggbbaa`, drawn as the bar under the glyph. */
  readonly color: string;
  readonly onColorChange: (color: string) => void;
  readonly children: ReactNode;
}

/** A quick-style button: its glyph over a bar of the colour it edits, and the colour picker on press. */
export function DrawingToolbarColorButton({
  label,
  color,
  onColorChange,
  children,
  tabIndex,
  onFocus,
}: DrawingToolbarColorButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, toggle, close] = useToolbarPopup(buttonRef);
  const popoverId = useId();
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        className={TOOLBAR_COLOR_BUTTON_CLASS}
        tabIndex={tabIndex}
        onFocus={onFocus}
        onClick={toggle}
      >
        {children}
        <span className="drawing-toolbar-color-bar" style={{ backgroundColor: color }} />
      </button>
      {open ? (
        <ColorPickerPopover
          id={popoverId}
          label={label}
          color={color}
          onColorChange={onColorChange}
          anchorRef={buttonRef}
          onClose={close}
        />
      ) : null}
    </>
  );
}
