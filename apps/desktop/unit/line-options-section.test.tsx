// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { LineOptionsSection, type LineThickness } from '../src/shared/ui/colorPicker/LineOptionsSection';
import type { LineDashStyle } from '../src/shared/ui/colorPicker/LinePreview';

type WidthChange = (width: number) => void;
type DashStyleChange = (dashStyle: LineDashStyle) => void;

interface DashCase {
  readonly style: LineDashStyle;
  readonly name: string;
  readonly dasharray: string | null;
}

const DASH_CASES: readonly DashCase[] = [
  { style: 'solid', name: 'Solid', dasharray: null },
  { style: 'dashed', name: 'Dashed', dasharray: '3 3' },
  { style: 'dotted', name: 'Dotted', dasharray: '1 4' },
];
const DASH_STYLES: readonly LineDashStyle[] = DASH_CASES.map(({ style }) => style);
const THICKNESS_WIDTHS = [1, 2, 4] as const;
const CHOSEN_WIDTH = 2;
const CHOSEN_DASH: LineDashStyle = 'dashed';

interface SectionInput {
  readonly dashStyle?: LineDashStyle;
  readonly thickness?: Omit<LineThickness, 'onWidthChange'>;
}

interface SectionRig {
  readonly onWidthChange: Mock<WidthChange>;
  readonly onDashStyleChange: Mock<DashStyleChange>;
}

function renderSection(input: SectionInput = {}): SectionRig {
  const onWidthChange = vi.fn<WidthChange>();
  const onDashStyleChange = vi.fn<DashStyleChange>();
  const options = {
    dashStyles: DASH_STYLES,
    dashStyle: input.dashStyle ?? 'solid',
    onDashStyleChange,
    ...(input.thickness ? { thickness: { ...input.thickness, onWidthChange } } : {}),
  };
  render(<LineOptionsSection {...options} />);
  return { onWidthChange, onDashStyleChange };
}

afterEach(cleanup);

function buttonNames(scope: HTMLElement): (string | null)[] {
  return Array.from(scope.querySelectorAll('button'), (button) => button.getAttribute('aria-label'));
}

function buttonNamed(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

interface PreviewExpectation {
  readonly strokeWidth: string;
  readonly dasharray: string | null;
}

function expectSample(button: HTMLElement, expected: PreviewExpectation): void {
  const svg = button.querySelector('svg');
  const line = button.querySelector('line');
  expect(svg?.getAttribute('width')).toBe('28');
  expect(line?.getAttribute('stroke')).toBe('currentColor');
  expect(line?.getAttribute('stroke-width')).toBe(expected.strokeWidth);
  expect(line?.getAttribute('stroke-dasharray')).toBe(expected.dasharray);
}

test('without thickness only the line style choices render', () => {
  renderSection();

  expect(screen.queryByRole('group', { name: 'Thickness' })).toBeNull();
  expect(screen.queryByText('Thickness')).toBeNull();
  expect(buttonNames(screen.getByRole('group', { name: 'Line style' }))).toEqual(DASH_CASES.map(({ name }) => name));
});

test('thickness names each width in px, samples it solid and presses the chosen width', () => {
  const rig = renderSection({ thickness: { width: CHOSEN_WIDTH, widths: THICKNESS_WIDTHS } });
  const group = screen.getByRole('group', { name: 'Thickness' });

  expect(buttonNames(group)).toEqual(THICKNESS_WIDTHS.map((width) => `${width} px`));
  for (const width of THICKNESS_WIDTHS) {
    const button = buttonNamed(`${width} px`);
    expect(button.getAttribute('aria-pressed')).toBe(String(width === CHOSEN_WIDTH));
    expectSample(button, { strokeWidth: String(width), dasharray: null });
  }
  fireEvent.click(buttonNamed('4 px'));
  expect(rig.onWidthChange.mock.calls).toEqual([[4]]);
  expect(rig.onDashStyleChange).not.toHaveBeenCalled();
});

test('line style names each dash, samples its pattern and presses the chosen style', () => {
  const rig = renderSection({ dashStyle: CHOSEN_DASH });
  const group = screen.getByRole('group', { name: 'Line style' });

  expect(buttonNames(group)).toEqual(DASH_CASES.map(({ name }) => name));
  for (const dashCase of DASH_CASES) {
    const button = buttonNamed(dashCase.name);
    expect(button.getAttribute('aria-pressed')).toBe(String(dashCase.style === CHOSEN_DASH));
    expectSample(button, { strokeWidth: '2', dasharray: dashCase.dasharray });
  }
  fireEvent.click(buttonNamed('Dotted'));
  expect(rig.onDashStyleChange.mock.calls).toEqual([['dotted']]);
  expect(rig.onWidthChange).not.toHaveBeenCalled();
});
