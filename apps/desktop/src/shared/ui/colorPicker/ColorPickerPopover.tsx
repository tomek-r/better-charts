import { useCallback, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { solidHexColor, withAlphaOf } from '../../theme/hexColor';
import { useOutsidePress } from '../popup/useOutsidePress';
import { usePopupPlacement } from '../popup/usePopupPlacement';
import { CustomColorEditor } from './CustomColorEditor';
import { GREYSCALE_ROW, HUE_ROW, PALETTE_COLUMNS, TINT_AND_SHADE_ROWS } from './colorPalette';
import { addCustomColor, loadCustomColors, saveCustomColors } from './savedCustomColors';
import { LineOptionsSection, type LineOptions } from './LineOptionsSection';
import { OpacityControl } from './OpacityControl';

// Everything Tab reaches inside the popover: its buttons and fields, and the colour editor's two sliders.
const FOCUSABLE_SELECTOR = 'button:not(:disabled), input:not(:disabled):not([tabindex="-1"]), [role="slider"]';

interface ColorPickerPopoverProps {
  /** Names the dialog: `${label} options`. */
  readonly label: string;
  /** The colour in use, `#rrggbb` or `#rrggbbaa`. */
  readonly color: string;
  readonly onColorChange: (color: string) => void;
  /** Present for a line, which then also offers thickness and line style. */
  readonly line?: LineOptions;
  readonly id: string;
  readonly anchorRef: RefObject<HTMLElement | null>;
  /** Closes the popover; `returnFocus` is false when the user pressed elsewhere and focus should stay there. */
  readonly onClose: (returnFocus: boolean) => void;
}

/** Wraps Tab and Shift+Tab inside the popover, so focus never leaves it while it is open. */
function trapTab(event: KeyboardEvent<HTMLElement>): void {
  const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Takes the focus into the popover as it attaches: to the swatch of the colour in use, else to the first
 * control Tab reaches. The preset grid is always rendered, so there is always a control to focus.
 */
function focusPopover(popover: HTMLDivElement): void {
  const pressed = popover.querySelector<HTMLElement>('.color-swatch[aria-pressed="true"]');
  (pressed ?? popover.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)[0]).focus();
}

interface ColorSwatchButtonProps {
  readonly color: string;
  /** Whether this swatch is the colour in use: it is outlined and reported as pressed. */
  readonly selected: boolean;
  readonly onPick: (color: string) => void;
}

/** One colour of the picker's grid or custom row, named by its hex code. */
function ColorSwatchButton({ color, selected, onPick }: ColorSwatchButtonProps) {
  return (
    <button
      type="button"
      className="color-swatch"
      style={{ backgroundColor: color }}
      aria-label={color}
      aria-pressed={selected}
      onClick={() => onPick(color)}
    />
  );
}

/**
 * The picker's panel: preset colours, the user's own colours, opacity and, for a line, thickness and line
 * style. Every change goes straight to `onColorChange` and the line callbacks; nothing here is saved
 * except the custom colours. It is portalled to the page body so no ancestor's overflow clips it.
 */
export function ColorPickerPopover({
  label,
  color,
  onColorChange,
  line,
  id,
  anchorRef,
  onClose,
}: ColorPickerPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [customColors, setCustomColors] = useState(loadCustomColors);
  const [editingCustomColor, setEditingCustomColor] = useState(false);
  usePopupPlacement(anchorRef, popoverRef);
  useOutsidePress(popoverRef, anchorRef, () => onClose(false));

  // The popover's attach half, built once so its identity never changes: `popoverRef` places the popover and
  // watches presses outside it, and the focus starts inside it. React calls the returned cleanup, not this
  // half with `null`, when the popover detaches.
  const [attachPopover] = useState<(popover: HTMLDivElement) => () => void>(() => (popover: HTMLDivElement) => {
    popoverRef.current = popover;
    focusPopover(popover);
    return () => {
      popoverRef.current = null;
    };
  });

  const solidCurrent = solidHexColor(color).toLowerCase();

  // A picked colour keeps the opacity chosen so far; opacity is its own control.
  const pick = (picked: string) => onColorChange(withAlphaOf(picked, color));
  const renderPresetRow = (row: readonly string[]) =>
    row.map((preset) => (
      <ColorSwatchButton key={preset} color={preset} selected={preset === solidCurrent} onPick={pick} />
    ));
  const closeCustomEditor = () => {
    setEditingCustomColor(false);
    addButtonRef.current?.focus();
  };
  const addCustom = useCallback(
    (added: string) => {
      const next = addCustomColor(customColors, added);
      setCustomColors(next);
      saveCustomColors(next);
      onColorChange(withAlphaOf(added, color));
    },
    [customColors, color, onColorChange],
  );
  const finishCustomColor = (added: string) => {
    addCustom(added);
    closeCustomEditor();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose(true);
    } else if (event.key === 'Tab') {
      trapTab(event);
    }
  };

  return createPortal(
    <div
      ref={attachPopover}
      id={id}
      className="color-popover popup-surface"
      role="dialog"
      aria-label={`${label} options`}
      onKeyDown={handleKeyDown}
    >
      <div
        className="color-grid"
        role="group"
        aria-label="Preset colours"
        style={{ gridTemplateColumns: `repeat(${PALETTE_COLUMNS}, 1fr)` }}
      >
        {renderPresetRow(GREYSCALE_ROW)}
        {renderPresetRow(HUE_ROW)}
        <div className="color-grid-gap" aria-hidden="true" />
        {TINT_AND_SHADE_ROWS.map(renderPresetRow)}
      </div>
      <hr className="color-divider" />
      <span className="color-section-title">Custom colours</span>
      <div className="color-custom" role="group" aria-label="Custom colours">
        {customColors.map((customColor) => (
          <ColorSwatchButton
            key={customColor}
            color={customColor}
            selected={customColor === solidCurrent}
            onPick={pick}
          />
        ))}
        <button
          ref={addButtonRef}
          type="button"
          className="color-swatch color-add"
          aria-label="Add custom colour"
          aria-expanded={editingCustomColor}
          onClick={() => setEditingCustomColor((open) => !open)}
        >
          +
        </button>
      </div>
      {editingCustomColor ? (
        <CustomColorEditor initialColor={solidCurrent} onAdd={finishCustomColor} onClose={closeCustomEditor} />
      ) : null}
      <hr className="color-divider" />
      <OpacityControl color={color} onChange={onColorChange} />
      {line ? <LineOptionsSection {...line} /> : null}
    </div>,
    document.body,
  );
}
