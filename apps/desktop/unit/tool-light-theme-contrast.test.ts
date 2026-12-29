import { afterEach, describe, expect, it } from 'vitest';
import { drawAnchorPriceLabels } from '../src/features/tools/geometry/canvasDraw';
import { paintLineCardAtSeat } from '../src/features/tools/lines/lineCard';
import { readLabelColor } from '../src/features/tools/measurers/rangeSettings';
import { contrastTextColor } from '../src/shared/theme/contrastText';
import { darkPalette, lightPalette, setActivePalette } from '../src/shared/theme/palette';

/** One call a mock canvas painted: which call it was, the style it used and, for text, what it wrote. */
interface RecordedPaint {
  readonly call: 'fill' | 'stroke' | 'fillText';
  readonly style: string;
  readonly text?: string;
}

/** A canvas context recording the style of every fill, stroke and text it paints, and nothing else. */
interface RecordingCanvas {
  readonly context: CanvasRenderingContext2D;
  readonly paints: RecordedPaint[];
}

/** The surface a tool paints on: the calls the drawing code makes, each style recorded where it is used. */
interface MockCanvas {
  fillStyle: string;
  strokeStyle: string;
  font: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  textAlign: string;
  textBaseline: string;
  save: () => void;
  restore: () => void;
  beginPath: () => void;
  closePath: () => void;
  moveTo: () => void;
  lineTo: () => void;
  rect: () => void;
  arc: () => void;
  roundRect: () => void;
  translate: () => void;
  measureText: (text: string) => { width: number };
  fill: () => void;
  stroke: () => void;
  fillText: (text: string) => void;
}

/** A tiny canvas context whose paints a test can read back, its property changes taken as no-ops. */
function recordingCanvas(): RecordingCanvas {
  const paints: RecordedPaint[] = [];
  const noop = (): void => undefined;
  const canvas: MockCanvas = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    rect: noop,
    arc: noop,
    roundRect: noop,
    translate: noop,
    measureText: (text) => ({ width: text.length * 6 }),
    fill: () => {
      paints.push({ call: 'fill', style: canvas.fillStyle });
    },
    stroke: () => {
      paints.push({ call: 'stroke', style: canvas.strokeStyle });
    },
    fillText: (text) => {
      paints.push({ call: 'fillText', style: canvas.fillStyle, text });
    },
  };
  return { context: canvas as unknown as CanvasRenderingContext2D, paints };
}

/** The styles the recorded paints of one call used, in the order they were painted. */
function stylesOf(paints: readonly RecordedPaint[], call: RecordedPaint['call']): string[] {
  return paints.filter((paint) => paint.call === call).map((paint) => paint.style);
}

describe('tool contrast in the Light theme', () => {
  afterEach(() => {
    setActivePalette('dark');
  });

  it('keeps white ink on the palette fills and takes dark ink on white', () => {
    setActivePalette('light');
    expect(contrastTextColor(lightPalette.selection)).toBe('#ffffff');
    expect(contrastTextColor(lightPalette.sell)).toBe('#ffffff');
    expect(contrastTextColor('#ffffff')).toBe('#0b1120');
  });

  it('falls back to the dark theme bright text for a range label colour it cannot read', () => {
    setActivePalette('light');
    expect(readLabelColor({})).toBe(darkPalette.textBright);
    expect(readLabelColor({})).toBe('#f2f5fa');
    expect(readLabelColor({})).not.toBe(lightPalette.textBright);
  });

  it('paints a line card in the active palette rather than a hardcoded dark box', () => {
    setActivePalette('light');
    const { context, paints } = recordingCanvas();
    paintLineCardAtSeat(
      context,
      { width: 400, height: 300 },
      [{ icon: 'distance', text: '1.00 pc' }],
      [{ anchor: { x: 100, y: 100 }, side: 'right', level: 'centred' }],
    );
    const fills = stylesOf(paints, 'fill');
    const strokes = stylesOf(paints, 'stroke');
    expect(fills).toContain(lightPalette.overlay);
    expect(fills).not.toContain('rgba(30, 34, 45, 0.92)');
    expect(strokes).toContain(lightPalette.border);
    expect(strokes).not.toContain('rgba(255, 255, 255, 0.12)');
    expect(stylesOf(paints, 'fillText')).toEqual([lightPalette.text]);
  });

  it('writes an anchor price label in white on the selection blue', () => {
    setActivePalette('light');
    const { context, paints } = recordingCanvas();
    drawAnchorPriceLabels(context, [{ x: 100, y: 100, price: 123.45, side: 'above' }], lightPalette.selection);
    expect(stylesOf(paints, 'fill')).toEqual([lightPalette.selection]);
    expect(stylesOf(paints, 'fillText')).toEqual(['#ffffff']);
  });
});
