// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { SetupCompleteIcon } from '../src/features/settings/setup/SetupCompleteIcon';

/** The tick the bold check mark strokes: down to the corner, then up past the centre. */
const CHECK_TICK = 'M24 37 L33 46 L49 28';

/** The number of rays one icon draws round its dial. */
const RAY_COUNT = 8;

/** One ray of the dial: the angle it leaves the centre at and the path it draws. */
interface RayCase {
  /** The angle of the ray in degrees, the step of the dial it stands for. */
  readonly angleDegrees: number;
  /** The path the ray carries: its point near the centre, then its point near the rim. */
  readonly path: string;
}

/** The eight rays the icon draws, in the order the dial steps through them. */
const RAYS: readonly RayCase[] = [
  { angleDegrees: 0, path: 'M62 36 L67 36' },
  { angleDegrees: 45, path: 'M54.38 54.38 L57.92 57.92' },
  { angleDegrees: 90, path: 'M36 62 L36 67' },
  { angleDegrees: 135, path: 'M17.62 54.38 L14.08 57.92' },
  { angleDegrees: 180, path: 'M10 36 L5 36' },
  { angleDegrees: 225, path: 'M17.62 17.62 L14.08 14.08' },
  { angleDegrees: 270, path: 'M36 10 L36 5' },
  { angleDegrees: 315, path: 'M54.38 17.62 L57.92 14.08' },
];

/** The paths one render of the icon produced. */
interface IconPaths {
  /** The path stroked at the check mark's width, or null when the icon drew none. */
  readonly check: Element | null;
  /** The paths stroked at the rays' width, in the order the icon drew them. */
  readonly rays: NodeListOf<Element>;
}

afterEach(cleanup);

/** Renders the icon and tells its check mark from its rays by the stroke width each is drawn with. */
function renderIconPaths(): IconPaths {
  const view = render(<SetupCompleteIcon />);
  return {
    check: view.container.querySelector('path[stroke-width="8"]'),
    rays: view.container.querySelectorAll('path[stroke-width="3"]'),
  };
}

test('the check mark strokes the bold tick across the icon', () => {
  const { check } = renderIconPaths();

  expect(check?.getAttribute('d')).toBe(CHECK_TICK);
});

test('the icon draws one ray for each of its eight steps round the dial', () => {
  const { rays } = renderIconPaths();

  expect(rays.length).toBe(RAY_COUNT);
});

for (const [step, ray] of RAYS.entries()) {
  test(`the ray at ${ray.angleDegrees} degrees runs from the inner radius to the outer one`, () => {
    const { rays } = renderIconPaths();

    expect(rays.item(step)?.getAttribute('d')).toBe(ray.path);
  });
}
