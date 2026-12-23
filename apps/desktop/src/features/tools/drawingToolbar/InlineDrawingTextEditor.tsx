import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useStore } from 'zustand';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingTextEditRequest, ChartDrawingTextLook } from '../../chart/engine/tools/toolContract';
import { findChartToolPlugin } from '../registry';
import { useInlineTextEditStore } from './inlineTextEditStore';
import { useDrawingCommands } from '../useDrawingCommands';
import { useDrawingSelection } from './useDrawingSelection';

/** The settings key a drawing's text lives under when its tool names no other one, as `textSettingsInputs` does. */
const DEFAULT_TEXT_INPUT_ID = 'text';

/** What a line break pasted into an edit of one line becomes, since that edit holds no second line. */
const SINGLE_LINE_BREAK = ' ';

/** The step from a text to the next one, and to the one before it, which Tab and Shift-Tab take. */
const NEXT_TEXT_STEP = 1;
const PREVIOUS_TEXT_STEP = -1;

/** The part of its own box the editor stands on the cue with while a request names no origin: its centre. */
const CENTRE_ORIGIN = { x: 0.5, y: 0.5 };

/** Where the editor stands in the chart frame, in the frame's own CSS px. */
interface EditorPlacement {
  readonly left: number;
  readonly top: number;
}

/** Keeps an offset inside the frame, so no part of the editor can leave it. */
function insideFrame(offset: number, size: number, frameSize: number): number {
  return Math.min(Math.max(offset, 0), Math.max(frameSize - size, 0));
}

/**
 * Where the editor stands once the part of its box the request names as its origin, its centre while it names
 * none, sits on the cue at `x`, `y`: `null` when it has no frame to be kept inside.
 */
function placementOf(editor: HTMLDivElement, request: ChartDrawingTextEditRequest): EditorPlacement | null {
  const frame = editor.offsetParent;
  if (!(frame instanceof HTMLElement)) {
    return null;
  }
  const origin = request.origin ?? CENTRE_ORIGIN;
  return {
    left: insideFrame(request.x - editor.offsetWidth * origin.x, editor.offsetWidth, frame.clientWidth),
    top: insideFrame(request.y - editor.offsetHeight * origin.y, editor.offsetHeight, frame.clientHeight),
  };
}

/**
 * The width and the wrapping of a looked text: a wrap width and a max width both hold the text alone, their
 * padding outside them, and wrap it as the canvas wraps the drawing's text, at its spaces and inside a word
 * wider than the width. The box of a wrap width takes that width and the box of a max width the longest
 * line's; without either the text breaks only at its line breaks.
 */
