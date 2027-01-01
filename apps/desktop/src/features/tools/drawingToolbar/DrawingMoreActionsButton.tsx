import { MoreIcon } from '../../../shared/ui/icons/sharedIcons';
import type { ChartDrawingRecord } from '../../chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { DrawingMenuCommand, DrawingRecordAction } from '../chartToolPlugin';
import type { DrawingVisualOrderDirection } from '../useDrawingCommands';
import {
  BRING_FORWARD_LABEL,
  BRING_TO_FRONT_LABEL,
  CLONE_DRAWING_LABEL,
  MORE_ACTIONS_LABEL,
  SEND_BACKWARD_LABEL,
  SEND_TO_BACK_LABEL,
} from './drawingCommandLabels';
import { DrawingToolbarPopupButton, DrawingToolbarPopupRow } from './DrawingToolbarPopup';
import type { ToolbarTabStop } from './drawingToolbarButtons';
import { TOOLBAR_ICON_CLASS } from './drawingToolbarIcons';

/** One paint-order command, with the direction it moves the drawing in. */
interface VisualOrderCommand {
  readonly label: string;
  readonly direction: DrawingVisualOrderDirection;
}

/** The paint-order commands, in the order the menu draws them. */
const VISUAL_ORDER_COMMANDS: readonly VisualOrderCommand[] = [
  { label: BRING_TO_FRONT_LABEL, direction: 'front' },
  { label: BRING_FORWARD_LABEL, direction: 'forward' },
  { label: SEND_BACKWARD_LABEL, direction: 'backward' },
  { label: SEND_TO_BACK_LABEL, direction: 'back' },
];

/** Whether one of the tool's own commands is offered: the drawing is unlocked and the tool can turn it. */
function actionOffered(action: DrawingRecordAction, record: ChartDrawingRecord | undefined, locked: boolean): boolean {
  return !locked && record !== undefined && action.apply(record) !== undefined;
}

interface DrawingMoreActionsButtonProps extends ToolbarTabStop {
  /** The commands the drawing's own tool offers besides the paint order, in the order the menu draws them. */
  readonly actions: readonly DrawingRecordAction[];
  /** The drawing the menu acts on, which each action is asked about before its row is offered. */
  readonly record: ChartDrawingRecord | undefined;
  /** A locked drawing offers none of its own tool's commands; its paint order and its copy still run. */
  readonly locked: boolean;
  readonly onReplaceRecord: (action: DrawingRecordAction) => void;
  /** The settings commands the drawing's tool offers for its own model, listed after `actions`. */
  readonly menuCommands: readonly DrawingMenuCommand[];
  /** The settings the drawing is shown with, which each command is offered and runs from. */
  readonly settings: SettingValues;
  /** The text an inline edit last worked on, which the tool's own commands act from; null while none is known. */
  readonly textKey: string | null;
  /** Writes the settings a chosen command leaves behind, which the toolbar applies to the drawing. */
  readonly onApplySettings: (updates: SettingValues) => void;
  readonly onMoveVisualOrder: (direction: DrawingVisualOrderDirection) => void;
  readonly onClone: () => void;
}

/**
 * The toolbar's last button: the commands the drawing's tool offers for its own model, then its paint order,
 * and the command that copies it.
 */
export function DrawingMoreActionsButton({
  actions,
  record,
  locked,
  onReplaceRecord,
  menuCommands,
  settings,
  textKey,
  onApplySettings,
  onMoveVisualOrder,
  onClone,
  ...tabStop
}: DrawingMoreActionsButtonProps) {
  return (
    <DrawingToolbarPopupButton
      label={MORE_ACTIONS_LABEL}
      face={<MoreIcon className={TOOLBAR_ICON_CLASS} />}
      renderMenu={(close) => (
        <>
          {actions.map((action) => (
            <DrawingToolbarPopupRow
              key={action.label}
              label={action.label}
              disabled={!actionOffered(action, record, locked)}
              onSelect={() => {
                onReplaceRecord(action);
                close(true);
              }}
            />
          ))}
          {menuCommands.map((command) => (
            <DrawingToolbarPopupRow
              key={command.label}
              label={command.label}
              disabled={command.isAvailable?.(settings) === false}
              onSelect={() => {
                onApplySettings(command.settingsAfter(settings, textKey));
                close(true);
              }}
            />
          ))}
          {VISUAL_ORDER_COMMANDS.map(({ label, direction }) => (
            <DrawingToolbarPopupRow
              key={direction}
              label={label}
              onSelect={() => {
                onMoveVisualOrder(direction);
                close(true);
              }}
            />
          ))}
          <DrawingToolbarPopupRow
            label={CLONE_DRAWING_LABEL}
            onSelect={() => {
              onClone();
              close(true);
            }}
          />
        </>
      )}
      {...tabStop}
    />
  );
}
