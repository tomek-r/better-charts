import { useState, type KeyboardEvent, type Ref } from 'react';
import { CommandButton } from '../../../shared/ui/button/CommandButton';
import { ToggleCommandButton } from '../../../shared/ui/button/ToggleCommandButton';
import { arrowStep, wrapIndex, type ArrowSteps } from '../../../shared/ui/keyboard/arrowStep';
import {
  EyeCrossedIcon,
  EyeIcon,
  LockClosedIcon,
  LockOpenIcon,
  TrashIcon,
} from '../../../shared/ui/icons/drawingActionIcons';
import { SettingsIcon } from '../../../shared/ui/icons/sharedIcons';
import type { ChartDrawingRecord } from '../../chart/engine/drawings/drawingRecord';
import type { SettingInputDefinition, SettingValues } from '../../chart/engine/settings/settingInputs';
import type { DrawingMenuCommand, DrawingRecordAction } from '../chartToolPlugin';
import type { RegisteredChartToolPlugin } from '../registry';
import type { DrawingVisualOrderDirection } from '../useDrawingCommands';
import {
  DRAWING_LOCK_LABELS,
  DRAWING_SETTINGS_LABEL,
  DRAWING_VISIBILITY_LABELS,
  REMOVE_DRAWING_LABEL,
} from './drawingCommandLabels';
import { DrawingMoreActionsButton } from './DrawingMoreActionsButton';
import { TOOLBAR_BUTTON_CLASS } from './drawingToolbarClasses';
import { drawingToolbarButtonOrder, type DrawingToolbarButtonId, type ToolbarTabStop } from './drawingToolbarButtons';
import { GripIcon, TOOLBAR_ICON_CLASS } from './drawingToolbarIcons';
import { QuickStyleControls } from './QuickStyleControls';
import { framePanelStyle, type DrawingToolbarPosition, type GripHandlers } from './useDrawingToolbarPosition';

/** Distance of the default position from the frame's top edge, in CSS px. */
const DEFAULT_TOP_INSET_PX = 12;
/** The inputs of a tool that declares no Inputs tab, which the quick-style controls then find no width in. */
const NO_TOOL_INPUTS: readonly SettingInputDefinition[] = [];
/** The commands of a tool that declares none of its own, which leave the More menu its paint-order commands. */
const NO_MENU_COMMANDS: readonly DrawingMenuCommand[] = [];
/** Arrow keys walk the buttons in reading order: right and left, with up and down as their vertical twins. */
const FOCUS_STEPS: ArrowSteps = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

export interface DrawingToolbarProps {
  readonly plugin: RegisteredChartToolPlugin;
  /** The settings the drawing is shown with, resolved against the tool's schema. */
  readonly settings: SettingValues;
  readonly position: DrawingToolbarPosition;
  readonly locked: boolean;
  readonly visible: boolean;
  readonly gripHandlers: GripHandlers;
  /** Attaches the panel element the drag measures against the chart frame. */
  readonly panelRef: Ref<HTMLDivElement>;
  /** The record of the drawing shown here, which its own commands are asked about; undefined while it is gone. */
  readonly record: ChartDrawingRecord | undefined;
  readonly onOpenSettings: () => void;
  readonly onToggleLock: () => void;
  readonly onToggleVisibility: () => void;
  readonly onRemove: () => void;
  /** Applies a settings edit to the drawing, one settings key at a time: a quick style or a menu command. */
  readonly onSettingsChange: (updates: SettingValues) => void;
  readonly onReplaceRecord: (action: DrawingRecordAction) => void;
  /** The text an inline edit last worked on, which the tool's own commands act from; null while none is known. */
  readonly lastEditTextKey: string | null;
  readonly onMoveVisualOrder: (direction: DrawingVisualOrderDirection) => void;
  readonly onClone: () => void;
}

/**
 * The floating toolbar of the selected drawing: move, the quick styles its tool declares, settings, lock,
 * visibility, remove and, for a tool with quick styles, the menu of the tool's own commands, its paint-order
 * commands and its copy command. It is a WAI-ARIA toolbar with one tab stop, so Tab enters on one button
 * and the arrow keys walk the rest.
 */
