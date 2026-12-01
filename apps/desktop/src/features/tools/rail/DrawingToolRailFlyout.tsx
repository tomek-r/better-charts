import { Fragment } from 'react';
import { StarIcon } from '../../../shared/ui/icons/StarIcon';
import { useAppPlatform } from '../../settings/AppSettingsProvider';
import { DrawingToolIcon } from './DrawingToolIcon';
import { useFavoriteDrawingTools } from '../favorites/favoriteDrawingTools';
import type { ChartToolId, RegisteredChartToolPlugin } from '../registry';

const FLYOUT_ROW_ICON_SIZE_PX = 18;

/** One run of consecutive members sharing a section: the heading they sit under, if they have one. */
interface FlyoutSection {
  readonly title: string | undefined;
  readonly members: RegisteredChartToolPlugin[];
}

/** The group's members split into the runs their sections make, keeping registry order inside each run. */
function sectionRuns(members: readonly RegisteredChartToolPlugin[]): FlyoutSection[] {
  const runs: FlyoutSection[] = [];
  for (const member of members) {
    const title = member.railGroup?.section;
    const run = runs.at(-1);
    if (run !== undefined && run.title === title) {
      run.members.push(member);
      continue;
    }
    runs.push({ title, members: [member] });
  }
  return runs;
}

/** The shortcut as the row writes it: Option on macOS, Alt elsewhere (and while the platform is unknown). */
function shortcutLabel(key: string, macos: boolean): string {
  return macos ? `⌥ ${key}` : `Alt+${key}`;
}

const FAVORITE_LABELS = { add: 'Add to favorites', remove: 'Remove from favorites' } as const;

interface FlyoutRowProps {
  readonly plugin: RegisteredChartToolPlugin;
  readonly active: boolean;
  readonly starred: boolean;
  readonly macos: boolean;
  readonly onPick: (tool: ChartToolId) => void;
  readonly onToggleFavorite: (id: string) => void;
}

/**
 * One tool of the flyout: the radio that activates it, and for a tool that places drawings the star that
 * puts it in the favorites bar. Starring keeps the menu open, so several tools can be starred in one visit.
 */
function FlyoutRow({ plugin, active, starred, macos, onPick, onToggleFavorite }: FlyoutRowProps) {
  const { id, label, shortcut, placesDrawings } = plugin;
  return (
    <div className="tool-flyout-item">
      <button
        type="button"
        role="menuitemradio"
        aria-checked={active}
        className={`tool-flyout-row${active ? ' selected' : ''}`}
        onClick={() => onPick(id)}
      >
        <DrawingToolIcon name={id} size={FLYOUT_ROW_ICON_SIZE_PX} />
        <span className="tool-flyout-label">{label}</span>
        {shortcut !== undefined && <span className="tool-flyout-shortcut">{shortcutLabel(shortcut.key, macos)}</span>}
      </button>
      {placesDrawings && (
        <button
          type="button"
          className={`tool-flyout-star${starred ? ' favorite' : ''}`}
          aria-label={starred ? FAVORITE_LABELS.remove : FAVORITE_LABELS.add}
          aria-pressed={starred}
          title={starred ? FAVORITE_LABELS.remove : FAVORITE_LABELS.add}
          onClick={() => onToggleFavorite(id)}
        >
          <StarIcon filled={starred} />
        </button>
      )}
    </div>
  );
}

interface DrawingToolRailFlyoutProps {
  /** The group's label, which also names the menu. */
  readonly label: string;
  readonly members: readonly RegisteredChartToolPlugin[];
  readonly activeChartToolId: ChartToolId;
  readonly onPick: (tool: ChartToolId) => void;
}

/**
 * The open flyout of one rail group: its tools in registry order, split into the runs their sections make.
 * A run after the first is separated by a divider, and a run that names a section carries its heading.
 */
export function DrawingToolRailFlyout({ label, members, activeChartToolId, onPick }: DrawingToolRailFlyoutProps) {
  const macos = useAppPlatform() === 'macos';
  const { favorites, toggleFavorite } = useFavoriteDrawingTools();
  return (
    <div className="tool-flyout" role="menu" aria-label={label}>
      {sectionRuns(members).map((section, index) => (
        <Fragment key={section.title ?? index}>
          {index > 0 && <div className="tool-flyout-divider" role="separator" />}
          {section.title !== undefined && (
            <div role="presentation" className="tool-flyout-section-header">
              {section.title}
            </div>
          )}
          {section.members.map((plugin) => (
            <FlyoutRow
              key={plugin.id}
              plugin={plugin}
              active={activeChartToolId === plugin.id}
              starred={favorites.includes(plugin.id)}
              macos={macos}
              onPick={onPick}
              onToggleFavorite={toggleFavorite}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}
