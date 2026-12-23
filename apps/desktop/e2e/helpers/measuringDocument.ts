/**
 * A document for the node specs whose drawings measure text: the measurer the hover and the press read
 * their text widths with asks a canvas for it, and a node run has no document. Its canvas measures every
 * character at the fixed width the recording canvases of these specs measure, so a box a press sees is the
 * text that was painted.
 */

/** One character's measured width in the node specs' canvas, in pane CSS px. */
export const TEXT_CHAR_WIDTH_PX = 10;

/** The 2D context the stand-in document hands out: it measures text and paints nothing. */
interface MeasuringCanvasContext {
  /** The font a drawing sets to measure in at, which this context reads no glyph from. */
  font: string;
  measureText(text: string): { readonly width: number };
}

/** A document that builds a canvas whose 2D context measures text. */
interface MeasuringDocument {
  createElement(): { getContext(): MeasuringCanvasContext };
}

/** A measure of `text` at the fixed width per character the specs' canvases measure. */
function measuringContext(): MeasuringCanvasContext {
  return {
    font: '',
    measureText: (text) => ({ width: text.length * TEXT_CHAR_WIDTH_PX }),
  };
}

/** The stand-in document, which answers a canvas for every element it is asked for. */
function measuringDocument(): MeasuringDocument {
  return { createElement: () => ({ getContext: () => measuringContext() }) };
}

/**
 * Runs `run` while a document whose canvas measures text stands in, and takes that document away again
 * whatever `run` does: what the hover and the press of a level text read their widths with.
 */
export function withMeasuringDocument<T>(run: () => T): T {
  const globals = globalThis as { document?: unknown };
  const previousDocument = globals.document;
  globals.document = measuringDocument();
  try {
    return run();
  } finally {
    globals.document = previousDocument;
  }
}