export function DrawingToolbar({
  plugin,
  settings,
  position,
  locked,
  visible,
  gripHandlers,
  panelRef,
  record,
  onOpenSettings,
  onToggleLock,
  onToggleVisibility,
  onRemove,
  onSettingsChange,
  onReplaceRecord,
  lastEditTextKey,
  onMoveVisualOrder,
  onClone,
}: DrawingToolbarProps) {
  const buttonOrder = drawingToolbarButtonOrder(plugin.toolbarStyle, settings);
  const [tabStopIndex, setTabStopIndex] = useState(0);
  /** 0 for the one button Tab reaches; every other button is reached with the arrow keys. */
  const tabStop = (button: DrawingToolbarButtonId): ToolbarTabStop => {
    const index = buttonOrder.indexOf(button);
    return {
      tabIndex: Math.min(tabStopIndex, buttonOrder.length - 1) === index ? 0 : -1,
      onFocus: () => setTabStopIndex(index),
    };
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = arrowStep(event.key, FOCUS_STEPS);
    if (step === undefined) {
      return;
    }
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const focusedIndex = buttons.indexOf(event.target as HTMLButtonElement);
    if (focusedIndex < 0) {
      return;
    }
    event.preventDefault();
    buttons[wrapIndex(focusedIndex, step, buttons.length)]?.focus();
  };
  const quickStyles = plugin.toolbarStyle;

  return (
    <div
      ref={panelRef}
      role="toolbar"
      aria-label="Drawing toolbar"
      className="drawing-toolbar"
      style={framePanelStyle(position, DEFAULT_TOP_INSET_PX)}
      onKeyDown={onKeyDown}
    >
      <CommandButton
        label="Move toolbar"
        className={`${TOOLBAR_BUTTON_CLASS} drawing-toolbar-grip`}
        {...tabStop('grip')}
        {...gripHandlers}
      >
        <GripIcon />
      </CommandButton>
      {quickStyles === undefined ? null : (
        <QuickStyleControls
          ids={quickStyles}
          inputs={plugin.inputs ?? NO_TOOL_INPUTS}
          settings={settings}
          onChange={onSettingsChange}
          tabStop={tabStop}
        />
      )}
      <CommandButton
        label={DRAWING_SETTINGS_LABEL}
        className={TOOLBAR_BUTTON_CLASS}
        {...tabStop('settings')}
        onClick={onOpenSettings}
      >
        <SettingsIcon className={TOOLBAR_ICON_CLASS} />
      </CommandButton>
      <ToggleCommandButton
        labels={DRAWING_LOCK_LABELS}
        offIcon={<LockOpenIcon className={TOOLBAR_ICON_CLASS} />}
        onIcon={<LockClosedIcon className={TOOLBAR_ICON_CLASS} />}
        pressed={locked}
        className={TOOLBAR_BUTTON_CLASS}
        {...tabStop('lock')}
        onClick={onToggleLock}
      />
      <ToggleCommandButton
        labels={DRAWING_VISIBILITY_LABELS}
        offIcon={<EyeIcon className={TOOLBAR_ICON_CLASS} />}
        onIcon={<EyeCrossedIcon className={TOOLBAR_ICON_CLASS} />}
        pressed={!visible}
        className={TOOLBAR_BUTTON_CLASS}
        {...tabStop('visibility')}
        onClick={onToggleVisibility}
      />
      <CommandButton
        label={REMOVE_DRAWING_LABEL}
        className={TOOLBAR_BUTTON_CLASS}
        {...tabStop('remove')}
        onClick={onRemove}
      >
        <TrashIcon className={TOOLBAR_ICON_CLASS} />
      </CommandButton>
      {quickStyles === undefined ? null : (
        <DrawingMoreActionsButton
          {...tabStop('more')}
          actions={plugin.moreActions ?? []}
          record={record}
          locked={locked}
          onReplaceRecord={onReplaceRecord}
          menuCommands={plugin.menuCommands ?? NO_MENU_COMMANDS}
          settings={settings}
          textKey={lastEditTextKey}
          onApplySettings={onSettingsChange}
          onMoveVisualOrder={onMoveVisualOrder}
          onClone={onClone}
        />
      )}
    </div>
  );
}
