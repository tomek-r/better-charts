import type {
  ChartDrawTarget,
  ChartPointerDownPurpose,
  ChartPointerUpOutcome,
  ChartTool,
  ChartToolHost,
} from '../../chart/engine/tools/toolContract';
import { TwoCornerGesture, type CornerAnchorReader } from './twoCornerGesture';

/**
 * The tool behind a frame of two corners: a press places the first corner and the pointer drags the
 * second on the pane the first was pressed on. The tool itself decides what a finished frame means and
 * how it paints; the gesture forwards every press and pointer move to its corners and drops the frame
 * still being drawn when another tool takes over, the pointer is asked for or a cancel arrives.
 */
export abstract class TwoCornerTool implements ChartTool {
  protected readonly gesture: TwoCornerGesture;

  /**
   * @param host the chart the corners read their panes and bars from.
   * @param readAnchor the anchor a corner takes: the plain pointer's or the drawing magnet's.
   */
  protected constructor(
    protected readonly host: ChartToolHost,
    readAnchor: CornerAnchorReader,
  ) {
    this.gesture = new TwoCornerGesture(host, readAnchor);
  }

  /** A frame is waiting for its second corner or following the pointer to it. */
  hasGesture(): boolean {
    return this.gesture.hasFrame();
  }

  /** Another tool was picked or the pointer was asked for: the frame still being drawn goes. */
  deactivate(): void {
    this.gesture.drop();
  }

  /** Escape or a cancel drops the frame being drawn; a tool's fixed result is its own to drop too. */
  cancelGesture(): void {
    this.gesture.drop();
  }

  pointerDown(x: number, y: number, purpose: ChartPointerDownPurpose): boolean {
    return this.gesture.press(x, y, purpose);
  }

  pointerMove(x: number, y: number): boolean {
    return this.gesture.follow(x, y);
  }

  /** The pointer moving while no press runs still drags the second corner over the pane. */
  pointerHover(x: number, y: number): void {
    this.gesture.follow(x, y);
  }

  abstract pointerUp(outcome: ChartPointerUpOutcome): boolean;
  abstract draw(target: ChartDrawTarget): void;
}
