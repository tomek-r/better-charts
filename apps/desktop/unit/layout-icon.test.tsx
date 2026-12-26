// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { findChartLayout, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { LayoutIcon } from '../src/features/open-charts/layoutMenu/LayoutIcon';

afterEach(cleanup);

/** The attributes a pane outline is read by, spelled as the DOM holds them. */
const OUTLINE_ATTRIBUTES = ['x', 'y', 'width', 'height', 'fill', 'stroke', 'stroke-width'] as const;

/** One layout of the chart menu, named by the id it is saved under. */
function layoutOf(id: string): ChartLayout {
  const layout = findChartLayout(id);
  if (layout === undefined) {
    throw new Error(`Unknown chart layout: ${id}`);
  }
  return layout;
}

/** The outlines the icon drew: one row per rect, in the order they were drawn. */
function outlineRows(container: HTMLElement): readonly (readonly (string | null)[])[] {
  return Array.from(container.querySelectorAll('rect')).map((outline) =>
    OUTLINE_ATTRIBUTES.map((name) => outline.getAttribute(name)),
  );
}

test('a layout without an icon number outlines every pane, snapped to the drawn grid', () => {
  const { container } = render(<LayoutIcon layout={layoutOf('columns-1-1')} />);

  expect(outlineRows(container)).toEqual([
    ['0.5', '0.5', '8', '15', 'none', 'currentColor', '1'],
    ['8.5', '0.5', '7', '15', 'none', 'currentColor', '1'],
  ]);
  expect(container.querySelector('text')).toBeNull();
});

test('a layout whose columns carry their number outlines the box once and centres the count', () => {
  const { container } = render(<LayoutIcon layout={layoutOf('columns-1-1-1-1-1')} />);
  const count = container.querySelector('text');

  expect(outlineRows(container)).toEqual([['0.5', '0.5', '15', '15', 'none', 'currentColor', '1']]);
  expect(count?.textContent).toBe('5');
  expect([count?.getAttribute('x'), count?.getAttribute('y')]).toEqual(['8', '8']);
});

test('the icon frames its drawing in a hidden view box of the full icon size', () => {
  const { container } = render(<LayoutIcon layout={layoutOf('columns-1-1')} />);
  const frame = container.querySelector('svg');

  expect(frame?.getAttribute('class')).toBe('layout-icon');
  expect(frame?.getAttribute('viewBox')).toBe('0 0 16 16');
  expect([frame?.getAttribute('aria-hidden'), frame?.getAttribute('focusable')]).toEqual(['true', 'false']);
});

test('a layout with other panes mounts new outlines instead of reshaping the previous ones', () => {
  const { container, rerender } = render(<LayoutIcon layout={layoutOf('columns-1-1')} />);
  const before = Array.from(container.querySelectorAll('rect'));

  rerender(<LayoutIcon layout={layoutOf('rows-1-1')} />);
  const after = Array.from(container.querySelectorAll('rect'));

  expect(after.map((outline, index) => outline === before[index])).toEqual([false, false]);
});
