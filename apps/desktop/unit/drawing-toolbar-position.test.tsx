// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  framePanelStyle,
  useDrawingToolbarPosition,
  type DrawingToolbarPosition,
} from '../src/features/tools/drawingToolbar/useDrawingToolbarPosition';
import {
  FAVORITE_BAR_POSITION_KEY,
  loadFavoriteBarPosition,
  saveFavoriteBarPosition,
} from '../src/features/tools/favorites/favoriteDrawingTools';

afterEach(cleanup);

const DEFAULT_TOP_PX = 56;
const GRIP_LABEL = 'Drag toolbar';
const OWNER_POINTER = 1;
const STRANGER_POINTER = 2;
const PANEL_SIZE = { width: 200, height: 40 } as const;

interface Size {
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface FrameGeometry extends Size {
  readonly pageLeft: number;
  readonly pageTop: number;
}

const FRAME: FrameGeometry = { pageLeft: 100, pageTop: 50, width: 1000, height: 600 };
const SQUEEZED_FRAME: FrameGeometry = { pageLeft: 100, pageTop: 50, width: 150, height: 30 };
const PANEL_SIZED_FRAME: FrameGeometry = { ...FRAME, width: PANEL_SIZE.width, height: PANEL_SIZE.height };

// Frame 1000x600 at page (100, 50) around a 200x40 panel leaves a free room of 800x560.
// The default panel stands at page (100 + 400, 50 + 56) = (500, 106), so grabbing its centre (600, 126)
// takes offsets (100, 20). Moving the pointer to (600, 350) leaves the panel's top-left at (500, 330):
// across = (500 - 100) / 800 = 0.5 and down = (330 - 50) / 560 = 0.5.
const ROOM_CENTRE_POINT: Point = { x: 600, y: 350 };
const FAR_BOTTOM_RIGHT: Point = { x: 5000, y: 5000 };
const FAR_TOP_LEFT: Point = { x: -5000, y: -5000 };
// Any point well outside a frame that has no free room: the panel can only stand at 0 / 0.
const ZERO_ROOM_DRAG_TARGET: Point = { x: 500, y: 300 };

function rectOf(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top } as DOMRect;
}

function centreOf(box: DOMRect): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function defaultPanelBox(): DOMRect {
  const left = FRAME.pageLeft + (FRAME.width - PANEL_SIZE.width) / 2;
  return rectOf(left, FRAME.pageTop + DEFAULT_TOP_PX, PANEL_SIZE.width, PANEL_SIZE.height);
}

/** jsdom lays nothing out, so the sizes and boxes the hook reads are written onto the elements. */
function defineBox(element: HTMLElement, size: Size, box: DOMRect): void {
  Object.defineProperty(element, 'clientWidth', { value: size.width, configurable: true });
  Object.defineProperty(element, 'clientHeight', { value: size.height, configurable: true });
  Object.defineProperty(element, 'offsetWidth', { value: size.width, configurable: true });
  Object.defineProperty(element, 'offsetHeight', { value: size.height, configurable: true });
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => box, configurable: true });
}

interface Placement {
  readonly initial: DrawingToolbarPosition;
  readonly store: (position: DrawingToolbarPosition) => void;
}

interface ToolbarHostProps {
  readonly placement?: Placement | undefined;
}

function shareText(position: DrawingToolbarPosition, share: 'across' | 'down'): string {
  if (position.anchor !== 'dragged') {
    return '';
  }
  return String(position[share]);
}

function ToolbarHost({ placement }: ToolbarHostProps) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const { position, gripHandlers } = useDrawingToolbarPosition(panel, placement);
  return (
    <div data-testid="frame" style={{ position: 'relative' }}>
      <div
        data-testid="panel"
        ref={setPanel}
        style={{ position: 'absolute', ...framePanelStyle(position, DEFAULT_TOP_PX) }}
      />
      <button type="button" aria-label={GRIP_LABEL} {...gripHandlers} />
      <span
        data-testid="place"
        data-anchor={position.anchor}
        data-across={shareText(position, 'across')}
        data-down={shareText(position, 'down')}
      />
    </div>
  );
}

function shownPlace(): DrawingToolbarPosition {
  const place = screen.getByTestId('place');
  if (place.dataset.anchor !== 'dragged') {
    return { anchor: 'topCentre' };
  }
  return { anchor: 'dragged', across: Number(place.dataset.across), down: Number(place.dataset.down) };
}

interface MountedToolbar {
  readonly grip: HTMLElement;
  readonly panelBox: DOMRect;
}

