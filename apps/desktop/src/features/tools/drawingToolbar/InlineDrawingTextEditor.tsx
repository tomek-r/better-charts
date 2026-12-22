import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import type { ChartDrawingTextEditRequest } from '../../chart/engine/tools/toolContract';
import { findChartToolPlugin } from '../registry';
import { useInlineTextEditStore } from './inlineTextEditStore';
import { useDrawingCommands } from '../useDrawingCommands';
import { useDrawingSelection } from './useDrawingSelection';

/** The settings key a drawing's text lives under when its tool names no other one, as `textSettingsInputs` does. */
const DEFAULT_TEXT_INPUT_ID = 'text';

/** What a line break pasted into an edit of one line becomes, since that edit holds no second line. */
const SINGLE_LINE_BREAK = ' ';

/** Where the editor stands in the chart frame, in the frame's own CSS px. */
interface EditorPlacement {
  readonly left: number;
  readonly top: number;
}

/** Keeps an offset inside the frame, so no part of the editor can leave it. */
function insideFrame(offset: number, size: number, frameSize: number): number {
  return Math.min(Math.max(offset, 0), Math.max(frameSize - size, 0));
}

/** Where the editor stands once centred on the cue at `x`, `y`: `null` when it has no frame to be kept inside. */
function placementOf(editor: HTMLDivElement, x: number, y: number): EditorPlacement | null {
  const frame = editor.offsetParent;
  if (!(frame instanceof HTMLElement)) {
    return null;
  }
  return {
    left: insideFrame(x - editor.offsetWidth / 2, editor.offsetWidth, frame.clientWidth),
    top: insideFrame(y - editor.offsetHeight / 2, editor.offsetHeight, frame.clientHeight),
  };
}

/** The settings key the drawing's text is stored under: the tool's own text input, or the shared one. */
function textInputIdOf(toolId: string): string {
  return findChartToolPlugin(toolId)?.toolbarStyle?.textInputId ?? DEFAULT_TEXT_INPUT_ID;
}

/** The settings key the edit writes: the text it names, or the tool's own text input while it names none. */
function textSettingKeyOf(request: ChartDrawingTextEditRequest): string {
  return request.textKey ?? textInputIdOf(request.toolId);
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
 * One drawing's text editor: an editable line of text centred on the cue that opened it, turned with the text
 * it edits and kept inside the chart frame. The browser lays the text out itself, so every line typed is seen
 * at the drawing's own size while it is edited. Command-Enter (or Control-Enter) saves the text on the drawing,
 * a press elsewhere saves it too, and Escape drops the edit. An edit of a single line saves on Enter alone and
 * holds one line, so a line break pasted into it reads as one space.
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
    // The editor grows and shrinks with the text, so it is re-centred on the cue after every change: placed
    // before the paint, it never shows off the cue it edits, nor at a spot the frame would clip.
    const next = placementOf(editor, request.x, request.y);
    if (next !== null) {
      setPlacement(next);
    }
  }, [request]);

  const save = () => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    commands.setSettings({ [textSettingKeyOf(request)]: textRef.current });
    onClose();
  };

  const cancel = () => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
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
      style={{
        left: placement.left,
        top: placement.top,
        transform: request.angle ? `rotate(${request.angle}rad)` : undefined,
        fontSize: request.fontSize,
      }}
      onInput={(event) => {
        const editor = event.currentTarget;
        const text = storedTextOf(editor);
        textRef.current = singleLine ? oneLine(text) : text;
        // The editor grew or shrank with what was typed, so it is re-centred on the cue again.
        const next = placementOf(editor, request.x, request.y);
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

  if (request === null || !editing) {
    return null;
  }
  return <InlineTextInput key={editKeyOf(request)} request={request} onClose={close} />;
}
