import { useId, useRef, type ComponentType, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { usePopupChoice } from '../popup/usePopupChoice';

/** What a picker's popup needs from its field: the anchor it hangs under, the text as it stands, and the ways back. */
export interface PickerPopup {
  readonly anchorRef: RefObject<HTMLSpanElement | null>;
  /** The field's text, which a list marks its selected slot by. */
  readonly value: string;
  readonly onChoose: (value: string) => void;
  /** Closes the popup; `returnFocus` is false when the user pressed elsewhere and focus should stay there. */
  readonly onClose: (returnFocus: boolean) => void;
  /** The id of the toggle, which a list names itself by. */
  readonly toggleId: string;
}

/** What every picker hands its field: the text and the ways back, and the names the field goes by. */
export interface PickerFieldOwnProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The input's id, which a `<label htmlFor>` points at. */
  readonly id?: string;
  /** The accessible name when no visible `<label>` names the input. */
  readonly ariaLabel?: string;
  /** The id of the text that describes the input, such as its setting's tooltip. */
  readonly describedBy?: string;
  /** The tooltip the input shows. */
  readonly title?: string;
  readonly className?: string;
  readonly invalid?: boolean;
  /** Whether the field takes no input; its toggle is disabled with it. */
  readonly disabled?: boolean;
  /** The toggle's accessible name, "Choose date" or "Choose time" unless the field needs a closer one. */
  readonly toggleLabel?: string;
}

interface PickerFieldProps extends PickerFieldOwnProps {
  readonly placeholder: string;
  readonly icon: ReactNode;
  /** The kind of popup the toggle opens, which the toggle announces. */
  readonly popupKind: 'dialog' | 'listbox';
  /** The component that draws the popup the toggle opens, which a module declares once and hands in. */
  readonly Popup: ComponentType<PickerPopup>;
}

/**
 * The shell every picker field shares: a text input, holding the value exactly as typed, with a toggle laid over its
 * right end that opens the popup `Popup` draws. Alt+ArrowDown in the field opens the popup too, and a closed popup
 * hands focus back to the toggle.
 */
export function PickerField({
  value,
  onChange,
  placeholder,
  toggleLabel,
  icon,
  popupKind,
  id,
  ariaLabel,
  describedBy,
  title,
  className,
  invalid,
  disabled,
  Popup,
}: PickerFieldProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const fieldId = useId();
  const toggleId = `${fieldId}-toggle`;
  const { open, setOpen, focusRef, close, choose } = usePopupChoice<string>(onChange);

  const openWithAltArrow = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    <span ref={anchorRef} className="date-picker">
      <input
        id={id}
        type="text"
        className={`date-picker-input${className ? ` ${className}` : ''}`}
        value={value}
        placeholder={placeholder}
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        title={title}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={openWithAltArrow}
      />
      <button
        ref={focusRef}
        id={toggleId}
        type="button"
        className="date-picker-toggle"
        aria-label={toggleLabel}
        aria-haspopup={popupKind}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {icon}
      </button>
      {open ? (
        <Popup anchorRef={anchorRef} value={value} onChoose={choose} onClose={close} toggleId={toggleId} />
      ) : null}
    </span>
  );
}
