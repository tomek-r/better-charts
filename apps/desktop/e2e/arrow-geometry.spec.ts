import { expect, test } from '@playwright/test';
import {
  markBodyOutline,
  markHitBox,
  markHits,
  markTextAt,
  markerHeadLengthOf,
  markerHits,
  markerShapeOf,
  markerStrokeWidthOf,
  markerTextAt,
  markerTextSideOf,
  type ArrowMarkerShape,
} from '../src/features/tools/arrows/arrowGeometry';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';

/**
 * The geometry the arrow drawings are built on, worked out by hand: the head, the stroke and the outline of an
 * arrow marker at four lengths, the side its text takes at both borders of its angle, and the body, the box and
 * the text of the two arrow marks. Pure Node, no browser.
 */

/** A marker's anchors `length` px apart, on the horizontal, so its axis runs left to right. */
const HORIZONTAL_TAIL: PanePoint = { x: 0, y: 0 };

/** The mark and the text placement both read from: one tip in the middle of the pane. */
const MIDDLE_TIP: PanePoint = { x: 100, y: 100 };

/** The marker an outline is read from, which a marker with a direction always is. */
function outlineShapeOf(length: number): Extract<ArrowMarkerShape, { readonly kind: 'outline' }> {
  const shape = markerShapeOf(HORIZONTAL_TAIL, { x: length, y: 0 });
  if (shape.kind !== 'outline') {
    throw new Error('a marker whose anchors name a direction is drawn as an outline');
  }
  return shape;
}

