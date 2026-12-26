// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { AlgoTradingIcon } from '../src/features/account-switch/AlgoTradingIcon';

/** One element inside the icon: its tag name and every attribute it carries. */
interface Shape {
  readonly tag: string;
  readonly attributes: readonly (readonly [string, string])[];
}

/** The svg attributes both states share; `data-algo-icon` names the state on top of them. */
const ROOT_ATTRIBUTES: readonly (readonly [string, string])[] = [
  ['aria-hidden', 'true'],
  ['focusable', 'false'],
  ['width', '16'],
  ['height', '16'],
  ['viewBox', '0 0 24 24'],
];

/** The check mark: a ring around a tick. */
const CHECK_SHAPES: readonly Shape[] = [
  {
    tag: 'circle',
    attributes: [
      ['cx', '12'],
      ['cy', '12'],
      ['r', '9.25'],
      ['fill', 'none'],
      ['stroke', 'currentColor'],
      ['stroke-width', '1.5'],
    ],
  },
  {
    tag: 'path',
    attributes: [
      ['d', 'm7.75 12.25 2.75 2.75 5.75-6'],
      ['fill', 'none'],
      ['stroke', 'currentColor'],
      ['stroke-width', '1.75'],
      ['stroke-linecap', 'round'],
      ['stroke-linejoin', 'round'],
    ],
  },
];

/** The warning triangle: its outline, the stroke inside and the dot below it. */
const WARNING_SHAPES: readonly Shape[] = [
  {
    tag: 'path',
    attributes: [
      ['d', 'M12 3.25 21.5 20H2.5L12 3.25Z'],
      ['fill', 'none'],
      ['stroke', 'currentColor'],
      ['stroke-width', '1.5'],
      ['stroke-linejoin', 'round'],
    ],
  },
  {
    tag: 'path',
    attributes: [
      ['d', 'M12 9.5v4.75'],
      ['stroke', 'currentColor'],
      ['stroke-width', '1.75'],
      ['stroke-linecap', 'round'],
    ],
  },
  {
    tag: 'circle',
    attributes: [
      ['cx', '12'],
      ['cy', '17.25'],
      ['r', '1.1'],
      ['fill', 'currentColor'],
    ],
  },
];

/** The two states of the icon: the marker the page must see and the shapes it must draw. */
const ICON_STATES: readonly {
  readonly name: string;
  readonly enabled: boolean;
  readonly marker: string;
  readonly shapes: readonly Shape[];
}[] = [
  { name: 'algo trading on', enabled: true, marker: 'check', shapes: CHECK_SHAPES },
  { name: 'algo trading off', enabled: false, marker: 'warning', shapes: WARNING_SHAPES },
];

afterEach(cleanup);

/** Every attribute of an element as a plain record, whatever order the DOM keeps them in. */
function attributesOf(element: Element): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const attribute of Array.from(element.attributes)) {
    attributes[attribute.name] = attribute.value;
  }
  return attributes;
}

/** The tag name of an element in lower case, the way the page reports it. */
function tagOf(element: Element): string {
  return element.tagName.toLowerCase();
}

/** The svg the icon rendered, or a failure saying the page holds none. */
function onlySvg(container: HTMLElement): Element {
  const icon = container.querySelector('svg');
  if (icon === null) {
    throw new Error('the icon rendered no svg element');
  }
  return icon;
}

for (const state of ICON_STATES) {
  test(`the page sees the svg, the marker and the shapes of ${state.name}`, () => {
    const { container } = render(<AlgoTradingIcon enabled={state.enabled} />);
    const icon = onlySvg(container);

    expect(Array.from(container.children).map(tagOf)).toStrictEqual(['svg']);
    expect(attributesOf(icon)).toStrictEqual({
      ...Object.fromEntries(ROOT_ATTRIBUTES),
      'data-algo-icon': state.marker,
    });
    const shapes = Array.from(icon.children);
    const expectedShapes = state.shapes.map((shape) => Object.fromEntries(shape.attributes));
    expect(shapes.map(tagOf)).toStrictEqual(state.shapes.map((shape) => shape.tag));
    expect(shapes.map(attributesOf)).toStrictEqual(expectedShapes);
  });
}

test('switching algo trading off and on swaps the marker and every shape of the icon', () => {
  const { container, rerender } = render(<AlgoTradingIcon enabled={false} />);
  expect(attributesOf(onlySvg(container))['data-algo-icon']).toBe('warning');

  rerender(<AlgoTradingIcon enabled />);
  const on = onlySvg(container);
  expect(attributesOf(on)['data-algo-icon']).toBe('check');
  expect(Array.from(on.children).map(tagOf)).toStrictEqual(CHECK_SHAPES.map((shape) => shape.tag));

  rerender(<AlgoTradingIcon enabled={false} />);
  const off = onlySvg(container);
  expect(attributesOf(off)['data-algo-icon']).toBe('warning');
  expect(Array.from(off.children).map(tagOf)).toStrictEqual(WARNING_SHAPES.map((shape) => shape.tag));
});
