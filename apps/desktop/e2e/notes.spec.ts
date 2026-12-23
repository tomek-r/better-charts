import { expect, test } from '@playwright/test';
import { formatPointPrice } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartDrawingPaintTarget, ChartTool } from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readFillStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import {
  TEXT_BOLD_INPUT_ID,
  TEXT_COLOR_INPUT_ID,
  TEXT_FONT_SIZE_INPUT_ID,
  TEXT_INPUT_ID,
  TEXT_ITALIC_INPUT_ID,
} from '../src/features/tools/lines/lineSettings';
import { flagMarkPlugin } from '../src/features/tools/notes/flagMarkPlugin';
import { priceLabelPlugin } from '../src/features/tools/notes/priceLabelPlugin';
import { TEXT_LINE_HEIGHT } from '../src/features/tools/notes/textBlock';
import {
  MIN_TEXT_NOTE_WRAP_WIDTH,
  TEXT_NOTE_BACKGROUND_STYLE_ID,
  TEXT_NOTE_BORDER_STYLE_ID,
  TEXT_NOTE_WRAP_INPUT_ID,
  TEXT_NOTE_WRAP_WIDTH_INPUT_ID,
} from '../src/features/tools/notes/textNoteSettings';
import { textPlugin } from '../src/features/tools/notes/textPlugin';
import { withOpacityPercent } from '../src/shared/theme/hexColor';
import { palette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { TEXT_CHAR_WIDTH_PX, withMeasuringDocument } from './helpers/measuringDocument';
import { createRecordingCtx, type PaintOp } from './helpers/overlayHarness';
import {
  clickPane,
  drawingsOf,
  exportedRecordOf,
  inputIdsOf,
  inputRowOf,
  soleDrawingId,
  type ExportedRecord,
  type PaneSpot,
} from './helpers/onePointTool';

/**
 * The note tools: the drawing each places with one press and the rail group it sits in, the boxes a press
 * selects a Flag mark and a Price label on, the price text a Price label writes and rewrites as its anchor
 * moves, and the block a Text note lays its text out in, outlines and resizes. Pure Node, no browser: every
 * press goes straight to the tool class on the preview host, and a note that measures its text runs inside a
 * document whose canvases measure every character at one width.
 */

/** The host a case drives a note tool on. */
type NoteHost = ReturnType<typeof createPreviewToolHost>;

/** The rail group the note tools share: the text and notes section after the shapes and before the magnet. */
const NOTES_SECTION = { id: 'text-notes', label: 'Text and notes' };

/** The Style tab row of the flag mark's colour, which the tool keeps to itself. */
const FLAG_COLOR_STYLE_ID = 'flagColor';

/** The colour a flag mark starts in. */
const FLAG_START_COLOR = '#2962ff';

/** The pane spot a flag mark is pressed on, in pane CSS px. */
const FLAG_PRESS: PaneSpot = [100, 200];

/** The press box a flag mark covers above and right of its foot: nineteen pixels wide, twenty high. */
const FLAG_BOX_WIDTH_PX = 19;
const FLAG_BOX_HEIGHT_PX = 20;

/** How far inside an edge of a drawing's hit box a press still selects it, and how far outside it misses. */
const INSIDE_EDGE_PX = 1;
const OUTSIDE_EDGE_PX = 2;

/** How far below the dot of its anchor a press misses a price label, in pane CSS px. */
const MISS_BELOW_ANCHOR_PX = 5;

/** The pane spot a price label is pressed on, in pane CSS px. */
const PRICE_LABEL_PRESS: PaneSpot = [100, 150];

/** Where a price label's bubble stands against its anchor: off to the right and above it, padded around its text. */
const BUBBLE_RIGHT_OF_ANCHOR_PX = 9;
const BUBBLE_ABOVE_ANCHOR_PX = 15;
const BUBBLE_PADDING_X_PX = 10;
const BUBBLE_PADDING_Y_PX = 5;

/** Where the wide end of the bubble's tail meets its bottom edge, measured from the bubble's left end. */
const TAIL_BASE_INSET_PX = 12;

/** The text size a price label starts at, and the bigger one a case raises it to. */
const PRICE_LABEL_FONT_SIZE_PX = 14;
const BIG_FONT_SIZE_PX = 40;

/** The decimals the price pane writes a price label's price at. */
const PRICE_DIGITS = 5;

/** The pane spot a price label's anchor is dragged to, in pane CSS px. */
const ANCHOR_DRAG_TO: PaneSpot = [140, 180];

/** The Style tab rows a price label declares: its bubble's background and its border colours. */
const PRICE_LABEL_STYLE_IDS: readonly string[] = ['background', 'border'];

/** The pane spot a Text note is pressed on, in pane CSS px: the top left corner of its block. */
const TEXT_PRESS: PaneSpot = [100, 150];

/** The text size a Text note starts at, and the padding its block holds around its text on every side. */
const TEXT_NOTE_FONT_SIZE_PX = 14;
const TEXT_BLOCK_PADDING_PX = TEXT_NOTE_FONT_SIZE_PX / 6;

/** The text a Text note case writes: one short enough for one line, and one wider than the wrap width. */
const NOTE_TEXT = 'Note';
const WRAPPED_TEXT = 'ABCDEFGHIJKLMNOPQRSTUVWXY';

/** The width a Text note wraps its text at, and how many characters of it fit one line at the measured width. */
const TEXT_NOTE_WRAP_WIDTH_PX = 200;
const WRAPPED_LINE_LENGTH = TEXT_NOTE_WRAP_WIDTH_PX / TEXT_CHAR_WIDTH_PX;

/** The lines the wrapped text breaks into at the wrap width, which the wrap cases measure their block at. */
const WRAPPED_LINE_COUNT = 2;

/** How far right of its grip a wrap handle drag case moves the pointer, in pane CSS px. */
const WRAP_DRAG_PX = 40;

/** The opacities the selection blue is drawn at in a Text note's outline and in its background, in percent. */
const TEXT_NOTE_OUTLINE_OPACITY_PERCENT = 40;
const TEXT_NOTE_BACKGROUND_OPACITY_PERCENT = 30;

/** The outline a selected Text note wears: the selection blue at 40% opacity. */
const TEXT_NOTE_OUTLINE_COLOR = withOpacityPercent(palette.selection, TEXT_NOTE_OUTLINE_OPACITY_PERCENT);

/** The background a Text note starts with: the selection blue at 30% opacity, behind its text alone. */
const TEXT_NOTE_BACKGROUND_COLOR = withOpacityPercent(palette.selection, TEXT_NOTE_BACKGROUND_OPACITY_PERCENT);

/** The settings of a Text note that wraps its text, which every wrap case places. */
const WRAPPED_NOTE_SETTINGS: SettingValues = {
  [TEXT_INPUT_ID]: WRAPPED_TEXT,
  [TEXT_NOTE_WRAP_INPUT_ID]: true,
};

/** Each note tool, in rail order, with the pane spot its one press lands on. */
const NOTE_PLACEMENTS: readonly { readonly plugin: ChartToolPlugin; readonly press: PaneSpot }[] = [
  { plugin: textPlugin, press: TEXT_PRESS },
  { plugin: priceLabelPlugin, press: PRICE_LABEL_PRESS },
  { plugin: flagMarkPlugin, press: FLAG_PRESS },
];

/** The bubble of one price label in pane CSS px. */
interface BubbleBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The block one Text note covers from its press spot, in pane CSS px. */
interface TextNoteBlock {
  readonly right: number;
  readonly middleY: number;
}

/** A Text note placed on its own preview host, with the drawing it made. */
interface PlacedTextNote {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** The anchor point a price label stands on, and the price its anchor holds. */
interface AnchorPlace {
  readonly point: PanePoint;
  readonly price: number;
}

/**
 * One note placed with its one press on the host a case drives it on: a note that lays its text out while
 * it is placed measures inside a document whose canvas measures text.
 */
function placeNote(plugin: ChartToolPlugin, press: PaneSpot, host: NoteHost): ChartTool {
  const tool = new plugin.toolClass(host);
  withMeasuringDocument(() => clickPane(tool, press));
  return tool;
}

/** A preview host whose price pane writes its prices at the digits the cases read them at. */
function priceLabelHost(): NoteHost {
  const preview = createPreviewToolHost();
  return { ...preview, barSeries: { ...preview.barSeries, pricePrecision: PRICE_DIGITS } };
}

/** The anchor point a note stands on and the price it holds, as its record exports them. */
function anchorPlaceOf(host: NoteHost, record: ExportedRecord): AnchorPlace {
  const [anchor] = record.points;
  if (anchor.timeMs === null || anchor.price === null) {
    throw new Error('the note exports an anchor the host could not place');
  }
  const price = Number(anchor.price);
  return { point: { x: host.geometry.timeToX(anchor.timeMs), y: host.geometry.priceToY(price) }, price };
}

/** The bubble a price label paints at one text size around its price, in pane CSS px. */
function bubbleOf(anchor: AnchorPlace, fontSize: number): BubbleBox {
  const priceText = formatPointPrice(anchor.price, PRICE_DIGITS);
  const width = priceText.length * TEXT_CHAR_WIDTH_PX + 2 * BUBBLE_PADDING_X_PX;
  const height = fontSize + 2 * BUBBLE_PADDING_Y_PX;
  const left = anchor.point.x + BUBBLE_RIGHT_OF_ANCHOR_PX;
  const bottom = anchor.point.y - BUBBLE_ABOVE_ANCHOR_PX;
  return { left, right: left + width, top: bottom - height, bottom };
}

/**
 * The pane spots a press `inset` px inside each edge of the flag mark's box, in the order left, right, top
 * and bottom: a negative inset steps that far outside the box.
 */
function flagEdgeSpots(inset: number): readonly PaneSpot[] {
  const [x, y] = FLAG_PRESS;
  const middleX = x + FLAG_BOX_WIDTH_PX / 2;
  const middleY = y - FLAG_BOX_HEIGHT_PX / 2;
  return [
    [x + inset, middleY],
    [x + FLAG_BOX_WIDTH_PX - inset, middleY],
    [middleX, y - FLAG_BOX_HEIGHT_PX + inset],
    [middleX, y - inset],
  ];
}

/**
 * Every paint op of one drawing, on a recording canvas that answers the arc joins a bubble traces. The
 * paint draws through that recording canvas itself, so every op records the style it painted in.
 */
function paintedOpsOf(tool: ChartTool, drawingId: string): readonly PaintOp[] {
  const ops: PaintOp[] = [];
  const context = Object.assign(
    createRecordingCtx((op) => ops.push(op)),
    { arcTo: () => undefined },
  );
  const target = { context } as unknown as ChartDrawingPaintTarget;
  tool.drawDrawing?.(target, drawingId);
  return ops;
}

/** The texts a paint of one drawing writes. */
function paintedTextsOf(tool: ChartTool, drawingId: string): readonly string[] {
  const texts: string[] = [];
  for (const op of paintedOpsOf(tool, drawingId)) {
    if (op.kind === 'fillText' && op.text !== undefined) {
      texts.push(op.text);
    }
  }
  return texts;
}

/** The ops of one drawing that painted in one kind and one colour. */
function opsOf(tool: ChartTool, drawingId: string, kind: PaintOp['kind'], color: string): readonly PaintOp[] {
  return paintedOpsOf(tool, drawingId).filter((op) => op.kind === kind && op.style === color);
}

/** The strokes of one drawing painted in the outline colour a selected Text note wears. */
function outlineOpsOf(tool: ChartTool, drawingId: string): readonly PaintOp[] {
  return opsOf(tool, drawingId, 'stroke', TEXT_NOTE_OUTLINE_COLOR);
}

/** The block a Text note covers from its press spot: its lines at one line height each, padded on every side. */
function textNoteBlockOf(lines: number, lineWidth: number): TextNoteBlock {
  const width = lineWidth + 2 * TEXT_BLOCK_PADDING_PX;
  const height = lines * TEXT_NOTE_FONT_SIZE_PX * TEXT_LINE_HEIGHT + 2 * TEXT_BLOCK_PADDING_PX;
  return { right: TEXT_PRESS[0] + width, middleY: TEXT_PRESS[1] + height / 2 };
}

/** Checks that a press a pixel inside the block's right edge selects the note, and one past it misses. */
function expectBlockRightEdge(tool: ChartTool, drawingId: string, box: TextNoteBlock): void {
  expect(drawingsOf(tool).hits(drawingId, box.right - INSIDE_EDGE_PX, box.middleY)).toBe(true);
  expect(drawingsOf(tool).hits(drawingId, box.right + OUTSIDE_EDGE_PX, box.middleY)).toBe(false);
}

/** A Text note placed on the host with the settings the case gives it, resolved against the tool's own. */
function placeTextNote(settings: SettingValues = {}, host: NoteHost = createPreviewToolHost()): PlacedTextNote {
  const tool = placeNote(textPlugin, TEXT_PRESS, host);
  const drawingId = soleDrawingId(tool);
  drawingsOf(tool).setSettings(drawingId, resolveSettingValues(textPlugin, settings));
  return { tool, drawingId };
}

/** Selects a wrapped Text note and grabs its wrap handle, answering the pane point the handle stood on. */
function grabWrapHandle(tool: ChartTool, drawingId: string): PanePoint {
  drawingsOf(tool).select(drawingId);
  const box = textNoteBlockOf(WRAPPED_LINE_COUNT, TEXT_NOTE_WRAP_WIDTH_PX);
  const handle = { x: box.right, y: box.middleY };
  expect(tool.pointerDown?.(handle.x, handle.y, 'editExistingDrawing')).toBe(true);
  return handle;
}

/** Drags a note's anchor: selects the drawing, presses its anchor dot and moves the pointer to another spot. */
function dragAnchor(tool: ChartTool, drawingId: string, from: PanePoint, to: PaneSpot): void {
  drawingsOf(tool).select(drawingId);
  const grabbed = tool.pointerDown?.(from.x, from.y, 'editExistingDrawing');
  expect(grabbed).toBe(true);
  tool.pointerMove?.(to[0], to[1]);
  tool.pointerUp?.('released');
}

test('the three note tools sit in the text and notes rail group', () => {
  expect(NOTE_PLACEMENTS.map(({ plugin }) => plugin.id)).toEqual(['text', 'priceLabel', 'flagMark']);
  for (const { plugin } of NOTE_PLACEMENTS) {
    expect(plugin.railGroup).toEqual(NOTES_SECTION);
  }
});

test('each note tool places one drawing with one press', () => {
  for (const { plugin, press } of NOTE_PLACEMENTS) {
    const tool = placeNote(plugin, press, createPreviewToolHost());
    expect(drawingsOf(tool).drawingIds()).toHaveLength(1);
  }
});

test('a press 1 px inside every edge of a Flag mark box selects it', () => {
  const tool = placeNote(flagMarkPlugin, FLAG_PRESS, createPreviewToolHost());
  const drawingId = soleDrawingId(tool);
  for (const [x, y] of flagEdgeSpots(INSIDE_EDGE_PX)) {
    expect(drawingsOf(tool).hits(drawingId, x, y)).toBe(true);
  }
});

test('a press 2 px outside every edge of a Flag mark box misses it', () => {
  const tool = placeNote(flagMarkPlugin, FLAG_PRESS, createPreviewToolHost());
  const drawingId = soleDrawingId(tool);
  for (const [x, y] of flagEdgeSpots(-OUTSIDE_EDGE_PX)) {
    expect(drawingsOf(tool).hits(drawingId, x, y)).toBe(false);
  }
});

test('a Flag mark starts in the flag colour', () => {
  const tool = placeNote(flagMarkPlugin, FLAG_PRESS, createPreviewToolHost());
  expect(readFillStyle(exportedRecordOf(tool).settings, FLAG_COLOR_STYLE_ID).color).toBe(FLAG_START_COLOR);
});

test('a Price label offers the four text look rows and no text row, with bold on', () => {
  // The bubble writes the price of its anchor, so its rows say only how that price looks: no caption to type.
  expect(inputIdsOf(priceLabelPlugin)).toEqual([
    TEXT_COLOR_INPUT_ID,
    TEXT_FONT_SIZE_INPUT_ID,
    TEXT_BOLD_INPUT_ID,
    TEXT_ITALIC_INPUT_ID,
  ]);
  expect(inputRowOf(priceLabelPlugin, TEXT_BOLD_INPUT_ID)).toMatchObject({ defaultValue: true });
});

test('a Price label starts in the selection blue with bright text', () => {
  const tool = placeNote(priceLabelPlugin, PRICE_LABEL_PRESS, priceLabelHost());
  const { settings } = exportedRecordOf(tool);
  expect(settings[TEXT_COLOR_INPUT_ID]).toBe(palette.textBright);
  for (const styleId of PRICE_LABEL_STYLE_IDS) {
    expect(readFillStyle(settings, styleId).color).toBe(palette.selection);
  }
});

/** A Price label placed on its own preview host, with the drawing it made and that drawing's anchor. */
const placePriceLabel = () => {
  const host = priceLabelHost();
  const tool = placeNote(priceLabelPlugin, PRICE_LABEL_PRESS, host);
  const drawingId = soleDrawingId(tool);
  const anchor = anchorPlaceOf(host, exportedRecordOf(tool));
  return { host, tool, drawingId, anchor };
};

test('a press inside a Price label bubble or on its tail selects it', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId, anchor } = placePriceLabel();
    const box = bubbleOf(anchor, PRICE_LABEL_FONT_SIZE_PX);
    // A point a pixel inside the bubble's top-right corner, where only the box of the bubble reaches.
    expect(drawingsOf(tool).hits(drawingId, box.right - INSIDE_EDGE_PX, box.top + INSIDE_EDGE_PX)).toBe(true);
    // The tail runs from the wide end of its base on the bubble's bottom edge down to the anchor dot.
    const tailX = (box.left + TAIL_BASE_INSET_PX + anchor.point.x) / 2;
    const tailY = (box.bottom + anchor.point.y) / 2;
    expect(drawingsOf(tool).hits(drawingId, tailX, tailY)).toBe(true);
  });
});

