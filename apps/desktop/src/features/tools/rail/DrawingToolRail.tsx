import { Fragment, useRef, useState } from 'react';
import { CHART_TOOL_PLUGINS, type ChartToolId, type RegisteredChartToolPlugin } from '../registry';
import { DrawingToolIcon } from './DrawingToolIcon';
import { DrawingToolRailGroup, type RailGroup } from './DrawingToolRailGroup';
import { RailButton } from './RailButton';
import { MagnetRailControl, MAGNET_RAIL_ID } from '../magnet/MagnetRailControl';
import { KeepDrawingRailButton } from '../keepDrawing/KeepDrawingRailButton';
import { LockRailControl, LOCK_RAIL_ID } from '../lock/LockRailControl';
import { HideRailControl, HIDE_RAIL_ID } from '../hide/HideRailControl';
import { RemoveRailControl, REMOVE_RAIL_ID } from '../remove/RemoveRailControl';
import type { RailMenuProps } from './RailMenuEntry';
import { RailControlIcon, type RailControlIconName } from './RailControlIcon';
import { useRailFlyout } from './useRailFlyout';
import { useChartDrawn, useSavedBarsShown } from '../../chart/useChartDrawn';
import { ZoomOutRailButton } from '../zoom/ZoomOutRailButton';

const DIRECT_BUTTON_ICON_SIZE_PX = 26;

/** The Zoom in tool: the Zoom out control stands right after that tool's entry, where the registry puts it. */
const ZOOM_IN_TOOL_ID: ChartToolId = 'zoom-in';

/** The rail control glyph a direct button draws in place of its own tool icon, by tool id. */
const DIRECT_BUTTON_CONTROL_GLYPH: Partial<Record<ChartToolId, RailControlIconName>> = {
  measure: 'ruler',
  'zoom-in': 'zoom-in',
};

/** A direct button's glyph: the rail control it shares a command with, or the tool's own icon. */
function DirectButtonIcon({ id }: { id: ChartToolId }) {
  const glyph = DIRECT_BUTTON_CONTROL_GLYPH[id];
  if (glyph !== undefined) {
    return <RailControlIcon name={glyph} size={DIRECT_BUTTON_ICON_SIZE_PX} />;
  }
  return <DrawingToolIcon name={id} size={DIRECT_BUTTON_ICON_SIZE_PX} />;
}

/** One rail entry: a flyout group, standing where its first member stands, or a lone button. */
type RailItem =
  | { readonly kind: 'group'; readonly group: RailGroup }
  | { readonly kind: 'direct'; readonly plugin: RegisteredChartToolPlugin };

/** Whether the entry places a drawing, which the pointers, Measure and the zoom do not. */
function placesDrawings(item: RailItem): boolean {
  const head = item.kind === 'group' ? item.group.members[0] : item.plugin;
  return head.placesDrawings;
}

/** Splits the registry into flyout groups and direct buttons, both in registry order. */
function railLayout(plugins: readonly RegisteredChartToolPlugin[]): RailItem[] {
  const items: RailItem[] = [];
  const groups = new Map<string, RailGroup>();
  for (const plugin of plugins) {
    const railGroup = plugin.railGroup;
    if (railGroup === undefined) {
      items.push({ kind: 'direct', plugin });
      continue;
    }
    const open = groups.get(railGroup.id);
    if (open !== undefined) {
      open.members.push(plugin);
      continue;
    }
    const group: RailGroup = { id: railGroup.id, label: railGroup.label, members: [plugin] };
    groups.set(railGroup.id, group);
    items.push({ kind: 'group', group });
  }
  return items;
}

const RAIL_LAYOUT = railLayout(CHART_TOOL_PLUGINS);

/** The group each member belongs to, so a pick is remembered on the group whose head it came from. */
const GROUP_OF_TOOL = new Map<ChartToolId, string>(
  RAIL_LAYOUT.flatMap((item) => {
    if (item.kind !== 'group') {
      return [];
    }
    const groupId = item.group.id;
    return item.group.members.map(({ id }): [ChartToolId, string] => [id, groupId]);
  }),
);

/** Whether a separator stands before the entry: one parts the entries that place drawings from those that do not. */
function startsRailSection(index: number): boolean {
  return index > 0 && placesDrawings(RAIL_LAYOUT[index]) !== placesDrawings(RAIL_LAYOUT[index - 1]);
}

/**
 * The seven menu props the rail hands one entry that switches something of its own: only one menu stands
 * open at a time, and only the arrow tab the pointer reveals shows beside its head.
 */
function railMenuProps(id: string, rail: ReturnType<typeof useRailFlyout>): RailMenuProps {
  return {
    menuOpen: rail.openGroupId === id,
    revealed: rail.revealedGroupId === id,
    onToggleMenu: () => rail.toggleFlyout(id),
    onCloseMenu: rail.closeFlyout,
    onReveal: () => rail.setRevealedGroupId(id),
    onRevealEnd: () => rail.setRevealedGroupId(null),
    onRegisterHead: (element) => rail.registerHead(id, element),
  };
}

