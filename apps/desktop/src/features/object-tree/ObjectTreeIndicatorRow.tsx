import { useRef, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import type { SavedIndicator } from '../chart/chartSettings/savedIndicators';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { resolveSettingValues } from '../chart/engine/settings/settingsSchema';
import {
  INDICATOR_SETTINGS_LABEL,
  INDICATOR_VISIBILITY_LABELS,
  REMOVE_INDICATOR_LABEL,
} from '../chart/engine/legend/indicatorLegendLabels';
import { IndicatorLineIcon } from '../indicators/indicatorIcons';
import { indicatorLegendTitle } from '../indicators/indicatorLegendTitle';
import { useOpenIndicatorSettings } from '../indicators/IndicatorSettingsProvider';
import { actionsMenuAtPointer } from '../indicators/indicatorActionsMenu/indicatorActionsMenuRequest';
import { useOpenIndicatorActionsMenu } from '../indicators/indicatorActionsMenu/IndicatorActionsMenuProvider';
import type { RegisteredChartIndicatorPlugin } from '../indicators/registry';
import { useIndicatorRowCommands } from '../indicators/useIndicatorCommands';
import { CommandButton } from '../../shared/ui/button/CommandButton';
import { SettingsIcon } from '../../shared/ui/icons/sharedIcons';
import {
  ObjectTreeRemoveButton,
  ObjectTreeVisibilityButton,
  ROW_ACTION_CLASS,
  ROW_ACTION_ICON_CLASS,
} from './objectTreeRowActions';
import { presentWhileTrue } from './objectTreeRowAttributes';
import { ROW_NAME_CLASS } from './objectTreeRowFocus';
import type { RowReorder } from './useLayerReorder';

export interface ObjectTreeIndicatorRowProps {
  readonly saved: SavedIndicator;
  /** The registry entry that drew the indicator: the row names it as the legend does and edits it. */
  readonly plugin: RegisteredChartIndicatorPlugin;
  /**
   * The drag and Alt+Arrow reordering of its pane's rows; absent for an own pane's row while its pane holds no
   * drawing.
   */
  readonly reorder?: RowReorder;
}

/** The unsubscribe of a chart that is not there yet; React calls the answer, so it is a function. */
const stopListening = (): void => undefined;

/**
 * One indicator of the object tree, named as the chart's legend names it. A click on its name selects it,
 * which frames its legend row and draws its handles; a double click opens its settings and Delete or
 * Backspace on its name detaches it, while the three small buttons beside it open its settings, hide or
 * show it and remove it. A right press on the row, like the legend row's More button, opens its actions
 * menu. A row of the price pane also drags, and moves with Alt+Arrow, among its pane's rows, unless the
 * indicators lock holds it in place: then no drag and no Alt+Arrow moves it, and a plain arrow still walks
 * focus off it.
 */
export function ObjectTreeIndicatorRow({ saved, plugin, reorder }: ObjectTreeIndicatorRowProps) {
  const openIndicatorSettings = useOpenIndicatorSettings();
  const openIndicatorActionsMenu = useOpenIndicatorActionsMenu();
  const commands = useIndicatorRowCommands();
  const { chart } = useChartResources();
  // Selecting a row drops the drawing selection, as a click on it in the chart would.
  const selectIndicator = (instanceId: string) => chart.current?.indicatorSelection.select(instanceId);
  // The chart's own selection stays the one owner and this only reads it; a chart that is not there yet
  // selects nothing.
  const subscribe = (onChange: () => void) => chart.current?.indicatorSelection.subscribe(onChange) ?? stopListening;
  const read = () => chart.current?.indicatorSelection.selected() ?? null;
  const selectedInstanceId = useSyncExternalStore(subscribe, read);
  const nameRef = useRef<HTMLButtonElement>(null);
  const name = indicatorLegendTitle(saved.definitionId, resolveSettingValues(plugin, saved.settings));
  const hidden = saved.hidden === true;
  const selected = selectedInstanceId === saved.instanceId;

  const openSettings = () => openIndicatorSettings(saved.instanceId);
  const remove = () => commands.remove(saved.instanceId);
  const select = () => selectIndicator(saved.instanceId);
  const openActionsMenu = (event: MouseEvent<HTMLLIElement>) => {
    event.preventDefault();
    if (nameRef.current === null) {
      return;
    }
    openIndicatorActionsMenu(actionsMenuAtPointer(saved.instanceId, event, nameRef.current));
  };
  const onNameKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Delete' && event.key !== 'Backspace') {
      reorder?.onNameKeyDown(event);
      return;
    }
    event.preventDefault();
    // The selection's own shortcut must not read the key again from the row that already removed it.
    event.stopPropagation();
    remove();
  };

  return (
    <li
      className="object-tree-row object-tree-indicator-row"
      data-instance-id={saved.instanceId}
      data-selected={presentWhileTrue(selected)}
      data-hidden={presentWhileTrue(hidden)}
      onContextMenu={openActionsMenu}
      {...reorder?.listItemProps}
    >
      <button
        ref={nameRef}
        type="button"
        className={ROW_NAME_CLASS}
        aria-current={presentWhileTrue(selected)}
        onClick={select}
        onDoubleClick={openSettings}
        onKeyDown={onNameKeyDown}
      >
        <IndicatorLineIcon className="object-tree-row-icon" />
        <span className="object-tree-row-label" title={name}>
          {name}
        </span>
      </button>
      <div className="object-tree-row-actions">
        <CommandButton className={ROW_ACTION_CLASS} label={INDICATOR_SETTINGS_LABEL} onClick={openSettings}>
          <SettingsIcon className={ROW_ACTION_ICON_CLASS} />
        </CommandButton>
        <ObjectTreeVisibilityButton
          labels={INDICATOR_VISIBILITY_LABELS}
          hidden={hidden}
          onToggle={() => commands.setHidden(saved.instanceId, !hidden)}
        />
        <ObjectTreeRemoveButton label={REMOVE_INDICATOR_LABEL} onRemove={remove} />
      </div>
    </li>
  );
}
