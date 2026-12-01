import { OutlineIcon } from '../../../shared/ui/icons/OutlineIcon';

/** The class every toolbar glyph carries: drawing-toolbar.css sizes it for its 32 px button. */
export const TOOLBAR_ICON_CLASS = 'drawing-toolbar-icon';

/** The grip's two dot columns and three dot rows, in the icon's 24 unit frame. */
const GRIP_DOT_COLUMNS = [9, 15];
const GRIP_DOT_ROWS = [6, 12, 18];

const GRIP_DOTS = (
  <>
    {GRIP_DOT_COLUMNS.map((cx) =>
      GRIP_DOT_ROWS.map((cy) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.2" fill="currentColor" stroke="none" />
      )),
    )}
  </>
);

/** The grip that drags the toolbar: six dots in two columns. */
export function GripIcon() {
  return <OutlineIcon className={TOOLBAR_ICON_CLASS}>{GRIP_DOTS}</OutlineIcon>;
}

/** A pencil: the tool that colours a line. */
const LINE_COLOR_GLYPH = (
  <>
    <path d="M4.5 19.5h3l10-10-3-3-10 10Z" />
    <path d="M14.5 6.5 17.5 3.5l3 3-3 3" />
  </>
);

/** The bucket that fills a shape. */
const FILL_COLOR_GLYPH = (
  <>
    <path d="M5 11.5 11.5 5l7 7-6.5 6.5a2 2 0 0 1-2.8 0L5 14.3a2 2 0 0 1 0-2.8Z" />
    <path d="M9 8.5 15.5 15" />
    <path d="M19.5 16.5s1.5 1.8 1.5 2.8a1.5 1.5 0 0 1-3 0c0-1 1.5-2.8 1.5-2.8Z" />
  </>
);

/** A capital T: the colour of a drawing's text. */
const TEXT_COLOR_GLYPH = <path d="M5.5 6.5h13M12 6.5V19.5" />;

/** Three dots in a row, for the menu of the commands left over. */
const MORE_GLYPH = (
  <>
    <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </>
);

/** The quick-style glyphs: they sit over the colour bar their button paints. */
export function LineColorIcon() {
  return <OutlineIcon className={TOOLBAR_ICON_CLASS}>{LINE_COLOR_GLYPH}</OutlineIcon>;
}

export function FillColorIcon() {
  return <OutlineIcon className={TOOLBAR_ICON_CLASS}>{FILL_COLOR_GLYPH}</OutlineIcon>;
}

export function TextColorIcon() {
  return <OutlineIcon className={TOOLBAR_ICON_CLASS}>{TEXT_COLOR_GLYPH}</OutlineIcon>;
}

/** The menu of the drawing's remaining commands. */
export function MoreIcon() {
  return <OutlineIcon className={TOOLBAR_ICON_CLASS}>{MORE_GLYPH}</OutlineIcon>;
}
