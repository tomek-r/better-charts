import { expect, test } from '@playwright/test';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  boxHolds,
  layoutTextBlock,
  paintBlockBox,
  paintTextBlock,
  TEXT_LINE_HEIGHT,
  type TextBlockBox,
  type TextBlockBoxPaint,
  type TextBlockLayout,
  type TextBlockLook,
} from '../src/features/tools/notes/textBlock';
import { TEXT_CHAR_WIDTH_PX, withMeasuringDocument } from './helpers/measuringDocument';
import { createRecordingCtx, type PaintOp } from './helpers/overlayHarness';

/**
 * The pure text block the note tools share: the lines a text lays out as, the padded box that holds them,
 * the x each alignment writes its lines at and the rounded box painted behind them. Pure Node, in a
 * document whose canvases measure every character at one width.
 */

/** The font size every block of these cases is laid out at, and the padding around its text. */
const FONT_SIZE_PX = 20;
const PADDING_X_PX = 6;
const PADDING_Y_PX = 4;

/** The width a wrapped block wraps at, in characters and in pane CSS px. */
const WRAP_CHARS = 5;
const WRAP_WIDTH_PX = WRAP_CHARS * TEXT_CHAR_WIDTH_PX;

/** The text colour a block is painted in. */
const TEXT_COLOR = '#abcdef';

/** Where a block of these cases is painted from, in pane CSS px. */
const ORIGIN: PanePoint = { x: 40, y: 20 };

/** How far outside a box's edge a press of these cases lands. */
const OUTSIDE_PX = 1;

/** The box the rounded box paint cases draw, in pane CSS px, with its corner radius and its colours. */
const BLOCK_BOX: TextBlockBox = { x: 40, y: 20, width: 80, height: 60 };
const CORNER_RADIUS_PX = 4;
const FILL_COLOR = '#112233';
const BORDER_COLOR = '#445566';
const BORDER_WIDTH_PX = 2;

/** The look every case starts from: one size, padded, left aligned and unwrapped. */
const BASE_LOOK: TextBlockLook = {
  fontSize: FONT_SIZE_PX,
  bold: false,
  italic: false,
  paddingX: PADDING_X_PX,
  paddingY: PADDING_Y_PX,
  align: 'left',
};

/** The look a case lays its text out at, over the one look they all share. */
function lookOf(overrides: Partial<TextBlockLook>): TextBlockLook {
  return { ...BASE_LOOK, ...overrides };
}

/** The layout a text takes at one look, measured in a document whose canvases measure every character alike. */
function layoutOf(text: string, look: TextBlockLook): TextBlockLayout {
  return withMeasuringDocument(() => layoutTextBlock(text, look));
}

/** The width the measuring document gives as many characters as are asked for, in pane CSS px. */
function textWidthOf(chars: number): number {
  return chars * TEXT_CHAR_WIDTH_PX;
}

/** The text ops a block writes on a recording canvas, which records where each line was written. */
function paintedLinesOf(layout: TextBlockLayout, look: TextBlockLook): readonly PaintOp[] {
  const ops: PaintOp[] = [];
  paintTextBlock(
    createRecordingCtx((op) => ops.push(op)),
    layout,
    look,
    ORIGIN,
    TEXT_COLOR,
  );
  return ops;
}

/** The ops one rounded box paints, on a recording context that captures its fill and stroke. */
function boxPaintOpsOf(paint: TextBlockBoxPaint): readonly PaintOp[] {
  const ops: PaintOp[] = [];
  paintBlockBox(
    createRecordingCtx((op) => ops.push(op)),
    BLOCK_BOX,
    paint,
  );
  return ops;
}

test('a text of one line lays out as its own line, a line height tall and its padding wide', () => {
  const layout = layoutOf('hello', BASE_LOOK);
  expect(layout.lines).toEqual(['hello']);
  expect(layout.lineHeight).toBe(FONT_SIZE_PX * TEXT_LINE_HEIGHT);
  expect(layout.width).toBe(textWidthOf('hello'.length) + PADDING_X_PX * 2);
  expect(layout.height).toBe(layout.lineHeight + PADDING_Y_PX * 2);
});

test('a line break stacks the text on the next line', () => {
  const layout = layoutOf('aa\nbbbb', BASE_LOOK);
  expect(layout.lines).toEqual(['aa', 'bbbb']);
  expect(layout.width).toBe(textWidthOf('bbbb'.length) + PADDING_X_PX * 2);
  expect(layout.height).toBe(layout.lineHeight * 2 + PADDING_Y_PX * 2);
});

test('an empty text is one empty line, as tall as any other line of the block', () => {
  const layout = layoutOf('', BASE_LOOK);
  expect(layout.lines).toEqual(['']);
  expect(layout.width).toBe(PADDING_X_PX * 2);
  expect(layout.height).toBe(layout.lineHeight + PADDING_Y_PX * 2);
});