function mountToolbar(frameGeometry: FrameGeometry, panelBox: DOMRect, placement?: Placement): MountedToolbar {
  render(<ToolbarHost placement={placement} />);
  const frameElement = screen.getByTestId('frame');
  const panelElement = screen.getByTestId('panel');
  const frameBox = rectOf(frameGeometry.pageLeft, frameGeometry.pageTop, frameGeometry.width, frameGeometry.height);
  defineBox(frameElement, frameGeometry, frameBox);
  defineBox(panelElement, PANEL_SIZE, panelBox);
  Object.defineProperty(panelElement, 'offsetParent', { value: frameElement, configurable: true });
  const grip = screen.getByRole('button', { name: GRIP_LABEL });
  for (const method of ['setPointerCapture', 'releasePointerCapture']) {
    Object.defineProperty(grip, method, { value: () => undefined, configurable: true });
  }
  return { grip, panelBox };
}

function firePointer(
  grip: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: Point,
  pointerId: number,
): void {
  // jsdom keeps no pointer coordinates, so the field is put on the mouse event the pointer type rides on.
  const event = new MouseEvent(type, { bubbles: true, clientX: point.x, clientY: point.y });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  fireEvent(grip, event);
}

function dragPanelCentre(toolbar: MountedToolbar, target: Point): void {
  const grabPoint = centreOf(toolbar.panelBox);
  firePointer(toolbar.grip, 'pointerdown', grabPoint, OWNER_POINTER);
  firePointer(toolbar.grip, 'pointermove', target, OWNER_POINTER);
  firePointer(toolbar.grip, 'pointerup', target, OWNER_POINTER);
}

/** Drags the panel of a frame that leaves no free room, where only the 0 / 0 place exists. */
function dragPanelInFrameWithNoRoom(frameGeometry: FrameGeometry): DrawingToolbarPosition {
  const panelBox = rectOf(frameGeometry.pageLeft, frameGeometry.pageTop, PANEL_SIZE.width, PANEL_SIZE.height);
  const toolbar = mountToolbar(frameGeometry, panelBox);
  dragPanelCentre(toolbar, ZERO_ROOM_DRAG_TARGET);
  return shownPlace();
}

interface RecordingPlacement {
  readonly placement: Placement;
  readonly stored: DrawingToolbarPosition[];
}

function recordPlacement(initial: DrawingToolbarPosition): RecordingPlacement {
  const stored: DrawingToolbarPosition[] = [];
  return {
    stored,
    placement: {
      initial,
      store: (position) => {
        stored.push(position);
      },
    },
  };
}

interface MemoryStorage extends Pick<Storage, 'getItem' | 'setItem'> {
  readonly values: Map<string, string>;
}

