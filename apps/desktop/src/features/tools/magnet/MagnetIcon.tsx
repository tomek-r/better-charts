import type { MagnetMode } from '../../chart/engine/tools/magnet';

/** The stroke of the horseshoe outline, in the glyph's own 24-unit box. */
const STROKE_WIDTH = 1.6;

/** The horseshoe every magnet glyph is drawn from: two legs joined by the bottom arc, capped at the top. */
const HORSESHOE_PATHS = ['M5 4v9a7 7 0 0 0 14 0V4', 'M9 4v9a3 3 0 0 0 6 0V4', 'M5 4h4', 'M15 4h4'];

/** The bands across both legs of a strong magnet, which a weak one does not carry. */
const STRONG_BANDS = ['M5 7h4', 'M15 7h4'];

interface MagnetIconProps {
  readonly mode: MagnetMode;
  readonly size: number;
}

/** The paths of one mode's glyph: the bare horseshoe, and for a strong magnet its bands as well. */
function magnetPaths(mode: MagnetMode): readonly string[] {
  return mode === 'strong' ? [...HORSESHOE_PATHS, ...STRONG_BANDS] : HORSESHOE_PATHS;
}

/** The horseshoe magnet of one mode, in the rail's icon box: the two modes differ by the strong bands. */
export function MagnetIcon({ mode, size }: MagnetIconProps) {
  return (
    <svg
      className="drawing-tool-icon"
      data-icon={`magnet-${mode}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {magnetPaths(mode).map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}