test('a press right of a Price label bubble or below its anchor misses it', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId, anchor } = placePriceLabel();
    const box = bubbleOf(anchor, PRICE_LABEL_FONT_SIZE_PX);
    const middleY = (box.top + box.bottom) / 2;
    expect(drawingsOf(tool).hits(drawingId, box.right + OUTSIDE_EDGE_PX, middleY)).toBe(false);
    const belowAnchorY = anchor.point.y + MISS_BELOW_ANCHOR_PX;
    expect(drawingsOf(tool).hits(drawingId, anchor.point.x, belowAnchorY)).toBe(false);
  });
});

test('a bigger font size makes the hit box of a Price label higher', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId, anchor } = placePriceLabel();
    const small = bubbleOf(anchor, PRICE_LABEL_FONT_SIZE_PX);
    // A point just above the top edge at the bubble's right end, clear of the tail's reach at either size.
    const aboveSmallTop = { x: small.right - BUBBLE_PADDING_X_PX, y: small.top - OUTSIDE_EDGE_PX };
    expect(drawingsOf(tool).hits(drawingId, aboveSmallTop.x, aboveSmallTop.y)).toBe(false);

    const biggerFont = resolveSettingValues(priceLabelPlugin, { [TEXT_FONT_SIZE_INPUT_ID]: BIG_FONT_SIZE_PX });
    expect(drawingsOf(tool).setSettings(drawingId, biggerFont)).toBe(true);
    const big = bubbleOf(anchor, BIG_FONT_SIZE_PX);
    expect(big.top).toBeLessThan(small.top);
    expect(drawingsOf(tool).hits(drawingId, aboveSmallTop.x, aboveSmallTop.y)).toBe(true);
  });
});