function memoryStorage(entries: Readonly<Record<string, string>> = {}): MemoryStorage {
  const values = new Map(Object.entries(entries));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function storedBarJson(storage: MemoryStorage): unknown {
  const raw = storage.values.get(FAVORITE_BAR_POSITION_KEY);
  if (raw === undefined) {
    return undefined;
  }
  return JSON.parse(raw) as unknown;
}

describe('framePanelStyle', () => {
  it('centres the panel over the frame top edge by default', () => {
    expect(framePanelStyle({ anchor: 'topCentre' }, DEFAULT_TOP_PX)).toEqual({
      left: '50%',
      top: DEFAULT_TOP_PX,
      transform: 'translateX(-50%)',
    });
  });

  it('places a dragged panel by shares of the free room', () => {
    expect(framePanelStyle({ anchor: 'dragged', across: 0.25, down: 1 }, DEFAULT_TOP_PX)).toEqual({
      left: '25%',
      top: '100%',
      transform: 'translate(-25%, -100%)',
    });
  });
});

describe('useDrawingToolbarPosition', () => {
  it('parks the panel at the middle of the free room', () => {
    const toolbar = mountToolbar(FRAME, defaultPanelBox());
    dragPanelCentre(toolbar, ROOM_CENTRE_POINT);
    expect(shownPlace()).toEqual({ anchor: 'dragged', across: 0.5, down: 0.5 });
  });

  it('pressing the grip leaves the panel where it stands', () => {
    const toolbar = mountToolbar(FRAME, defaultPanelBox());
    firePointer(toolbar.grip, 'pointerdown', centreOf(toolbar.panelBox), OWNER_POINTER);
    const place = shownPlace();
    if (place.anchor !== 'dragged') {
      throw new Error('the press should leave the panel at its dragged place');
    }
    expect(place.across).toBe(0.5);
    expect(place.down).toBeCloseTo(0.1);
  });

  it('stops a drag past the right and bottom edges at 1 / 1', () => {
    const toolbar = mountToolbar(FRAME, defaultPanelBox());
    dragPanelCentre(toolbar, FAR_BOTTOM_RIGHT);
    expect(shownPlace()).toEqual({ anchor: 'dragged', across: 1, down: 1 });
  });

  it('stops a drag past the left and top edges at 0 / 0', () => {
    const toolbar = mountToolbar(FRAME, defaultPanelBox());
    dragPanelCentre(toolbar, FAR_TOP_LEFT);
    expect(shownPlace()).toEqual({ anchor: 'dragged', across: 0, down: 0 });
  });

  it('stands at 0 / 0, never NaN or Infinity, when the frame leaves no room', () => {
    expect(dragPanelInFrameWithNoRoom(SQUEEZED_FRAME)).toEqual({ anchor: 'dragged', across: 0, down: 0 });
  });

  it('stands at 0 / 0, never NaN, when the frame is exactly as large as the panel', () => {
    expect(dragPanelInFrameWithNoRoom(PANEL_SIZED_FRAME)).toEqual({ anchor: 'dragged', across: 0, down: 0 });
  });

  it('ignores a move from another pointer and a move after the pointer is lifted', () => {
    const toolbar = mountToolbar(FRAME, defaultPanelBox());
    firePointer(toolbar.grip, 'pointerdown', centreOf(toolbar.panelBox), OWNER_POINTER);
    firePointer(toolbar.grip, 'pointermove', ROOM_CENTRE_POINT, OWNER_POINTER);
    const dragged = shownPlace();
    expect(dragged).toEqual({ anchor: 'dragged', across: 0.5, down: 0.5 });

    firePointer(toolbar.grip, 'pointermove', FAR_BOTTOM_RIGHT, STRANGER_POINTER);
    expect(shownPlace()).toEqual(dragged);

    firePointer(toolbar.grip, 'pointerup', ROOM_CENTRE_POINT, OWNER_POINTER);
    firePointer(toolbar.grip, 'pointermove', FAR_TOP_LEFT, OWNER_POINTER);
    expect(shownPlace()).toEqual(dragged);
  });

  it('starts at the placement place and writes every dragged place to it', () => {
    const recording = recordPlacement({ anchor: 'dragged', across: 0.2, down: 0.3 });
    const toolbar = mountToolbar(FRAME, defaultPanelBox(), recording.placement);
    expect(shownPlace()).toEqual(recording.placement.initial);

    dragPanelCentre(toolbar, ROOM_CENTRE_POINT);
    expect(recording.stored).toContainEqual({ anchor: 'dragged', across: 0.5, down: 0.5 });
  });

  it('writes nothing while the panel stands at its default place', () => {
    const recording = recordPlacement({ anchor: 'topCentre' });
    mountToolbar(FRAME, defaultPanelBox(), recording.placement);
    expect(shownPlace()).toEqual({ anchor: 'topCentre' });
    expect(recording.stored).toEqual([]);
  });
});

describe('favorite bar place storage', () => {
  const unusableStored = [
    { label: 'pixels from the earlier version', stored: '{"left":1408,"top":475}' },
    { label: 'a null value', stored: 'null' },
    { label: 'broken JSON', stored: '{"across":0.5' },
    { label: 'shares written as text', stored: '{"across":"0.5","down":0.5}' },
    { label: 'only the down share written as text', stored: '{"across":0.5,"down":"0.5"}' },
    { label: 'a missing key', stored: null },
    { label: 'a missing down share', stored: '{"across":0.5}' },
    { label: 'an across share too large for a number', stored: '{"across":1e999,"down":0.5}' },
    { label: 'a down share too large for a number', stored: '{"across":0.5,"down":1e999}' },
  ];

  it('keeps the key the earlier pixel version wrote under', () => {
    expect(FAVORITE_BAR_POSITION_KEY).toBe('better-charts.favorite-toolbar-pos');
  });

  it('round-trips a dragged place through storage', () => {
    const storage = memoryStorage();
    const place: DrawingToolbarPosition = { anchor: 'dragged', across: 0.25, down: 1 };
    saveFavoriteBarPosition(place, storage);
    expect(loadFavoriteBarPosition(storage)).toEqual(place);
  });

  it('writes shares, not pixels, under the bar position key', () => {
    const storage = memoryStorage();
    saveFavoriteBarPosition({ anchor: 'dragged', across: 0.4, down: 0.75 }, storage);
    expect(storedBarJson(storage)).toEqual({ across: 0.4, down: 0.75 });
  });

  it('limits a stored share to the frame', () => {
    const storage = memoryStorage({ [FAVORITE_BAR_POSITION_KEY]: '{"across":2,"down":-1}' });
    expect(loadFavoriteBarPosition(storage)).toEqual({ anchor: 'dragged', across: 1, down: 0 });
  });

  it.each(unusableStored)('reads $label as the centred default', ({ stored }) => {
    const storage = memoryStorage(stored === null ? {} : { [FAVORITE_BAR_POSITION_KEY]: stored });
    expect(loadFavoriteBarPosition(storage)).toEqual({ anchor: 'topCentre' });
  });

  it('writes nothing for the centred default', () => {
    const storage = memoryStorage();
    saveFavoriteBarPosition({ anchor: 'topCentre' }, storage);
    expect(storage.values.size).toBe(0);
  });
});
