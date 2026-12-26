// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  EyeCrossedIcon,
  EyeIcon,
  LockClosedIcon,
  LockOpenIcon,
  TrashIcon,
} from '../src/shared/ui/icons/drawingActionIcons';

afterEach(cleanup);

/** The class the caller hands the icon, which the frame it draws must carry whole. */
const ICON_CLASS = 'drawing-action-icon size-4';

type IconComponent = ComponentType<{ className: string }>;

/** One element of a glyph: its tag and every attribute it carries. */
interface GlyphElement {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
}

/** One icon under test and the glyph its component draws, in document order. */
interface IconCase {
  readonly name: string;
  readonly Icon: IconComponent;
  readonly glyph: readonly GlyphElement[];
}

/** A path stroke of a glyph, named by its `d`. */
function pathOf(d: string): GlyphElement {
  return { tag: 'path', attributes: { d } };
}

/** The body both locks share; the shackle above it is what tells them apart. */
const LOCK_BODY: GlyphElement = {
  tag: 'rect',
  attributes: { x: '4.5', y: '10.5', width: '15', height: '9.5', rx: '1.5' },
};

const SHACKLE_OPEN = pathOf('M8.5 10.5V7a3.5 3.5 0 0 1 7 0');
const SHACKLE_CLOSED = pathOf('M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5');

const EYE_LENS = pathOf('M2.5 12s4-7.5 9.5-7.5 9.5 7.5 9.5 7.5-4 7.5-9.5 7.5-9.5-7.5-9.5-7.5z');
const EYE_PUPIL: GlyphElement = { tag: 'circle', attributes: { cx: '12', cy: '12', r: '2.9' } };
const EYE_SLASH = pathOf('M3.5 3.5 20.5 20.5');

const TRASH_LID = pathOf('M4.5 7h15');
const TRASH_HANDLE = pathOf('M9.5 7V5.5A1.5 1.5 0 0 1 11 4h2a1.5 1.5 0 0 1 1.5 1.5V7');
const TRASH_CAN = pathOf('M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7');
const TRASH_NICKS = pathOf('M10.5 11v6M13.5 11v6');

/** Every action icon, with the glyph it draws: the crossed eye carries the plain one under its slash. */
const ICON_CASES: readonly IconCase[] = [
  { name: 'the open lock', Icon: LockOpenIcon, glyph: [LOCK_BODY, SHACKLE_OPEN] },
  { name: 'the closed lock', Icon: LockClosedIcon, glyph: [LOCK_BODY, SHACKLE_CLOSED] },
  { name: 'the eye', Icon: EyeIcon, glyph: [EYE_LENS, EYE_PUPIL] },
  { name: 'the crossed eye', Icon: EyeCrossedIcon, glyph: [EYE_LENS, EYE_PUPIL, EYE_SLASH] },
  { name: 'the trash can', Icon: TrashIcon, glyph: [TRASH_LID, TRASH_HANDLE, TRASH_CAN, TRASH_NICKS] },
];

/** One drawn element reduced to its tag and every attribute it carries. */
function elementShape(element: Element): GlyphElement {
  const attributes: Record<string, string> = {};
  for (const name of element.getAttributeNames()) {
    attributes[name] = element.getAttribute(name) ?? '';
  }
  return { tag: element.tagName.toLowerCase(), attributes };
}

/** Renders one icon with the shared class and hands back the svg frame it drew. */
function renderFrame(Icon: IconComponent): SVGSVGElement {
  const { container } = render(<Icon className={ICON_CLASS} />);
  const svg = container.querySelector<SVGSVGElement>('svg');
  if (svg === null) {
    throw new Error('the icon drew no svg frame');
  }
  return svg;
}

for (const iconCase of ICON_CASES) {
  test(`${iconCase.name} draws its glyph inside a frame that carries the class it was given`, () => {
    const svg = renderFrame(iconCase.Icon);

    expect(svg.getAttribute('class')).toBe(ICON_CLASS);
    expect(Array.from(svg.children, (child) => elementShape(child))).toEqual(iconCase.glyph);
  });
}