test('painting a Price label writes the price of its anchor at the digits of the pane', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId, anchor } = placePriceLabel();
    expect(paintedTextsOf(tool, drawingId)).toEqual([formatPointPrice(anchor.price, PRICE_DIGITS)]);
  });
});

test('dragging the anchor of a Price label writes its new price', () => {
  withMeasuringDocument(() => {
    const { host, tool, drawingId, anchor } = placePriceLabel();
    expect(paintedTextsOf(tool, drawingId)).toEqual([formatPointPrice(anchor.price, PRICE_DIGITS)]);

    dragAnchor(tool, drawingId, anchor.point, ANCHOR_DRAG_TO);

    const movedPrice = host.geometry.yToPrice(ANCHOR_DRAG_TO[1]);
    expect(movedPrice).not.toBe(anchor.price);
    expect(paintedTextsOf(tool, drawingId)).toEqual([formatPointPrice(movedPrice, PRICE_DIGITS)]);
  });
});

test('a Text note offers the text look rows, then its wrap rows, and its background and border styles', () => {
  expect(inputIdsOf(textPlugin)).toEqual([
    TEXT_INPUT_ID,
    TEXT_COLOR_INPUT_ID,
    TEXT_FONT_SIZE_INPUT_ID,
    TEXT_BOLD_INPUT_ID,
    TEXT_ITALIC_INPUT_ID,
    TEXT_NOTE_WRAP_INPUT_ID,
    TEXT_NOTE_WRAP_WIDTH_INPUT_ID,
  ]);
  expect((textPlugin.styles ?? []).map((style) => style.id)).toEqual([
    TEXT_NOTE_BACKGROUND_STYLE_ID,
    TEXT_NOTE_BORDER_STYLE_ID,
  ]);
});

