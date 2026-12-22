import { DrawingToolIcon } from './DrawingToolIcon';
import { DrawingToolRailFlyout } from './DrawingToolRailFlyout';
import { RailSplitButton } from './RailSplitButton';
import type { ChartToolId, RegisteredChartToolPlugin } from '../registry';

const GROUP_ICON_SIZE_PX = 22;

export interface RailGroup {
  id: string;
  label: string;
  members: RegisteredChartToolPlugin[];
}

interface DrawingToolRailGroupProps {
  readonly group: RailGroup;
  readonly activeChartToolId: ChartToolId;
  /** The member this group activated last, which its head names while no member of it is active. */
  readonly lastPickedId: ChartToolId | undefined;
  readonly flyoutOpen: boolean;
  readonly revealed: boolean;
  readonly onToggleFlyout: (groupId: string) => void;
  readonly onReveal: (groupId: string | null) => void;
  readonly onRegisterHead: (groupId: string, element: HTMLButtonElement | null) => void;
  readonly onPick: (tool: ChartToolId) => void;
}

/**
 * One rail group: the icon of its current member, the arrow tab and, while open, the menu.
 *
 * The members decide what the head does. A pointer group's head and its tab both open the menu, the
 * way they always have. A drawing group's head activates the tool it shows, like a direct button,
 * and the tab beside it opens the menu of the group's other tools.
 */
export function DrawingToolRailGroup({
  group,
  activeChartToolId,
  lastPickedId,
  flyoutOpen,
  revealed,
  onToggleFlyout,
  onReveal,
  onRegisterHead,
  onPick,
}: DrawingToolRailGroupProps) {
  // The member the group's button represents: the active one, else the one the group picked last,
  // else its first — so the icon always names what the group is doing, or would do.
  const activeMember = group.members.find((member) => member.id === activeChartToolId);
  const lastPicked = group.members.find((member) => member.id === lastPickedId);
  const groupHead = activeMember ?? lastPicked ?? group.members[0];
  /** A pointer group's head opens its menu; a drawing group's head picks the tool it shows. */
  const headOpensMenu = !groupHead.placesDrawings;
  const activateHead = () => {
    if (headOpensMenu) {
      onToggleFlyout(group.id);
      return;
    }
    onPick(groupHead.id);
  };
  return (
    <div className="tool-rail-group" data-tool-group={group.id}>
      <RailSplitButton
        head={{
          label: group.label,
          title: groupHead.label,
          icon: <DrawingToolIcon name={groupHead.id} size={GROUP_ICON_SIZE_PX} />,
          active: activeMember !== undefined,
          kind: headOpensMenu ? 'menu' : 'switch',
          onPress: activateHead,
        }}
        headRef={(element) => {
          onRegisterHead(group.id, element);
        }}
        menuOpen={flyoutOpen}
        revealed={revealed}
        onPressArrow={() => onToggleFlyout(group.id)}
        onReveal={() => onReveal(group.id)}
        onRevealEnd={() => onReveal(null)}
      />
      {flyoutOpen && (
        <DrawingToolRailFlyout
          label={group.label}
          members={group.members}
          activeChartToolId={activeChartToolId}
          onPick={onPick}
        />
      )}
    </div>
  );
}
