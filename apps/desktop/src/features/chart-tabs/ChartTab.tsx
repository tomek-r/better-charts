import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { TabNameField } from './TabNameField';

/** What one tab can do to the window: be shown, closed, renamed or picked up by a press. */
export interface ChartTabControls {
  show(): void;
  close(): void;
  startRename(): void;
  saveName(text: string): void;
  cancelRename(): void;
  /** Puts the focus back on this tab's tablist element. */
  focusTab(): void;
  pressTab(event: ReactPointerEvent<HTMLElement>): void;
  pressKey(event: ReactKeyboardEvent<HTMLDivElement>): void;
}

/** One tab of the bar: its label in its place in the tablist, and the close button standing beside it. */
export interface ChartTabProps {
  readonly label: string;
  /** Whether the window draws this tab's charts, which is what the tablist marks as selected. */
  readonly shown: boolean;
  /** Whether the tab carries its close button: a lone tab keeps none, since the window keeps one chart. */
  readonly closeShown: boolean;
  /** The name the label is edited as, absent while the label reads as text. */
  readonly editedName: string | undefined;
  /** This tab's place in the roving tab order of the tablist. */
  readonly tabIndex: number;
  readonly elementRef: (element: HTMLDivElement | null) => void;
  readonly controls: ChartTabControls;
}

/** Whether a press or a click landed on the name field rather than on the tab itself. */
function landedOnNameField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input') !== null;
}

export function ChartTab({ label, shown, closeShown, editedName, tabIndex, elementRef, controls }: ChartTabProps) {
  return (
    // Assistive tech reads no child of a tab, so the close button stands beside the tab, not in it.
    <div className={shown ? 'chart-tab chart-tab-shown' : 'chart-tab'} role="presentation">
      <div
        ref={elementRef}
        className="chart-tab-element"
        role="tab"
        aria-selected={shown}
        tabIndex={tabIndex}
        onClick={(event) => {
          if (!landedOnNameField(event.target)) {
            controls.show();
          }
        }}
        onDoubleClick={(event) => {
          if (!landedOnNameField(event.target)) {
            controls.startRename();
          }
        }}
        onMouseDown={(event) => {
          if (!landedOnNameField(event.target)) {
            // Without the press's own start of a text selection, a drag would select the label it carries.
            event.preventDefault();
          }
        }}
        onPointerDown={(event) => {
          if (!landedOnNameField(event.target)) {
            // The press owns the tab, so the arrows that follow a click move along the bar from it.
            event.currentTarget.focus();
            controls.pressTab(event);
          }
        }}
        onKeyDown={(event) => {
          if (!landedOnNameField(event.target)) {
            controls.pressKey(event);
          }
        }}
      >
        {editedName === undefined ? (
          <span className="chart-tab-label">{label}</span>
        ) : (
          <TabNameField
            name={editedName}
            saveName={controls.saveName}
            cancelRename={controls.cancelRename}
            focusTab={controls.focusTab}
          />
        )}
      </div>
      {closeShown ? (
        <button type="button" className="chart-tab-close" aria-label={`Close ${label}`} onClick={controls.close}>
          ×
        </button>
      ) : null}
    </div>
  );
}