/** A rounding of a number to a fixed set of decimals, so a fraction the drawing computes reads as its value. */
function rounded(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

/** A marker's outline at ten decimals, in the order its vertices are painted. */
function roundedOutlineOf(length: number): readonly PanePoint[] {
  return outlineShapeOf(length).vertices.map(({ x, y }) => ({ x: rounded(x, 10), y: rounded(y, 10) }));
}

test.describe('markerHeadLengthOf', () => {
  test('a marker shorter than 92 px carries an 18 px head whatever its length', () => {
    expect(markerHeadLengthOf(10)).toBe(18);
    expect(markerHeadLengthOf(50)).toBe(18);
    expect(markerHeadLengthOf(91)).toBe(18);
  });

  test('a longer marker carries a quarter of its length, held between 18 and 106 px', () => {
    expect(markerHeadLengthOf(92)).toBe(23);
    expect(markerHeadLengthOf(200)).toBe(50);
    expect(markerHeadLengthOf(600)).toBe(106);
  });
});

test.describe('markerStrokeWidthOf', () => {
  test('the outline is stroked at two percent of the length, held between 2 and 5 px', () => {
    expect(markerStrokeWidthOf(10)).toBe(2);
    expect(markerStrokeWidthOf(50)).toBe(2);
    expect(markerStrokeWidthOf(200)).toBe(4);
    expect(markerStrokeWidthOf(600)).toBe(5);
  });
});

test.describe('markerShapeOf', () => {
  test('a marker ten pixels long is drawn twenty-two long, ending at its tip, with no barbs', () => {
    // The tip stays at x = 10, so the drawn tail sits twelve pixels behind it. The 18 px head's corners
    // stand 1.22 * 18 / 2 = 10.98 px off the axis and its notch 5.49 px off it, four pixels past the tail.
    expect(roundedOutlineOf(10)).toEqual([
      { x: -12, y: 0 },
      { x: -8, y: 5.49 },
      { x: -8, y: 10.98 },
      { x: 10, y: 0 },
      { x: -8, y: -10.98 },
      { x: -8, y: -5.49 },
    ]);
  });

  test('a marker fifty pixels long keeps its length and notches its barbs a tenth of the head in', () => {
    // 50 - 18 = 32 px of body, and 0.1 * 18 = 1.8 px of notch standing nearest the tip at 33.8 px.
    expect(roundedOutlineOf(50)).toEqual([
      { x: 0, y: 0 },
      { x: 33.8, y: 5.49 },
      { x: 32, y: 10.98 },
      { x: 50, y: 0 },
      { x: 32, y: -10.98 },
      { x: 33.8, y: -5.49 },
    ]);
  });

  test('a marker two hundred pixels long takes a 50 px head and spreads its corners 30.5 px', () => {
    // 200 - 50 = 150 px of body, the notch standing 0.1 * 50 = 5 px further on; 1.22 * 50 / 2 = 30.5 px off
    // the axis at the corners and half that, 15.25 px, at the notch.
    expect(roundedOutlineOf(200)).toEqual([
      { x: 0, y: 0 },
      { x: 155, y: 15.25 },
      { x: 150, y: 30.5 },
      { x: 200, y: 0 },
      { x: 150, y: -30.5 },
      { x: 155, y: -15.25 },
    ]);
  });

  test('a marker six hundred pixels long holds its head at 106 px, the longest it takes', () => {
    // 600 - 106 = 494 px of body, the notch standing 0.1 * 106 = 10.6 px further on; 1.22 * 106 / 2 = 64.66
    // px off the axis at the corners and half that, 32.33 px, at the notch.
    expect(roundedOutlineOf(600)).toEqual([
      { x: 0, y: 0 },
      { x: 504.6, y: 32.33 },
      { x: 494, y: 64.66 },
      { x: 600, y: 0 },
      { x: 494, y: -64.66 },
      { x: 504.6, y: -32.33 },
    ]);
  });

  test('the outline is stroked at the width the distance its anchors are apart gives it', () => {
    expect(outlineShapeOf(200).lineWidth).toBe(4);
  });

  test('both anchors on one point name a disc of radius 9 instead of an outline', () => {
    expect(markerShapeOf({ x: 40, y: 60 }, { x: 40, y: 60 })).toEqual({
      kind: 'disc',
      centre: { x: 40, y: 60 },
      radius: 9,
    });
  });
});

test.describe('markerHits', () => {
  test('a press selects a marker inside its body and misses it beside it', () => {
    const shape = markerShapeOf(HORIZONTAL_TAIL, { x: 100, y: 0 });
    // Halfway along its axis the 100 px marker's body stands 50 * 7.625 / 77.5 = 4.92 px off that axis.
    expect(markerHits(50, 1, shape)).toBe(true);
    expect(markerHits(50, 10, shape)).toBe(false);
  });

  test('a press selects the disc of a marker whose anchors name one point out to its radius', () => {
    const shape = markerShapeOf({ x: 40, y: 60 }, { x: 40, y: 60 });
    expect(markerHits(49, 60, shape)).toBe(true);
    expect(markerHits(50, 60, shape)).toBe(false);
  });
});

test.describe('markerTextSideOf', () => {
  test('the text stands above a tail whose tip is below it and less than 45 degrees off straight down', () => {
    expect(markerTextSideOf(MIDDLE_TIP, { x: 100, y: 180 })).toBe('above');
    expect(markerTextSideOf(MIDDLE_TIP, { x: 109, y: 110 })).toBe('above');
  });

  test('a tip exactly 45 degrees off straight down stands the text beside the tail', () => {
    expect(markerTextSideOf(MIDDLE_TIP, { x: 110, y: 110 })).toBe('left');
    expect(markerTextSideOf(MIDDLE_TIP, { x: 90, y: 110 })).toBe('right');
  });

  test('the text stands below a tail whose tip is above it more than 135 degrees off straight down', () => {
    expect(markerTextSideOf(MIDDLE_TIP, { x: 100, y: 20 })).toBe('below');
    expect(markerTextSideOf(MIDDLE_TIP, { x: 109, y: 90 })).toBe('below');
  });

  test('a tip exactly 135 degrees off straight down stands the text beside the tail', () => {
    expect(markerTextSideOf(MIDDLE_TIP, { x: 110, y: 90 })).toBe('left');
    expect(markerTextSideOf(MIDDLE_TIP, { x: 90, y: 90 })).toBe('right');
  });

  test('a tip level with the tail stands the text beside it, on the side the tip is not', () => {
    expect(markerTextSideOf(MIDDLE_TIP, { x: 180, y: 100 })).toBe('left');
    expect(markerTextSideOf(MIDDLE_TIP, { x: 20, y: 100 })).toBe('right');
  });

  test('both anchors on one point stand the text above it', () => {
    expect(markerTextSideOf(MIDDLE_TIP, MIDDLE_TIP)).toBe('above');
  });
});

test.describe('markerTextAt', () => {
  test('the text stands ten pixels clear of the tail, above it, below it or beside it', () => {
    // Above and below, the shared painter stands the block its own 6 px clearance further off the point it is
    // handed, so the point handed over sits 6 px nearer the tail: 100 - 10 + 6 above, 100 + 10 - 6 below.
    expect(markerTextAt(MIDDLE_TIP, { x: 100, y: 180 })).toEqual({
      x: 100,
      y: 96,
      vAlign: 'top',
      hAlign: 'center',
    });
    expect(markerTextAt(MIDDLE_TIP, { x: 100, y: 20 })).toEqual({
      x: 100,
      y: 104,
      vAlign: 'bottom',
      hAlign: 'center',
    });
    expect(markerTextAt(MIDDLE_TIP, { x: 180, y: 100 })).toEqual({
      x: 90,
      y: 100,
      vAlign: 'middle',
      hAlign: 'right',
    });
    expect(markerTextAt(MIDDLE_TIP, { x: 20, y: 100 })).toEqual({
      x: 110,
      y: 100,
      vAlign: 'middle',
      hAlign: 'left',
    });
  });
});

test.describe('markBodyOutline', () => {
  test('an up mark hangs its head and its stem below the tip it is placed by', () => {
    // The head reaches 12 px from the tip at a half width of 9.75, and the stem runs on to 22 px at 5.
    expect(markBodyOutline(MIDDLE_TIP, 'up')).toEqual([
      { x: 100, y: 100 },
      { x: 109.75, y: 112 },
      { x: 105, y: 122 },
      { x: 95, y: 122 },
      { x: 90.25, y: 112 },
    ]);
  });

  test('a down mark mirrors the up mark, its body above the tip', () => {
    expect(markBodyOutline(MIDDLE_TIP, 'down')).toEqual([
      { x: 100, y: 100 },
      { x: 109.75, y: 88 },
      { x: 105, y: 78 },
      { x: 95, y: 78 },
      { x: 90.25, y: 88 },
    ]);
  });
});

test.describe('markHitBox', () => {
  test('a mark is selected by a 19.5 by 22 px box standing off its tip on the body side', () => {
    expect(markHitBox(MIDDLE_TIP, 'up')).toEqual({ left: 90.25, top: 100, right: 109.75, bottom: 122 });
    expect(markHitBox(MIDDLE_TIP, 'down')).toEqual({ left: 90.25, top: 78, right: 109.75, bottom: 100 });
  });
});

test.describe('markHits', () => {
  test('a press selects an up mark inside its box and misses it past the stem or beside it', () => {
    expect(markHits(100, 110, MIDDLE_TIP, 'up')).toBe(true);
    expect(markHits(100, 130, MIDDLE_TIP, 'up')).toBe(false);
    expect(markHits(85, 110, MIDDLE_TIP, 'up')).toBe(false);
  });

  test('a press selects a down mark above its tip and misses it below', () => {
    expect(markHits(100, 80, MIDDLE_TIP, 'down')).toBe(true);
    expect(markHits(100, 110, MIDDLE_TIP, 'down')).toBe(false);
  });
});

test.describe('markTextAt', () => {
  test('a mark writes its text centred twenty pixels from the tip on its body side', () => {
    // The block's near edge stands the painter's 6 px clearance off the point it is handed, so the point is
    // 100 + 20 - 6 below the tip of an up mark and 100 - 20 + 6 above the tip of a down one.
    expect(markTextAt(MIDDLE_TIP, 'up')).toEqual({ x: 100, y: 114, vAlign: 'bottom', hAlign: 'center' });
    expect(markTextAt(MIDDLE_TIP, 'down')).toEqual({ x: 100, y: 86, vAlign: 'top', hAlign: 'center' });
  });
});
