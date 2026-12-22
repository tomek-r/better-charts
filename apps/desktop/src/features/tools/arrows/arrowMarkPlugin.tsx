import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec, ChartToolPlugin } from '../chartToolPlugin';
import { screenPointOf } from '../geometry/anchorPoint';
import { drawFillPolygon } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { markBodyOutline, markHits, markTextAt, type ArrowMarkFacing } from './arrowGeometry';
import {
  createArrowDrawingPlugin,
  paintArrowText,
  readArrowColor,
  type ArrowDrawingGeometry,
} from './arrowMarkerPlugin';

/**
 * The two arrow marks: the up mark, whose body hangs below the tip one press places, and the down mark, which
 * is its mirror. They differ only in which way they point and in the colour they start in, so one factory builds
 * both: the body is filled in the arrow's colour and the text stands centred beyond the stem, on the body's side.
 */

/** The colour the up mark starts in, and the colour of its text. */
const MARK_UP_COLOR = '#4caf50';

/** The colour the down mark starts in, and the colour of its text. */
const MARK_DOWN_COLOR = '#f23645';

/** The size a mark's text starts at, in pane CSS px, written plain. */
const MARK_TEXT_SIZE = 14;

/** What one arrow mark declares: its identity, which way it points and the colour it starts in. */
interface ArrowMarkIdentity<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: ChartToolIconSpec;
  readonly facing: ArrowMarkFacing;
  readonly color: string;
}

export const arrowMarkUpPlugin: ChartToolPlugin<'arrowMarkUp'> = arrowMarkPluginOf({
  id: 'arrowMarkUp',
  label: 'Arrow mark up',
  facing: 'up',
  color: MARK_UP_COLOR,
  icon: {
    node: (
      <>
        <path d="M13 20V7" />
        <path d="M8 12l5-5 5 5" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

export const arrowMarkDownPlugin: ChartToolPlugin<'arrowMarkDown'> = arrowMarkPluginOf({
  id: 'arrowMarkDown',
  label: 'Arrow mark down',
  facing: 'down',
  color: MARK_DOWN_COLOR,
  icon: {
    node: (
      <>
        <path d="M13 6V19" />
        <path d="M8 14l5 5 5-5" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
});

/** One arrow mark assembled: its body and its text painted where its facing places them. */
function arrowMarkPluginOf<Id extends string>(identity: ArrowMarkIdentity<Id>): ChartToolPlugin<Id> {
  const geometry: ArrowDrawingGeometry = {
    paint: (target, context) => paintMark(target, context, identity.facing),
    hitTest: (x, y, context) => hitsMark(x, y, context, identity.facing),
  };
  return createArrowDrawingPlugin(
    {
      id: identity.id,
      label: identity.label,
      icon: identity.icon,
      color: identity.color,
      pointCount: 1,
      text: { fontSize: MARK_TEXT_SIZE, bold: false },
    },
    geometry,
  );
}

/** The mark on the pane: its body in the arrow's colour, then its text beyond the stem. */
function paintMark(target: ChartDrawingPaintTarget, context: GeometricDrawingContext, facing: ArrowMarkFacing): void {
  const tip = markTipOf(context);
  if (tip === null) {
    return;
  }
  drawFillPolygon(target.context, markBodyOutline(tip, facing), readArrowColor(context.settings));
  paintArrowText(context, target, markTextAt(tip, facing));
}

/** Whether a press selects the mark: inside the box its head and its stem cover. */
function hitsMark(x: number, y: number, context: GeometricDrawingContext, facing: ArrowMarkFacing): boolean {
  const tip = markTipOf(context);
  return tip !== null && markHits(x, y, tip, facing);
}

/** The mark's one anchor, the tip the press names, or null while the scale cannot place it. */
function markTipOf(context: GeometricDrawingContext): PanePoint | null {
  const [anchor] = context.anchors;
  return anchor === undefined ? null : screenPointOf(context.host.geometry, anchor, 'timePrice');
}
