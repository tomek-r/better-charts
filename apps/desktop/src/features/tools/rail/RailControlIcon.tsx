import type { ReactNode } from 'react';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { RailIconFrame } from './RailIconFrame';

/** Every glyph the rail's controls draw, named for what it shows. */
export type RailControlIconName =
  | 'lock-open'
  | 'lock-closed'
  | 'eye'
  | 'eye-crossed'
  | 'magnet-weak'
  | 'magnet-strong'
  | 'keep-drawing'
  | 'ruler'
  | 'zoom-in'
  | 'zoom-out'
  | 'remove';

/** The size the rail's crisp glyphs are drawn at: the 26-unit box drawn at 26 px fills whole pixels. */
export const RAIL_CONTROL_ICON_SIZE_PX = 26;

/** The frame every control glyph is drawn in, in the drawing tools' crisp style. */
const RAIL_CONTROL_FRAME: Omit<ChartToolIconSpec, 'node'> = {
  viewBox: '0 0 26 26',
  strokeWidth: 1,
  linecap: 'butt',
  linejoin: 'miter',
};

/** The lock's body and keyhole, which both locks share: the shackle above it is what differs. */
const LOCK_BODY = (
  <>
    <rect x="5.5" y="11.5" width="15" height="10" rx="1.5" />
    <path d="M13 15v3" strokeWidth={2} />
  </>
);

/** The eye's lids and pupil, which the crossed eye strikes through. */
const EYE_OUTLINE = (
  <>
    <path d="M3.5 13C6 8.6 9.3 6.5 13 6.5s7 2.1 9.5 6.5c-2.5 4.4-5.8 6.5-9.5 6.5S6 17.4 3.5 13z" />
    <circle cx="13" cy="13" r="3.5" />
  </>
);

/** The magnet's horseshoe: two legs joined by the top arc, squared off at the tips. */
const HORSESHOE = <path d="M5.5 21.5v-9a7.5 7.5 0 0 1 15 0v9h-5v-9a2.5 2.5 0 0 0-5 0v9z" />;

/** The magnifier's lens and handle, which both zooms share. */
const LENS = (
  <>
    <circle cx="11.5" cy="11.5" r="7" />
    <path d="M16.5 16.5l5 5" />
  </>
);

/** Each glyph by name: the shared parts above, plus what makes one glyph of a pair its own. */
const RAIL_CONTROL_GLYPHS: Record<RailControlIconName, ReactNode> = {
  'lock-closed': (
    <>
      {LOCK_BODY}
      <path d="M9.5 11.5V8a3.5 3.5 0 0 1 7 0v3.5" />
    </>
  ),
  'lock-open': (
    <>
      {LOCK_BODY}
      <path d="M9.5 11.5V7a3.5 3.5 0 0 1 6.8-1.2" />
    </>
  ),
  eye: EYE_OUTLINE,
  'eye-crossed': (
    <>
      {EYE_OUTLINE}
      <path d="M5.5 20.5l15-15" />
    </>
  ),
  'magnet-weak': (
    <>
      {HORSESHOE}
      <path d="M5.5 17.5h5M15.5 17.5h5" />
    </>
  ),
  'magnet-strong': (
    <>
      {HORSESHOE}
      <path d="M5.5 17.5h5v4h-5zM15.5 17.5h5v4h-5z" fill="currentColor" />
    </>
  ),
  'keep-drawing': (
    <>
      <path d="M4.5 18.5v-3l9-9 3 3-9 9zM11.5 8.5l3 3" />
      <rect x="14.5" y="17.5" width="8" height="5" rx="0.5" />
      <path d="M16.5 17.5v-1.5a2 2 0 0 1 4 0v1.5" />
    </>
  ),
  ruler: (
    <>
      <path d="M2.5 16.5L16.5 2.5L23.5 9.5L9.5 23.5z" />
      <path d="M6 13l3.5 3.5M9.5 9.5l2 2M13 6l3.5 3.5" />
    </>
  ),
  'zoom-in': (
    <>
      {LENS}
      <path d="M8 11.5h7M11.5 8v7" />
    </>
  ),
  'zoom-out': (
    <>
      {LENS}
      <path d="M8 11.5h7" />
    </>
  ),
  remove: <path d="M5.5 7.5h15M10.5 7.5v-2h5v2M7.5 7.5l1 14h9l1-14M11.5 11.5v6M14.5 11.5v6" />,
};

/** One rail control's glyph, in the rail's icon box: the magnet, lock, hide and the rest of the rail. */
export function RailControlIcon({
  name,
  size = RAIL_CONTROL_ICON_SIZE_PX,
}: {
  name: RailControlIconName;
  size?: number;
}) {
  return <RailIconFrame name={name} size={size} spec={{ ...RAIL_CONTROL_FRAME, node: RAIL_CONTROL_GLYPHS[name] }} />;
}