test('a Text note starts in the selection blue at 14 px, upright and unwrapped, its block unpainted', () => {
  const tool = placeNote(textPlugin, TEXT_PRESS, createPreviewToolHost());
  const { settings } = exportedRecordOf(tool);
  expect(settings[TEXT_COLOR_INPUT_ID]).toBe(palette.selection);
  expect(settings[TEXT_FONT_SIZE_INPUT_ID]).toBe(TEXT_NOTE_FONT_SIZE_PX);
  expect(settings[TEXT_BOLD_INPUT_ID]).toBe(false);
  expect(settings[TEXT_ITALIC_INPUT_ID]).toBe(false);
  expect(settings[TEXT_NOTE_WRAP_INPUT_ID]).toBe(false);
  expect(settings[TEXT_NOTE_WRAP_WIDTH_INPUT_ID]).toBe(TEXT_NOTE_WRAP_WIDTH_PX);
  expect(inputRowOf(textPlugin, TEXT_NOTE_WRAP_WIDTH_INPUT_ID)).toMatchObject({
    minValue: MIN_TEXT_NOTE_WRAP_WIDTH,
  });
  expect(readFillStyle(settings, TEXT_NOTE_BACKGROUND_STYLE_ID)).toEqual({
    visible: false,
    color: TEXT_NOTE_BACKGROUND_COLOR,
  });
  expect(readFillStyle(settings, TEXT_NOTE_BORDER_STYLE_ID)).toEqual({ visible: false, color: palette.muted });
});