function wrappedStyleOf(look: ChartDrawingTextLook): CSSProperties {
  const textWidth = look.wrapWidth ?? look.maxWidth;
  if (textWidth === undefined) {
    return { whiteSpace: 'pre' };
  }
  const wrapping: CSSProperties = { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' };
  if (look.maxWidth !== undefined) {
    return { ...wrapping, width: 'max-content', maxWidth: textWidth + look.paddingX * 2 };
  }
  return { ...wrapping, width: textWidth + look.paddingX * 2 };
}

/** The look the drawing paints its text with, which the editor copies to stand exactly over that text block. */
function lookStyleOf(look: ChartDrawingTextLook): CSSProperties {
  return {
    fontSize: look.fontSize,
    fontWeight: look.bold ? 'bold' : 'normal',
    fontStyle: look.italic ? 'italic' : 'normal',
    color: look.color,
    padding: `${look.paddingY}px ${look.paddingX}px`,
    textAlign: look.align,
    background: 'transparent',
    minWidth: 0,
    ...wrappedStyleOf(look),
  };
}

/**
 * The editor's own styles: where it stands in the frame, the rotation the drawing's text is painted at, and
 * the look the drawing paints that text with; a request without a look leaves the editor its css look.
 */
function editorStyleOf(request: ChartDrawingTextEditRequest, placement: EditorPlacement): CSSProperties {
  return {
    left: placement.left,
    top: placement.top,
    transform: request.angle ? `rotate(${request.angle}rad)` : undefined,
    ...(request.look === undefined ? { fontSize: request.fontSize } : lookStyleOf(request.look)),
  };
}

/**
 * Clears the nodes the browser leaves behind when the last character goes: the css shows the look's
 * placeholder only while the editor holds no node at all, and a line break left there would stand as a line
 * the drawing does not have.
 */
function dropLeftoverNodes(editor: HTMLDivElement, text: string): void {
  if (text === '' && editor.childNodes.length > 0) {
    editor.replaceChildren();
  }
}

/** The settings key the drawing's text is stored under: the tool's own text input, or the shared one. */
function textInputIdOf(toolId: string): string {
  return findChartToolPlugin(toolId)?.toolbarStyle?.textInputId ?? DEFAULT_TEXT_INPUT_ID;
}

/** The key the text stands under: the one the edit names, or the tool's own text input while it names none. */
function textKeyOf(request: ChartDrawingTextEditRequest): string {
  return request.textKey ?? textInputIdOf(request.toolId);
}

/**
 * The settings that write one text of the drawing, given the settings the drawing is shown with: the tool's
 * own holder while it keeps its texts inside another setting, or the text's own key while it does not.
 */
function textSettingsOf(
  request: ChartDrawingTextEditRequest,
  text: string,
  shown: SettingValues | undefined,
): SettingValues {
  const textKey = textKeyOf(request);
  const textSettings = findChartToolPlugin(request.toolId)?.textSettings;
  if (textSettings === undefined) {
    return { [textKey]: text };
  }
  return textSettings(textKey, text, shown ?? {});
}

/**
 * The identity of one open edit: one text of one drawing, so an editor opened on another text of the same
 * drawing starts anew instead of carrying the text of the one before.
 */
function editKeyOf(request: ChartDrawingTextEditRequest): string {
  const drawing = `${request.toolId}:${request.drawingId}`;
  return request.textKey === undefined ? drawing : `${drawing}:${request.textKey}`;
}

/** The text as the drawing stores it: plain `\n` newlines, as the browser lays them out in the editor. */
function storedTextOf(editor: HTMLDivElement): string {
  return (editor.textContent ?? '').replace(/\r\n/g, '\n');
}

/** One line of text: a line break an edit of one line cannot hold reads as one space. */
function oneLine(text: string): string {
  return text.replace(/\n/g, SINGLE_LINE_BREAK);
}

interface InlineTextInputProps {
  readonly request: ChartDrawingTextEditRequest;
  /** Closes the editor without saving, which Escape and a press elsewhere ask. */
  readonly onClose: () => void;
}

/**
 * One drawing's text editor: an editable line of text standing with its origin on the cue that opened it,
 * turned with the text it edits and kept inside the chart frame. A request that carries the drawing's look
 * gives the editor that look, so the editor shows the text, the caret and the selection alone over the box the
 * drawing paints, and every key typed previews on the drawing itself. Command-Enter (or Control-Enter) saves
 * the text on the drawing, a press elsewhere saves it too, and Escape drops the edit and its preview. An edit
 * of a single line saves on Enter alone and holds one line, so a line break pasted into it reads as one space.
 * A tool that keeps its texts inside another setting steps to the next text on Tab and to the previous one on
 * Shift-Tab, saving this one first. The drawing is dropped when the edit ends and it has nothing to show.
 */
function InlineTextInput({ request, onClose }: InlineTextInputProps) {
  const commands = useDrawingCommands(request.toolId, request.drawingId);
  const editorRef = useRef<HTMLDivElement>(null);
  // The text as it stands in the editor: the DOM owns it once the edit opens, so only a copy is kept here,
  // normalised to the plain `\n` newlines the drawing stores.
  const textRef = useRef(request.currentText);
  // The edit ends once: a blur that follows a save or an Escape must not close it a second time, nor save.
  const settledRef = useRef(false);
  const [placement, setPlacement] = useState<EditorPlacement>({ left: request.x, top: request.y });
  const singleLine = request.singleLine === true;
  const look = request.look;
  // Only a tool that keeps its texts inside another setting has more than one text to step between.
  const keepsTexts = findChartToolPlugin(request.toolId)?.textSettings !== undefined;

  // The editor takes the keyboard as it opens, its text selected, so typing replaces the old one.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (editor === null) {
      return;
    }
    editor.textContent = request.currentText;
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    // The editor grows and shrinks with the text, so it is re-placed on the cue after every change: placed
    // before the paint, it never shows off the cue it edits, nor at a spot the frame would clip.
    const next = placementOf(editor, request);
    if (next !== null) {
      setPlacement(next);
    }
  }, [request]);

  /** The settings that write one text of this drawing, given the settings the drawing is shown with. */
  const textSettingsFor = (text: string): SettingValues => textSettingsOf(request, text, commands.currentSettings());

  /** Shows the text on the drawing itself while it is typed, which only a drawing with a look can preview. */
  const previewText = (text: string) => {
    if (look !== undefined) {
      commands.previewSettings(textSettingsFor(text));
    }
  };

  /** Drops the preview of the text, so the drawing paints the text it holds again. */
  const endPreview = () => {
    if (look !== undefined) {
      commands.endSettingsPreview();
    }
  };

  const save = () => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    commands.setSettings(textSettingsFor(textRef.current));
    commands.dropIfEmpty();
    onClose();
  };

  /**
   * Opens the editor on the drawing's next or previous text: this one is saved first, so the new request
   * reaches the store only once this edit has let the keyboard go.
   */
  const stepToText = (step: 1 | -1) => {
    save();
    commands.editNextText(textKeyOf(request), step);
  };

  const cancel = () => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    endPreview();
    commands.dropIfEmpty();
    onClose();
  };

  // A press anywhere but the editor settles the edit at once, so the press reaches the chart as one that
  // already ended it: the listener runs in the capture phase, before the chart's own pointer handlers and
  // before the blur the removal would otherwise report, which would close the editor a second time.
  const saveOnOutsidePress = useEffectEvent((event: PointerEvent) => {
    const editor = editorRef.current;
    if (editor !== null && event.target instanceof Node && !editor.contains(event.target)) {
      save();
    }
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => saveOnOutsidePress(event);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  return (
    <div
      ref={editorRef}
      role="textbox"
      aria-multiline={singleLine ? 'false' : 'true'}
      aria-label="Drawing text"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      className="drawing-text-editor"
      data-placeholder={look?.placeholder}
      aria-placeholder={look?.placeholder}
      style={editorStyleOf(request, placement)}
      onInput={(event) => {
        const editor = event.currentTarget;
        const text = storedTextOf(editor);
        dropLeftoverNodes(editor, text);
        textRef.current = singleLine ? oneLine(text) : text;
        // Every key shows on the drawing, which paints the text the editor previews while it is typed.
        previewText(textRef.current);
        // The editor grew or shrank with what was typed, so it is re-placed on the cue again.
        const next = placementOf(editor, request);
        if (next !== null) {
          setPlacement(next);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
          return;
        }
        // Tab steps to the drawing's next text, and Shift-Tab to its previous one, for a tool that has
        // several; every other drawing leaves Tab to the browser.
        if (event.key === 'Tab' && keepsTexts) {
          event.preventDefault();
          stepToText(event.shiftKey ? PREVIOUS_TEXT_STEP : NEXT_TEXT_STEP);
          return;
        }
        // A single line saves on Enter; a multi-line text types a newline there, as in any text box, and
        // saves on the chord the drawing menus use.
        if (event.key !== 'Enter' || (!singleLine && !(event.metaKey || event.ctrlKey))) {
          return;
        }
        event.preventDefault();
        save();
      }}
      onBlur={save}
    />
  );
}

/**
 * The inline editor a drawing's text asks for, mounted over the chart frame. It reads the open request from
 * this workspace's scoped store and edits that one text of the drawing in place; a workspace with no such
 * request open shows nothing, and a chart with no editor drops the request. The editor only stands while its
 * drawing is the chart's selection: one left over another selection, or on a deleted drawing, is dropped.
 */
export function InlineDrawingTextEditor() {
  const { chartHost } = useChartResources();
  const store = useInlineTextEditStore();
  const request = useStore(store, (state) => state.request);
  const selection = useDrawingSelection();
  const editing =
    request !== null &&
    selection !== null &&
    selection.toolId === request.toolId &&
    selection.drawingId === request.drawingId;
  const close = () => {
    store.getState().close();
    // The chart keeps the keyboard, as it does when the toolbar goes away under a command.
    chartHost.current?.focus();
  };
  // A request whose drawing is no longer selected is dropped rather than left floating over the chart.
  const closeDeselected = useEffectEvent(close);
  useEffect(() => {
    if (request !== null && !editing) {
      closeDeselected();
    }
  }, [editing, request]);
  // The text edited last goes with its drawing, so a command of the toolbar never acts on one left behind.
  useEffect(() => {
    store.getState().dropDeselectedLastEdit(selection);
  }, [selection, store]);

  if (request === null || !editing) {
    return null;
  }
  return <InlineTextInput key={editKeyOf(request)} request={request} onClose={close} />;
}
