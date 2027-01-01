import type { ReactNode } from 'react';
import { OutlineIcon } from './OutlineIcon';
import { OBJECT_SETTINGS_ICON_PATHS } from './objectSettingsIcon';

import './canvas-icon.css';
import './scales-icon.css';
import './status-line-icon.css';

const PENCIL_GLYPH: ReactNode = (
  <>
    <path d="M4.5 19.5 5.7 15 16.4 4.3a2.4 2.4 0 0 1 3.3 3.3L9 18.3l-4.5 1.2Z" />
    <path d="M14.6 6.1l3.3 3.3" />
  </>
);

/** A pencil: the mark-making tool, the glyph the Canvas tab of the chart settings draws. */
export function CanvasIcon() {
  return <OutlineIcon className="canvas-icon">{PENCIL_GLYPH}</OutlineIcon>;
}

/** The same pencil in the colour its class names: the rename action of a watchlist section. */
export function PencilIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{PENCIL_GLYPH}</OutlineIcon>;
}

const CHECK_GLYPH: ReactNode = <path d="M5 12.5 9.5 17 19 7.5" />;

/** A tick: the mark a menu row carries beside the value it holds, and a ticked box in a dialog. */
export function CheckIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{CHECK_GLYPH}</OutlineIcon>;
}

const MORE_GLYPH: ReactNode = (
  <>
    <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </>
);

/** Three dots in a row: the menu of the commands left over, and the companion's position menu. */
export function MoreIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{MORE_GLYPH}</OutlineIcon>;
}

const UNDO_GLYPH: ReactNode = (
  <>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </>
);

/** A leftward arrow curving back over itself: the undo mark the chart header draws. */
export function UndoIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{UNDO_GLYPH}</OutlineIcon>;
}

const REDO_GLYPH: ReactNode = (
  <>
    <path d="M15 14 20 9l-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </>
);

/** The mirror of the undo mark: a rightward arrow curving back over itself, which redo draws. */
export function RedoIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{REDO_GLYPH}</OutlineIcon>;
}

const RESET_VIEW_GLYPH: ReactNode = (
  <>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" />
    <path d="M4.5 4.5V8.5H8.5" />
  </>
);

/** Counter-clockwise arrow: the "back to the starting view" mark. */
export function ResetViewIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{RESET_VIEW_GLYPH}</OutlineIcon>;
}

const SCALES_GLYPH: ReactNode = (
  <>
    <path d="M7 19.5V4.5" />
    <path d="M4.6 7.1 7 4.5l2.4 2.6" />
    <path d="M6.5 19.5H20" />
    <path d="M17.4 17.1 20 19.5l-2.6 2.4" />
  </>
);

/** An L-shaped price axis, an arrow head on each arm: the glyph the Scales and lines tab of the settings draws. */
export function ScalesIcon() {
  return <OutlineIcon className="scales-icon">{SCALES_GLYPH}</OutlineIcon>;
}

const TRADING_GLYPH: ReactNode = (
  <>
    <path d="M4 17.5 9.5 12l4 3.5L20 7.5" />
    <path d="M15.5 7.5H20V12" />
  </>
);

/** A rising zigzag with an arrow head: the glyph the Trading tab of the chart settings draws. */
export function TradingIcon() {
  return <OutlineIcon className="scales-icon">{TRADING_GLYPH}</OutlineIcon>;
}

const STATUS_LINE_GLYPH: ReactNode = (
  <>
    <path d="M3 5h18" />
    <path d="M3 10h15" />
    <path d="M3 15h12" />
    <path d="M3 20h9" />
  </>
);

/** A status line: four stacked strokes, each shorter than the one above. */
export function StatusLineIcon() {
  return <OutlineIcon className="status-line-icon">{STATUS_LINE_GLYPH}</OutlineIcon>;
}

/**
 * The settings icon: a hexagon around a hub, the outline the drawing toolbar and the Object tree draw.
 * The engine's price-scale corner button draws this same path.
 */
export const SETTINGS_ICON_PATH = OBJECT_SETTINGS_ICON_PATHS.join(' ');

const SETTINGS_GLYPH: ReactNode = <path d={SETTINGS_ICON_PATH} />;

/**
 * The settings icon: a hexagon around a hub, the same icon the drawing toolbar and the Object tree use.
 * Both subpaths are drawn as one `d`, so the corner button can hold the identical glyph.
 */
export function SettingsIcon({ className }: { className: string }) {
  return <OutlineIcon className={className}>{SETTINGS_GLYPH}</OutlineIcon>;
}
