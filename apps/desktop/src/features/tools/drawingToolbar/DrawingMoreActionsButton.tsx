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
import { MoreIcon } from './drawingToolbarIcons';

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

interface DrawingMoreActionsButtonProps extends ToolbarTabStop {
  readonly onMoveVisualOrder: (direction: DrawingVisualOrderDirection) => void;
  readonly onClone: () => void;
}

/** The toolbar's last button: the drawing's paint order, and the command that copies it. */
export function DrawingMoreActionsButton({ onMoveVisualOrder, onClone, ...tabStop }: DrawingMoreActionsButtonProps) {
  return (
    <DrawingToolbarPopupButton
      label={MORE_ACTIONS_LABEL}
      face={<MoreIcon />}
      renderMenu={(close) => (
        <>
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
