// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, expect, test } from 'vitest';
import {
  CanvasIcon,
  CheckIcon,
  RedoIcon,
  ResetViewIcon,
  ScalesIcon,
  SETTINGS_ICON_PATH,
  SettingsIcon,
  StatusLineIcon,
  TradingIcon,
  UndoIcon,
} from '../src/shared/ui/icons/sharedIcons';

afterEach(cleanup);

/** The class a caller owns and hands the icons that take one, so the pass-through is what the case reads. */
const PASSED_CLASS = 'toolbar-icon';

/**
 * The settings glyph the engine's price-scale corner button holds: both subpaths of the hexagon in one
 * `d`, separated by a single space, hand-copied from objectSettingsIcon.
 */
const SETTINGS_PATH = 'M12 2.8 19.5 7.1v9.8L12 21.2 4.5 16.9V7.1z M12 8.9a3.1 3.1 0 1 1 0 6.2a3.1 3.1 0 1 1 0-6.2z';

interface IconCase {
  readonly name: string;
  /** The icon as its tab draws it: the ones taking a class get the class their caller owns. */
  readonly icon: ReactElement;
  readonly className: string;
  /** One `d` per path, in the order the glyph draws them. */
  readonly glyph: readonly string[];
}

const ICON_CASES: readonly IconCase[] = [
  {
    name: 'the canvas pencil',
    icon: <CanvasIcon />,
    className: 'canvas-icon',
    glyph: ['M4.5 19.5 5.7 15 16.4 4.3a2.4 2.4 0 0 1 3.3 3.3L9 18.3l-4.5 1.2Z', 'M14.6 6.1l3.3 3.3'],
  },
  {
    name: 'the tick of a menu row and of a ticked box',
    icon: <CheckIcon className={PASSED_CLASS} />,
    className: PASSED_CLASS,
    glyph: ['M5 12.5 9.5 17 19 7.5'],
  },
  {
    name: 'the undo mark of the chart header',
    icon: <UndoIcon className={PASSED_CLASS} />,
    className: PASSED_CLASS,
    glyph: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  },
  {
    name: 'the redo mark of the chart header',
    icon: <RedoIcon className={PASSED_CLASS} />,
    className: PASSED_CLASS,
    glyph: ['M15 14 20 9l-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  },
  {
    name: 'the arrow back to the starting view',
    icon: <ResetViewIcon className={PASSED_CLASS} />,
    className: PASSED_CLASS,
    glyph: ['M4.5 12a7.5 7.5 0 1 0 2.4-5.5', 'M4.5 4.5V8.5H8.5'],
  },
  {
    name: 'the price axis of the scales and lines tab',
    icon: <ScalesIcon />,
    className: 'scales-icon',
    glyph: ['M7 19.5V4.5', 'M4.6 7.1 7 4.5l2.4 2.6', 'M6.5 19.5H20', 'M17.4 17.1 20 19.5l-2.6 2.4'],
  },
  {
    name: 'the rising zigzag of the trading tab',
    icon: <TradingIcon />,
    className: 'scales-icon',
    glyph: ['M4 17.5 9.5 12l4 3.5L20 7.5', 'M15.5 7.5H20V12'],
  },
  {
    name: 'the four strokes of a status line',
    icon: <StatusLineIcon />,
    className: 'status-line-icon',
    glyph: ['M3 5h18', 'M3 10h15', 'M3 15h12', 'M3 20h9'],
  },
  {
    name: 'the settings hexagon around its hub',
    icon: <SettingsIcon className={PASSED_CLASS} />,
    className: PASSED_CLASS,
    glyph: [SETTINGS_PATH],
  },
];

/** The svg an icon mounted; an icon that drew none fails here instead of on a null read. */
function mountedSvg(container: HTMLElement): Element {
  const svg = container.querySelector('svg');
  if (svg === null) {
    throw new Error('the icon drew no svg');
  }
  return svg;
}

/** The `d` of every path the glyph holds, in document order. */
function glyphPaths(svg: Element): (string | null)[] {
  return Array.from(svg.querySelectorAll('path'), (path) => path.getAttribute('d'));
}

for (const iconCase of ICON_CASES) {
  test(`${iconCase.name} draws its glyph in the shared frame under its class`, () => {
    const { container } = render(iconCase.icon);

    const svg = mountedSvg(container);
    expect(svg.getAttribute('class')).toBe(iconCase.className);
    expect(glyphPaths(svg)).toEqual(iconCase.glyph);
  });
}

test('the settings path joins both hexagon subpaths with one space', () => {
  expect(SETTINGS_ICON_PATH).toBe(SETTINGS_PATH);
});
