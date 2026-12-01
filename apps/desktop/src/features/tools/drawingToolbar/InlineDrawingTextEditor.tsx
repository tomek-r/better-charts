import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import type { ChartDrawingTextEditRequest } from '../../chart/engine/tools/toolContract';
import { findChartToolPlugin } from '../registry';
import { useInlineTextEditStore } from './inlineTextEditStore';
import { useDrawingCommands } from '../useDrawingCommands';

/** The settings key a drawing's text lives under when its tool names no other one, as `textSettingsInputs` does. */
const DEFAULT_TEXT_INPUT_ID = 'text';

/** Where the editor stands in the chart frame, in the frame's own CSS px. */
interface EditorPlacement {
  readonly left: number;
  readonly top: number;
}

/** Keeps an offset inside the frame, so no part of the editor can leave it. */
function insideFrame(offset: number, size: number, frameSize: number): number {
  return Math.min(Math.max(offset, 0), Math.max(frameSize - size, 0));
}

/** The settings key the drawing's text is stored under: the tool's own text input, or the shared one. */
function textInputIdOf(toolId: string): string {
  return findChartToolPlugin(toolId)?.toolbarStyle?.textInputId ?? DEFAULT_TEXT_INPUT_ID;
}

interface InlineTextInputProps {
  readonly request: ChartDrawingTextEditRequest;
  /** Closes the editor without saving, which Escape and a press elsewhere ask. */
  readonly onClose: () => void;
}

/**
 * One drawing's text editor: a floating input centred on the cue that opened it and kept inside the chart
 * frame. Enter saves the text on the drawing, Escape and losing the focus drop the edit.
 */
function InlineTextInput({ request, onClose }: InlineTextInputProps) {
  const commands = useDrawingCommands(request.toolId, request.drawingId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(request.currentText);
  const [placement, setPlacement] = useState<EditorPlacement>({ left: request.x, top: request.y });

  // The editor takes the keyboard as it opens, its text selected, so typing replaces the old one; it is
  // placed before the first paint, so it never shows at a spot the frame would clip.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input === null) {
      return;
    }
    input.focus();
    input.select();
    const frame = input.offsetParent;
    if (frame instanceof HTMLElement) {
      setPlacement({
        left: insideFrame(request.x - input.offsetWidth / 2, input.offsetWidth, frame.clientWidth),
        top: insideFrame(request.y - input.offsetHeight / 2, input.offsetHeight, frame.clientHeight),
      });
    }
  }, [request]);

  const save = () => {
    commands.setSettings({ [textInputIdOf(request.toolId)]: text });
    onClose();
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className="drawing-text-editor"
      aria-label="Drawing text"
      value={text}
      style={{ left: placement.left, top: placement.top }}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          save();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onBlur={onClose}
    />
  );
}

/**
 * The inline editor a drawing's `+ Add text` cue asks for, mounted over the chart frame. It reads the open
 * request from this workspace's scoped store and edits that drawing's text in place; a workspace with no such
 * cue open shows nothing, and a chart with no editor drops the request.
 */
export function InlineDrawingTextEditor() {
  const { chartHost } = useChartResources();
  const store = useInlineTextEditStore();
  const request = useStore(store, (state) => state.request);

  if (request === null) {
    return null;
  }
  const close = () => {
    store.getState().close();
    // The chart keeps the keyboard, as it does when the toolbar goes away under a command.
    chartHost.current?.focus();
  };
  return <InlineTextInput key={`${request.toolId}:${request.drawingId}`} request={request} onClose={close} />;
}