test('a Text note block is padded by a sixth of its size around the one line of text it holds', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote({ [TEXT_INPUT_ID]: NOTE_TEXT });
    expectBlockRightEdge(tool, drawingId, textNoteBlockOf(1, NOTE_TEXT.length * TEXT_CHAR_WIDTH_PX));
    expect(paintedTextsOf(tool, drawingId)).toEqual([NOTE_TEXT]);
  });
});

test('a wrapped Text note is the wrap width wide and breaks its text over two lines', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote(WRAPPED_NOTE_SETTINGS);
    expectBlockRightEdge(tool, drawingId, textNoteBlockOf(WRAPPED_LINE_COUNT, TEXT_NOTE_WRAP_WIDTH_PX));
    expect(paintedTextsOf(tool, drawingId)).toEqual([
      WRAPPED_TEXT.slice(0, WRAPPED_LINE_LENGTH),
      WRAPPED_TEXT.slice(WRAPPED_LINE_LENGTH),
    ]);
  });
});

test('a selected Text note wears an outline in the selection blue at 40% opacity and no wrap handle', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote({ [TEXT_INPUT_ID]: NOTE_TEXT });
    expect(outlineOpsOf(tool, drawingId)).toHaveLength(0);
    drawingsOf(tool).select(drawingId);
    const [outline] = outlineOpsOf(tool, drawingId);
    const box = textNoteBlockOf(1, NOTE_TEXT.length * TEXT_CHAR_WIDTH_PX);
    expect(outline.minX).toBeCloseTo(TEXT_PRESS[0], 5);
    expect(outline.maxX).toBeCloseTo(box.right, 5);
    // A note that does not wrap shows no handle of its own.
    expect(opsOf(tool, drawingId, 'fill', palette.panel)).toHaveLength(0);
  });
});

