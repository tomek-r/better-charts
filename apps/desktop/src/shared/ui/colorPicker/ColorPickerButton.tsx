import { useId, useRef, useState } from 'react';
import { parseHexColor } from '../../theme/hexColor';
import { ColorPickerPopover } from './ColorPickerPopover';
import type { LineOptions } from './LineOptionsSection';
import { LinePreview } from './LinePreview';

/** Shown while the stored colour is unreadable, so the swatch and the picker still render. */
const FALLBACK_COLOR = '#000000';

/** The width of a line whose picker offers none: the chart draws those lines one pixel wide. */
const FIXED_LINE_WIDTH = 1;

interface ColorPickerButtonProps {
  /** Names the setting: the button's accessible name, e.g. "POC colour". */
  readonly label: string;
  readonly color: string;
  readonly onColorChange: (color: string) => void;
  /** Present for a line: the swatch then previews its colour, thickness and style, and the picker edits both. */
  readonly line?: LineOptions;
  readonly disabled?: boolean;
  /** The id a `<label htmlFor>` points at, when the button stands in for a labelled field. */
  readonly id?: string;
  /** The id of the text describing the setting, e.g. its tooltip. */
  readonly describedBy?: string;
}

/**
 * A swatch button that opens a TradingView-style colour picker. For a line the face is a sample of the
 * line itself; for a plain colour it is the colour over a checkerboard, so its opacity shows.
 */
export function ColorPickerButton({
  label,
  color,
  onColorChange,
  line,
  disabled,
  id,
  describedBy,
}: ColorPickerButtonProps) {
  const popoverId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const invalid = parseHexColor(color) === undefined;
  const shownColor = invalid ? FALLBACK_COLOR : color;

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) {
      buttonRef.current?.focus();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="color-trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="color-face">
          {line ? (
            <LinePreview color={shownColor} width={line.thickness?.width ?? FIXED_LINE_WIDTH} dash={line.dashStyle} />
          ) : (
            <span className="color-face-fill" style={{ backgroundColor: shownColor }} />
          )}
        </span>
      </button>
      {open ? (
        <ColorPickerPopover
          id={popoverId}
          label={label}
          color={shownColor}
          onColorChange={onColorChange}
          line={line}
          anchorRef={buttonRef}
          onClose={close}
        />
      ) : null}
    </>
  );
}