test('a text wraps at a space once the next word would leave the wrap width', () => {
  const look = lookOf({ wrapWidth: WRAP_WIDTH_PX });
  // The space the line wraps at ends the upper line, so the lower one starts at its first word.
  expect(layoutOf('aa bb cc', look).lines).toEqual(['aa bb', 'cc']);
});

test('a word wider than the wrap width breaks between its characters', () => {
  const look = lookOf({ wrapWidth: textWidthOf('abc'.length) });
  expect(layoutOf('abcdef', look).lines).toEqual(['abc', 'def']);
});

test('a line break beside a wrap keeps its own line between the two', () => {
  const look = lookOf({ wrapWidth: WRAP_WIDTH_PX });
  expect(layoutOf('aa bb cc\ndd', look).lines).toEqual(['aa bb', 'cc', 'dd']);
  expect(layoutOf('dd\naa bb cc', look).lines).toEqual(['dd', 'aa bb', 'cc']);
});

test('a wrapped block is as wide as its wrap width and an unwrapped one as its widest line, padding included', () => {
  const text = 'aa\nbbbb';
  const wrapped = layoutOf(text, lookOf({ wrapWidth: WRAP_WIDTH_PX }));
  expect(wrapped.lines).toEqual(['aa', 'bbbb']);
  expect(wrapped.width).toBe(WRAP_WIDTH_PX + PADDING_X_PX * 2);
  const unwrapped = layoutOf(text, BASE_LOOK);
  expect(unwrapped.width).toBe(textWidthOf('bbbb'.length) + PADDING_X_PX * 2);
});

test('each alignment writes its lines at its own x inside the block', () => {
  const block = layoutOf('aa\nbb', BASE_LOOK);
  const lineXsOf = (align: TextBlockLook['align']) => paintedLinesOf(block, lookOf({ align })).map((op) => op.x);
  expect(lineXsOf('left')).toEqual([ORIGIN.x + PADDING_X_PX, ORIGIN.x + PADDING_X_PX]);
  expect(lineXsOf('center')).toEqual([ORIGIN.x + block.width / 2, ORIGIN.x + block.width / 2]);
  const right = ORIGIN.x + block.width - PADDING_X_PX;
  expect(lineXsOf('right')).toEqual([right, right]);
});

test('the lines of a block are written one line height apart, inside its padding', () => {
  const block = layoutOf('aa\nbb', BASE_LOOK);
  const ops = paintedLinesOf(block, BASE_LOOK);
  expect(ops.map((op) => op.text)).toEqual(['aa', 'bb']);
  const firstLineCenter = ORIGIN.y + PADDING_Y_PX + block.lineHeight / 2;
  expect(ops.map((op) => op.y)).toEqual([firstLineCenter, firstLineCenter + block.lineHeight]);
});

test('a box holds a point on or inside its edges and none outside them', () => {
  expect(boxHolds(BLOCK_BOX, BLOCK_BOX.x, BLOCK_BOX.y)).toBe(true);
  expect(boxHolds(BLOCK_BOX, BLOCK_BOX.x + BLOCK_BOX.width, BLOCK_BOX.y + BLOCK_BOX.height)).toBe(true);
  expect(boxHolds(BLOCK_BOX, BLOCK_BOX.x - OUTSIDE_PX, BLOCK_BOX.y)).toBe(false);
  expect(boxHolds(BLOCK_BOX, BLOCK_BOX.x, BLOCK_BOX.y + BLOCK_BOX.height + OUTSIDE_PX)).toBe(false);
});

test('a block box given only a fill colour is filled over its own box and never outlined', () => {
  const ops = boxPaintOpsOf({ radius: CORNER_RADIUS_PX, fill: FILL_COLOR });
  expect(ops.map((op) => op.kind)).toEqual(['fill']);
  expect(ops[0]).toMatchObject({
    style: FILL_COLOR,
    minX: BLOCK_BOX.x,
    maxX: BLOCK_BOX.x + BLOCK_BOX.width,
    minY: BLOCK_BOX.y,
    maxY: BLOCK_BOX.y + BLOCK_BOX.height,
  });
});

test('a block box given only a border colour is outlined and never filled', () => {
  const ops = boxPaintOpsOf({ radius: CORNER_RADIUS_PX, border: BORDER_COLOR, borderWidth: BORDER_WIDTH_PX });
  expect(ops.map((op) => op.kind)).toEqual(['stroke']);
  expect(ops[0]).toMatchObject({ style: BORDER_COLOR });
});

test('a block box given no colour at all paints nothing', () => {
  expect(boxPaintOpsOf({ radius: CORNER_RADIUS_PX })).toEqual([]);
});
