/** Where a press that may become a vertical drag started, in client coordinates. */
export interface PressPoint {
  readonly clientX: number;
  readonly clientY: number;
}

/**
 * The distance a pointer must travel from the press before it counts as a drag. The chart's library
 * measures the same sum of both axes and decides once, on that move, whether the drag scrolls; the
 * watch reads the first such move in the capture phase, before the library's own move listener.
 */
const DRAG_THRESHOLD_PX = 5;

const LEFT_BUTTON = 0;
const NO_BUTTONS_HELD = 0;
const ONE_FINGER = 1;

const CAPTURE: AddEventListenerOptions = { capture: true };
const PASSIVE_CAPTURE: AddEventListenerOptions = { capture: true, passive: true };
const PASSIVE: AddEventListenerOptions = { passive: true };

/**
 * Watches the presses on a chart host that could start a drag and reports the ones that move mostly
 * vertically. A gesture of the chart itself claims its press before it bubbles here, so a press seen
 * here is one the library itself would pan. The press is the only state: the move and release
 * listeners exist only while one is followed, and they are removed at the first move that decides the
 * drag, at any release, at a second finger or at a move with no button held.
 */
export class VerticalDragWatch {
  private press: PressPoint | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly onVerticalDrag: (press: PressPoint) => void,
  ) {
    host.addEventListener('mousedown', this.onMouseDown);
    host.addEventListener('touchstart', this.onTouchStart, PASSIVE);
  }

  destroy(): void {
    this.host.removeEventListener('mousedown', this.onMouseDown);
    this.host.removeEventListener('touchstart', this.onTouchStart, PASSIVE);
    this.stop();
  }

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (event.button !== LEFT_BUTTON) {
      return;
    }
    this.follow({ clientX: event.clientX, clientY: event.clientY });
  };

  private readonly onTouchStart = (event: TouchEvent): void => {
    const touch = this.singleTouch(event);
    if (touch !== null) {
      this.follow(touch);
    }
  };

  /**
   * The one finger a touch press or move carries, or null when the gesture has more or fewer than one: a
   * second finger is the chart's own pinch, so the watch stops following the press either way.
   */
  private singleTouch(event: TouchEvent): PressPoint | null {
    if (event.touches.length !== ONE_FINGER) {
      this.stop();
      return null;
    }
    const touch = event.touches[0];
    return { clientX: touch.clientX, clientY: touch.clientY };
  }

  /** Starts following a press, attaching the capture move and release listeners only once. */
  private follow(press: PressPoint): void {
    if (this.press === null) {
      this.host.ownerDocument.addEventListener('mousemove', this.onMouseMove, CAPTURE);
      this.host.ownerDocument.addEventListener('mouseup', this.onMouseUp, CAPTURE);
      this.host.addEventListener('touchmove', this.onTouchMove, PASSIVE_CAPTURE);
      this.host.addEventListener('touchend', this.onTouchEnd, PASSIVE_CAPTURE);
      this.host.addEventListener('touchcancel', this.onTouchCancel, PASSIVE_CAPTURE);
    }
    this.press = press;
  }

  /** Stops following the press and removes every listener that only exists while a press is followed. */
  private stop(): void {
    if (this.press === null) {
      return;
    }
    this.press = null;
    this.host.ownerDocument.removeEventListener('mousemove', this.onMouseMove, CAPTURE);
    this.host.ownerDocument.removeEventListener('mouseup', this.onMouseUp, CAPTURE);
    this.host.removeEventListener('touchmove', this.onTouchMove, PASSIVE_CAPTURE);
    this.host.removeEventListener('touchend', this.onTouchEnd, PASSIVE_CAPTURE);
    this.host.removeEventListener('touchcancel', this.onTouchCancel, PASSIVE_CAPTURE);
  }

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (event.buttons === NO_BUTTONS_HELD) {
      this.stop();
      return;
    }
    this.decide({ clientX: event.clientX, clientY: event.clientY });
  };

  private readonly onTouchMove = (event: TouchEvent): void => {
    const touch = this.singleTouch(event);
    if (touch !== null) {
      this.decide(touch);
    }
  };

  /**
   * Decides the drag at its first move of the library's threshold distance: |dx| + |dy| matches the
   * library's own drag test, so the watch decides on the same move it does. The press is reported only
   * when the movement is mostly vertical; either way the watch stops following.
   */
  private decide(at: PressPoint): void {
    const press = this.press;
    if (press === null) {
      return;
    }
    const dx = at.clientX - press.clientX;
    const dy = at.clientY - press.clientY;
    if (Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD_PX) {
      return;
    }
    this.stop();
    if (Math.abs(dy) > Math.abs(dx)) {
      this.onVerticalDrag(press);
    }
  }

  private readonly onMouseUp = (): void => this.stop();

  private readonly onTouchEnd = (): void => this.stop();

  private readonly onTouchCancel = (): void => this.stop();
}