test('a Text note paints its block and outline but no text while the editor holds it', () => {
  const editingHost: NoteHost = { ...createPreviewToolHost(), isEditingText: () => true };
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote(
      { [TEXT_INPUT_ID]: NOTE_TEXT, [`${TEXT_NOTE_BACKGROUND_STYLE_ID}.visible`]: true },
      editingHost,
    );
    drawingsOf(tool).select(drawingId);
    expect(paintedTextsOf(tool, drawingId)).toEqual([]);
    expect(opsOf(tool, drawingId, 'fill', TEXT_NOTE_BACKGROUND_COLOR)).toHaveLength(1);
    expect(outlineOpsOf(tool, drawingId)).toHaveLength(1);
  });
});

test('a wrapped Text note shows a square wrap handle at the middle of its right edge', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote(WRAPPED_NOTE_SETTINGS);
    drawingsOf(tool).select(drawingId);
    const box = textNoteBlockOf(WRAPPED_LINE_COUNT, TEXT_NOTE_WRAP_WIDTH_PX);
    const [handle] = opsOf(tool, drawingId, 'fill', palette.panel);
    expect(handle.maxX - handle.minX).toBe(handle.maxY - handle.minY);
    expect((handle.minX + handle.maxX) / 2).toBeCloseTo(box.right, 5);
    expect((handle.minY + handle.maxY) / 2).toBeCloseTo(box.middleY, 5);
  });
});

