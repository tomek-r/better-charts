import { useChartSettings } from '../../chart/chartSettings/ChartSettingsProvider';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import type { ChartDrawings, ChartLayerEntry } from '../../chart/engine/drawings/chartDrawings';
import { useIndicatorRowCommands } from '../../indicators/useIndicatorCommands';
import { RailControlIcon } from '../rail/RailControlIcon';
import { RailFlyout } from '../rail/RailFlyout';
import { RailMenuEntry, type RailMenuProps } from '../rail/RailMenuEntry';
import { useChartDrawingsSnapshot } from '../useChartDrawingsSnapshot';
import { MenuSwitch } from '../../../shared/ui/popup/MenuSwitch';
import { useRemoveObjects } from './removeSettings';

/** The rail's id for the remove entry, which the one-open-menu state keys on and its wrapper goes by. */
export const REMOVE_RAIL_ID = 'remove';

/** The entry's name, which its head, its menu and the words of its rows carry. */
const REMOVE_LABEL = 'Remove objects';

/** The switch row that lets removing drawings take the locked ones too. */
const ALWAYS_REMOVE_LOCKED_LABEL = 'Always remove locked drawings';

/** The drawings of a chart that is not there yet: the same empty list every read. */
const NO_LAYERS: readonly ChartLayerEntry[] = [];

const subscribeToLayers = (drawings: ChartDrawings, onLayersChanged: () => void) =>
  drawings.subscribeLayerList(onLayersChanged);

const readLayers = (drawings: ChartDrawings) => drawings.layerList();

/** How many drawings the chart holds, split by whether a lock keeps them out of a remove. */
interface DrawingCounts {
  readonly unlocked: number;
  readonly locked: number;
}

function countDrawings(layers: readonly ChartLayerEntry[]): DrawingCounts {
  let unlocked = 0;
  let locked = 0;
  for (const layer of layers) {
    if (layer.kind !== 'drawing') {
      continue;
    }
    if (layer.record.locked) {
      locked += 1;
    } else {
      unlocked += 1;
    }
  }
  return { unlocked, locked };
}

/** `count` with its noun singular or plural, e.g. "1 drawing" and "2 drawings". */
function counted(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function removeDrawingsLabel(drawings: number): string {
  return drawings === 0 ? 'Remove drawings' : `Remove ${counted(drawings, 'drawing', 'drawings')}`;
}

function removeIndicatorsLabel(indicators: number): string {
  return indicators === 0 ? 'Remove indicators' : `Remove ${counted(indicators, 'indicator', 'indicators')}`;
}

function removeBothLabel(drawings: number, indicators: number): string {
  if (drawings === 0 || indicators === 0) {
    return 'Remove drawings and indicators';
  }
  return `Remove ${counted(drawings, 'drawing', 'drawings')} and ${counted(indicators, 'indicator', 'indicators')}`;
}

interface RemoveRowProps {
  readonly label: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}

/** One remove row: disabled while it has nothing to remove, and closing the menu once it removed its part. */
function RemoveRow({ label, disabled, onRemove }: RemoveRowProps) {
  return (
    <button type="button" role="menuitem" disabled={disabled} className="tool-flyout-row" onClick={onRemove}>
      <span className="tool-flyout-label">{label}</span>
    </button>
  );
}

interface RemoveMenuProps {
  readonly onCloseMenu: () => void;
}

/** The remove menu: the three removals with their counts, then the switch for locked drawings. */
function RemoveMenu({ onCloseMenu }: RemoveMenuProps) {
  const layers = useChartDrawingsSnapshot(subscribeToLayers, readLayers, NO_LAYERS);
  const { settings } = useChartSettings();
  const { chart } = useChartResources();
  const { removeAll: removeAllIndicators } = useIndicatorRowCommands();
  const { alwaysRemoveLocked, toggleAlwaysRemoveLocked } = useRemoveObjects();
  const drawingCounts = countDrawings(layers);
  const drawingCount = alwaysRemoveLocked ? drawingCounts.unlocked + drawingCounts.locked : drawingCounts.unlocked;
  const indicatorCount = settings.indicators.length;
  const deleteAllDrawings = () => {
    chart.current?.drawings.deleteAll({ includeLocked: alwaysRemoveLocked });
  };
  const removeDrawings = () => {
    deleteAllDrawings();
    onCloseMenu();
  };
  const removeIndicators = () => {
    removeAllIndicators();
    onCloseMenu();
  };
  const removeBoth = () => {
    deleteAllDrawings();
    removeAllIndicators();
    onCloseMenu();
  };
  return (
    <RailFlyout label={REMOVE_LABEL}>
      <RemoveRow label={removeDrawingsLabel(drawingCount)} disabled={drawingCount === 0} onRemove={removeDrawings} />
      <RemoveRow
        label={removeIndicatorsLabel(indicatorCount)}
        disabled={indicatorCount === 0}
        onRemove={removeIndicators}
      />
      <RemoveRow
        label={removeBothLabel(drawingCount, indicatorCount)}
        disabled={drawingCount === 0 || indicatorCount === 0}
        onRemove={removeBoth}
      />
      <div className="tool-flyout-divider" role="separator" />
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={alwaysRemoveLocked}
        className="tool-flyout-row"
        onClick={toggleAlwaysRemoveLocked}
      >
        <span className="tool-flyout-label">{ALWAYS_REMOVE_LOCKED_LABEL}</span>
        <MenuSwitch />
      </button>
    </RailFlyout>
  );
}

/**
 * The remove objects rail entry: the head opens the menu like the arrow tab beside it, and the menu removes
 * the drawings, the saved indicators or both, counting them while it is open. The entry is no drawing tool,
 * so pressing any of it leaves the active tool where it was.
 */
export function RemoveRailControl({ menuOpen, onCloseMenu, ...rail }: RailMenuProps) {
  return (
    <RailMenuEntry
      groupId={REMOVE_RAIL_ID}
      menuOpen={menuOpen}
      head={{
        label: REMOVE_LABEL,
        title: REMOVE_LABEL,
        icon: <RailControlIcon name="remove" />,
        active: false,
        kind: 'menu',
        onPress: rail.onToggleMenu,
      }}
      {...rail}
    >
      <RemoveMenu onCloseMenu={onCloseMenu} />
    </RailMenuEntry>
  );
}
