// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, test } from 'vitest';
import { LinePreview, type LineDashStyle } from '../src/shared/ui/colorPicker/LinePreview';

type PreviewProps = ComponentProps<typeof LinePreview>;

const SAMPLE_COLOR = '#0f7b0f';
const SAMPLE_WIDTH = 1.5;
/** The line sits in a 12px-tall sample, so its middle is at y = 6. */
const SAMPLE_MIDDLE = '6';
/** One sample is inset by a 2px margin at each end. */
const MARGIN_PX = '2';

afterEach(cleanup);

/** What one rendered preview holds: its svg and the line inside it. */
interface Preview {
  readonly svg: Element;
  readonly stroke: Element;
}

/** Draws one preview from the sample colour and width, overriding only the props a case names. */
function renderPreview(overrides: Partial<PreviewProps> = {}): Preview {
  const { color = SAMPLE_COLOR, width = SAMPLE_WIDTH, dash = 'solid', pixelWidth } = overrides;
  const sample =
    pixelWidth === undefined ? (
      <LinePreview color={color} width={width} dash={dash} />
    ) : (
      <LinePreview color={color} width={width} dash={dash} pixelWidth={pixelWidth} />
    );
  const { container } = render(sample);
  const svg = container.querySelector('svg');
  const stroke = container.querySelector('svg line');
  if (svg === null || stroke === null) {
    throw new Error('the preview rendered no svg line');
  }
  return { svg, stroke };
}

test('the preview draws a hidden svg of its class, height, colour and stroke width', () => {
  const { svg, stroke } = renderPreview({ color: '#123456', width: 2.5, dash: 'dotted' });

  expect(svg.getAttribute('class')).toBe('line-preview');
  expect(svg.getAttribute('height')).toBe('12');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(stroke.getAttribute('stroke')).toBe('#123456');
  expect(stroke.getAttribute('stroke-width')).toBe('2.5');
});

test('the preview runs the line halfway down the sample', () => {
  const { stroke } = renderPreview();

  expect(stroke.getAttribute('y1')).toBe(SAMPLE_MIDDLE);
  expect(stroke.getAttribute('y2')).toBe(SAMPLE_MIDDLE);
});

interface DashCase {
  readonly name: string;
  readonly dash: LineDashStyle;
  readonly pattern: string | null;
}

/** A solid preview line carries no dash array at all; to name "none" would draw one. */
const DASH_CASES: readonly DashCase[] = [
  { name: 'a solid line', dash: 'solid', pattern: null },
  { name: 'a dashed line', dash: 'dashed', pattern: '3 3' },
  { name: 'a dotted line', dash: 'dotted', pattern: '1 4' },
];

for (const dashCase of DASH_CASES) {
  test(`the preview draws ${dashCase.name} with its own dash pattern`, () => {
    const { stroke } = renderPreview(dashCase);

    expect(stroke.getAttribute('stroke-dasharray')).toBe(dashCase.pattern);
  });
}

interface WidthCase {
  readonly name: string;
  readonly pixelWidth?: number;
  readonly svgWidth: string;
  readonly x2: string;
}

const WIDTH_CASES: readonly WidthCase[] = [
  { name: 'the default 36px sample', svgWidth: '36', x2: '34' },
  { name: 'a narrow 8px sample', pixelWidth: 8, svgWidth: '8', x2: '6' },
  { name: 'a wide 120px sample', pixelWidth: 120, svgWidth: '120', x2: '118' },
];

for (const widthCase of WIDTH_CASES) {
  test(`the preview of ${widthCase.name} spans it from one margin to the other`, () => {
    const { svg, stroke } = renderPreview(widthCase);

    expect(svg.getAttribute('width')).toBe(widthCase.svgWidth);
    expect(stroke.getAttribute('x1')).toBe(MARGIN_PX);
    expect(stroke.getAttribute('x2')).toBe(widthCase.x2);
  });
}