test('dragging the wrap handle moves the block right edge with the pointer', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote(WRAPPED_NOTE_SETTINGS);
    const handle = grabWrapHandle(tool, drawingId);
    tool.pointerMove?.(handle.x + WRAP_DRAG_PX, handle.y);
    tool.pointerUp?.('released');
    const wrapWidth = TEXT_NOTE_WRAP_WIDTH_PX + WRAP_DRAG_PX;
    expect(exportedRecordOf(tool).settings[TEXT_NOTE_WRAP_WIDTH_INPUT_ID]).toBe(wrapWidth);
  });
});

test('dragging the wrap handle far left keeps the wrap width at its floor of 100', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placeTextNote(WRAPPED_NOTE_SETTINGS);
    const handle = grabWrapHandle(tool, drawingId);
    tool.pointerMove?.(TEXT_PRESS[0] + OUTSIDE_EDGE_PX, handle.y);
    tool.pointerUp?.('released');
    expect(exportedRecordOf(tool).settings[TEXT_NOTE_WRAP_WIDTH_INPUT_ID]).toBe(MIN_TEXT_NOTE_WRAP_WIDTH);
  });
});

test('a Text note whose text is blank is empty', () => {
  const tool = placeNote(textPlugin, TEXT_PRESS, createPreviewToolHost());
  const drawingId = soleDrawingId(tool);
  expect(drawingsOf(tool).isEmpty(drawingId)).toBe(true);
  drawingsOf(tool).setSettings(drawingId, resolveSettingValues(textPlugin, { [TEXT_INPUT_ID]: '   ' }));
  expect(drawingsOf(tool).isEmpty(drawingId)).toBe(true);
  drawingsOf(tool).setSettings(drawingId, resolveSettingValues(textPlugin, { [TEXT_INPUT_ID]: NOTE_TEXT }));
  expect(drawingsOf(tool).isEmpty(drawingId)).toBe(false);
});
