/** The fake 2D pane the drawing specs paint on and read back. */

import type { ChartDrawTarget } from '../../src/features/chart/engine/tools/toolContract';

/**
 * What one draw walked: the points it moved to, the points it lined to, each stroke it finished, the text
 * of every `fillText` it painted with the fill colour in force as it was written, the box of every rounded
 * mask it asked for, the centre and radius of every arc it swept, and the device-pixel boxes a crisp
 * orthogonal line fills instead of stroking.
 */
export interface PaneCalls {
  readonly moveTo: Array<readonly [number, number]>;
  readonly lineTo: Array<readonly [number, number]>;
  readonly strokes: Array<Readonly<Record<string, unknown>>>;
  /** The dash pattern in force at each `stroke`, so a case can tell a dashed line from a solid one. */
  readonly lineDashAtStroke: number[][];
  readonly fillText: string[];
  /** The `fillStyle` the pane carried at each `fillText`, so a mask behind a text cannot pass for its colour. */
  readonly fillStyleAtFillText: string[];
  /** The `font` the pane carried at each `fillText`, so a case can tell the size a text was written at. */
  readonly fontAtFillText: string[];
  readonly roundRect: Array<readonly [number, number, number, number]>;
  /** The centre and radius of each arc the paint swept, so a case can tell a filled dot from a stroke. */
  readonly arc: Array<readonly [number, number, number]>;
  /** The box of every `fillRect`, in device pixels, which is how a crisp orthogonal line is painted. */
  readonly fillRect: Array<readonly [number, number, number, number]>;
  /** The angle of every `rotate`, in radians, so a case can tell a turned label from an upright one. */
  readonly rotate: number[];
}

/** A blank record for one draw to fill in. */
export function newPaneCalls(): PaneCalls {
  return {
    moveTo: [],
    lineTo: [],
    strokes: [],
    lineDashAtStroke: [],
    fillText: [],
    fillStyleAtFillText: [],
    fontAtFillText: [],
    roundRect: [],
    arc: [],
    fillRect: [],
    rotate: [],
  };
}

/** The fake pane stands in for either of the two things drawing code is handed a pane as. */
export type FakePane = ChartDrawTarget & CanvasRenderingContext2D;

/**
 * A pane for drawing code to paint on: the path it walks is recorded on `calls`, and every other canvas
 * method or style it reaches for is answered here — an unknown method hands the pane back, so a chain
 * such as a gradient's `addColorStop` still runs — which saves these cases from listing the whole 2D API.
 */
export function fakePane(calls: PaneCalls): FakePane {
  /** Answers for a canvas call this file does not read back, handing the pane on so a chain still runs. */
  let handedOn: () => unknown = () => undefined;
  /** The fill colour and dash a `save` has put aside, which its `restore` puts back. */
  const savedStates: Array<{ readonly fillStyle: string; readonly lineDash: readonly number[] }> = [];
  /** The dash pattern `setLineDash` last asked for, which the next `stroke` is recorded with. */
  let lineDash: number[] = [];

  const pane: Record<string, unknown> = {
    canvas: { width: 800, height: 600 },
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'source-over',
    measureText: (text: string) => ({
      width: text.length * 7,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 3,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * 7,
      fontBoundingBoxAscent: 9,
      fontBoundingBoxDescent: 3,
    }),
    moveTo: (x: number, y: number) => calls.moveTo.push([x, y]),
    lineTo: (x: number, y: number) => calls.lineTo.push([x, y]),
    // Only the text, its fill colour and its font are read back: the line a text was painted on is the text's
    // own business, while a mask behind it must leave the fill alone and the font is what tells its own size.
    fillText: (text: string) => {
      calls.fillText.push(text);
      calls.fillStyleAtFillText.push(String(pane.fillStyle));
      calls.fontAtFillText.push(String(pane.font));
    },
    // The fake carries the fill colour and the dash across a save and a restore, the canvas state a mask or a
    // styled line paints in and the paint after it must not inherit; every other style stays as set, which is
    // how the cases above read it back.
    save: () => {
      savedStates.push({ fillStyle: String(pane.fillStyle), lineDash: [...lineDash] });
    },
    restore: () => {
      const saved = savedStates.pop();
      if (saved !== undefined) {
        pane.fillStyle = saved.fillStyle;
        lineDash = [...saved.lineDash];
      }
    },
    // Every rounded mask is recorded by its box, so a case can tell which lines were masked at all.
    roundRect: (x: number, y: number, width: number, height: number) => calls.roundRect.push([x, y, width, height]),
    // An arc is recorded by its centre and radius, so a case can tell a dot painted on the line from a stroke.
    arc: (x: number, y: number, radius: number) => calls.arc.push([x, y, radius]),
    // A crisp orthogonal line is filled rather than stroked, so its device-pixel box is what a case reads.
    fillRect: (x: number, y: number, width: number, height: number) => calls.fillRect.push([x, y, width, height]),
    // The turn a label was written at, so a case can tell one reading along its line from an upright one.
    rotate: (angle: number) => calls.rotate.push(angle),
    // A dash is recorded so a case can tell a solid line from a dashed one, at the stroke that ran with it.
    setLineDash: (segments: number[] = []) => {
      lineDash = [...segments];
    },
    // A stroke is recorded as the path it finished and the dash it finished it in, so a case can tell the
    // edges apart and read the pattern each one ran with.
    stroke: () => {
      calls.lineDashAtStroke.push([...lineDash]);
      calls.strokes.push({ moveTo: calls.moveTo.length, lineTo: calls.lineTo.length });
    },
  };

  const fake = new Proxy(pane, {
    get: (target, key) => {
      const value = target[key as string];
      if (value !== undefined) {
        return value;
      }
      return typeof key === 'string' ? handedOn : undefined;
    },
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  });

  handedOn = () => fake;

  return fake as unknown as FakePane;
}