/**
 * Compact tool rail built from the tool registry (`CHART_TOOL_PLUGINS`): plugins sharing a
 * `railGroup` sit behind one button with a flyout; every other plugin gets a direct button.
 * Both keep the registry order, with a separator on either side of the tools that place
 * drawings.
 *
 * A group's button shows the active member; while none of its members is active it shows the
 * one the group picked last, and before the first pick its first member. The arrow tab beside
 * it always opens the group's menu. The chevron is drawn pointing at the menu; while the menu
 * is open CSS rotates it 180 degrees to point back at the rail. Picking a row makes that tool
 * active. Escape closes the menu — and only the menu — returning focus to the group's icon and
 * taking the chevron away with it; a click outside closes it too. The tab is revealed by the
 * pointer, so it reappears on the next hover.
 *
 * The Zoom out control follows the Zoom in tool and stands only while the chart can step a zoom back; it is a
 * control and no tool, so the active tool stays put, as with the switches below.
 * The magnet, the stay-in-drawing switch, the lock and the hide close the rail behind a separator of their own, and
 * the remove objects entry follows behind another. The magnet's head switches the magnet on and off, the lock's
 * head switches the lock its mode names, and the hide's head hides or shows the part its mode names, each with its
 * own menu behind the arrow tab beside it; none is a drawing tool, so the active tool stays put. The
 * stay-in-drawing switch has no menu: pressed, a finished drawing keeps its tool active instead of returning to the
 * pointer. The remove objects entry's head and arrow tab open its menu of removals.
 */
export function DrawingToolRail({
  activeChartToolId,
  onPick,
}: {
  activeChartToolId: ChartToolId;
  onPick: (tool: ChartToolId) => void;
}) {
  /** Hidden while no chart is drawn: the tools would have nothing to act on. */
  const chartDrawn = useChartDrawn();
  const savedBarsShown = useSavedBarsShown();
  const railWaiting = !chartDrawn && !savedBarsShown;
  const railInert = !chartDrawn && savedBarsShown;
  const railRef = useRef<HTMLElement>(null);
  const rail = useRailFlyout(railRef);
  const { openGroupId, revealedGroupId, setRevealedGroupId, closeFlyout, toggleFlyout, registerHead } = rail;
  /** The member each group picked last: the head names it whenever no member of that group is active. */
  const [lastPickedByGroup, setLastPickedByGroup] = useState<Record<string, ChartToolId>>({});
  const pick = (tool: ChartToolId) => {
    const groupId = GROUP_OF_TOOL.get(tool);
    if (groupId !== undefined) {
      setLastPickedByGroup((current) => ({ ...current, [groupId]: tool }));
    }
    closeFlyout();
    onPick(tool);
  };
  return (
    <nav
      className={`tool-rail${railWaiting ? ' tool-rail-waiting' : ''}`}
      aria-label="Drawing tools"
      ref={railRef}
      inert={railInert}
    >
      {RAIL_LAYOUT.map((item, index) => (
        <Fragment key={item.kind === 'group' ? `group-${item.group.id}` : `tool-${item.plugin.id}`}>
          {startsRailSection(index) && <span className="tool-rail-sep" aria-hidden="true" />}
          {item.kind === 'group' ? (
            <DrawingToolRailGroup
              group={item.group}
              activeChartToolId={activeChartToolId}
              lastPickedId={lastPickedByGroup[item.group.id]}
              flyoutOpen={openGroupId === item.group.id}
              revealed={revealedGroupId === item.group.id}
              onToggleFlyout={toggleFlyout}
              onReveal={setRevealedGroupId}
              onRegisterHead={registerHead}
              onPick={pick}
            />
          ) : (
            <>
              <RailButton
                label={item.plugin.label}
                active={activeChartToolId === item.plugin.id}
                onPress={() => pick(item.plugin.id)}
              >
                <DirectButtonIcon id={item.plugin.id} />
              </RailButton>
              {item.plugin.id === ZOOM_IN_TOOL_ID && <ZoomOutRailButton />}
            </>
          )}
        </Fragment>
      ))}
      <span className="tool-rail-sep" aria-hidden="true" />
      <MagnetRailControl {...railMenuProps(MAGNET_RAIL_ID, rail)} />
      <KeepDrawingRailButton />
      <LockRailControl {...railMenuProps(LOCK_RAIL_ID, rail)} />
      <HideRailControl {...railMenuProps(HIDE_RAIL_ID, rail)} />
      <span className="tool-rail-sep" aria-hidden="true" />
      <RemoveRailControl {...railMenuProps(REMOVE_RAIL_ID, rail)} />
    </nav>
  );
}
