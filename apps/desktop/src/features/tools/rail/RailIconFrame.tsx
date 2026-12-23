import type { ChartToolIconSpec } from '../chartToolPlugin';

/** The class style hooks and end-to-end tests find a rail icon's `<svg>` by. */
const ICON_CLASS = 'drawing-tool-icon';

/** The drawing tools' frame, which a spec that leaves any of its parts out falls back to. */
const FALLBACK_VIEW_BOX = '0 0 24 24';
const FALLBACK_STROKE_WIDTH = 2.2;
const FALLBACK_LINECAP = 'round';
const FALLBACK_LINEJOIN = 'round';

/**
 * The `<svg>` of one rail icon: the icon class and data icon every rail glyph carries, drawn in the box
 * and stroke its spec names, with the drawing tools' frame for whatever the spec leaves out.
 */
export function RailIconFrame({
  name,
  size,
  className,
  spec,
}: {
  name: string;
  size: number;
  className?: string;
  spec: ChartToolIconSpec;
}) {
  return (
    <svg
      className={`${ICON_CLASS}${className ? ` ${className}` : ''}`}
      data-icon={name}
      width={size}
      height={size}
      viewBox={spec.viewBox ?? FALLBACK_VIEW_BOX}
      fill="none"
      stroke="currentColor"
      strokeWidth={spec.strokeWidth ?? FALLBACK_STROKE_WIDTH}
      strokeLinecap={spec.linecap ?? FALLBACK_LINECAP}
      strokeLinejoin={spec.linejoin ?? FALLBACK_LINEJOIN}
      aria-hidden="true"
      focusable="false"
    >
      {spec.node}
    </svg>
  );
}
