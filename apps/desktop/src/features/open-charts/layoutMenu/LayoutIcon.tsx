import type { ChartLayout } from '../../chart/layout/chartLayouts';
import { evenLayoutSizes, layoutPaneRects, type ChartPaneRect } from '../../chart/layout/chartLayoutSizes';

const ICON_VIEW_SIZE = 16;
const ICON_DRAW_SIZE = ICON_VIEW_SIZE - 1;
const ICON_HALF_PIXEL = 0.5;
const ICON_STROKE_WIDTH = 1;
const ICON_NUMBER_FONT_SIZE = 9;

interface IconBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function snapEdge(fraction: number): number {
  return Math.round(fraction * ICON_DRAW_SIZE) + ICON_HALF_PIXEL;
}

function iconBox(rect: ChartPaneRect): IconBox {
  const x = snapEdge(rect.left);
  const y = snapEdge(rect.top);
  return {
    x,
    y,
    width: snapEdge(rect.left + rect.width) - x,
    height: snapEdge(rect.top + rect.height) - y,
  };
}

function OutlineRect({ x, y, width, height }: IconBox) {
  return (
    <rect x={x} y={y} width={width} height={height} fill="none" stroke="currentColor" strokeWidth={ICON_STROKE_WIDTH} />
  );
}

function LayoutPaneShapes({ layout }: { readonly layout: ChartLayout }) {
  const boxes = layoutPaneRects(layout, evenLayoutSizes(layout)).map(iconBox);
  return (
    <>
      {boxes.map((box) => (
        <OutlineRect key={`${box.x}-${box.y}-${box.width}-${box.height}`} {...box} />
      ))}
    </>
  );
}

function LayoutNumberShape({ number }: { readonly number: number }) {
  return (
    <>
      <OutlineRect x={ICON_HALF_PIXEL} y={ICON_HALF_PIXEL} width={ICON_DRAW_SIZE} height={ICON_DRAW_SIZE} />
      <text
        x={ICON_VIEW_SIZE / 2}
        y={ICON_VIEW_SIZE / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fill="currentColor"
        fontSize={ICON_NUMBER_FONT_SIZE}
        fontWeight={700}
      >
        {number}
      </text>
    </>
  );
}

/** The layout drawn as its panes, or the outer box and count when the columns carry their number. */
export function LayoutIcon({ layout }: { readonly layout: ChartLayout }) {
  return (
    <svg
      className="layout-icon"
      viewBox={`0 0 ${ICON_VIEW_SIZE} ${ICON_VIEW_SIZE}`}
      aria-hidden="true"
      focusable="false"
    >
      {layout.iconNumber === undefined ? (
        <LayoutPaneShapes layout={layout} />
      ) : (
        <LayoutNumberShape number={layout.iconNumber} />
      )}
    </svg>
  );
}
