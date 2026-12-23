import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { calloutHolds, calloutOutlineOf } from '../src/features/tools/notes/calloutOutline';
import type { CalloutOutlineStep } from '../src/features/tools/notes/calloutOutline';
import type { TextBlockBox } from '../src/features/tools/notes/textBlock';

/**
 * The outline of a callout, checked in plain Node without a canvas: the base of the wedge the outline
 * draws for a mark beside the box, above and below it, off each corner and inside it, the single spot
 * the outline starts and ends on, and the hit test over the box and the wedge.
 */

/** The box every case draws on, 90 by 60 in pane px, with room around it for the marks. */
const BOX: TextBlockBox = { x: 100, y: 100, width: 90, height: 60 };

/** The corner radius every case rounds the box with. */
const RADIUS = 8;

/** A spot inside the box, clear of every edge. */
const INNER_SPOT: PanePoint = { x: 145, y: 130 };

/** A mark outside the box and the two ends of the base its wedge takes, in the order the outline walks them. */
interface WedgeCase {
  readonly label: string;
  readonly mark: PanePoint;
  readonly base: readonly [PanePoint, PanePoint];
}

const WEDGE_CASES: readonly WedgeCase[] = [
  {
    label: 'left of the box',
    mark: { x: 40, y: 130 },
    base: [
      { x: 100, y: 140 },
      { x: 100, y: 120 },
    ],
  },
  {
    label: 'right of the box',
    mark: { x: 250, y: 130 },
    base: [
      { x: 190, y: 120 },
      { x: 190, y: 140 },
    ],
  },
  {
    label: 'above the box',
    mark: { x: 145, y: 40 },
    base: [
      { x: 130, y: 100 },
      { x: 160, y: 100 },
    ],
  },
  {
    label: 'below the box',
    mark: { x: 145, y: 220 },
    base: [
      { x: 160, y: 160 },
      { x: 130, y: 160 },
    ],
  },
  {
    label: 'off the top left',
    mark: { x: 40, y: 40 },
    base: [
      { x: 100, y: 108 },
      { x: 108, y: 100 },
    ],
  },
  {
    label: 'off the top right',
    mark: { x: 250, y: 40 },
    base: [
      { x: 182, y: 100 },
      { x: 190, y: 108 },
    ],
  },
  {
    label: 'off the bottom right',
    mark: { x: 250, y: 220 },
    base: [
      { x: 190, y: 152 },
      { x: 182, y: 160 },
    ],
  },
  {
    label: 'off the bottom left',
    mark: { x: 40, y: 220 },
    base: [
      { x: 108, y: 160 },
      { x: 100, y: 152 },
    ],
  },
];

/** A mark outside the box, one spot in its wedge and one spot beside that wedge. */
interface HitCase {
  readonly label: string;
  readonly mark: PanePoint;
  readonly inWedge: PanePoint;
  readonly besideWedge: PanePoint;
}

const HIT_CASES: readonly HitCase[] = [
  {
    label: 'beside the left side',
    mark: { x: 40, y: 130 },
    inWedge: { x: 80, y: 130 },
    besideWedge: { x: 80, y: 145 },
  },
  {
    label: 'off the top left corner',
    mark: { x: 40, y: 40 },
    inWedge: { x: 84, y: 84 },
    besideWedge: { x: 70, y: 90 },
  },
];

/** Whether two pane points name the same spot. */
function samePoint(first: PanePoint, second: PanePoint): boolean {
  return first.x === second.x && first.y === second.y;
}

/** The spots an outline's steps end at, in the order the outline walks them. */
function walkedPointsOf(steps: readonly CalloutOutlineStep[]): readonly PanePoint[] {
  return steps.map((step) => step.to);
}

/** The two ends of the wedge's base: the outline's spots just before and just after the mark. */
function baseOf(steps: readonly CalloutOutlineStep[], mark: PanePoint): readonly [PanePoint, PanePoint] | null {
  const reached = steps.findIndex((step) => samePoint(step.to, mark));
  if (reached <= 0) {
    return null;
  }
  const before = steps[reached - 1]?.to;
  const after = steps[reached + 1]?.to;
  if (before === undefined || after === undefined) {
    return null;
  }
  return [before, after];
}

WEDGE_CASES.forEach(({ label, mark, base }) => {
  test(`draws the wedge base for a mark ${label}, closing on the spot it started from`, () => {
    const steps = calloutOutlineOf(BOX, RADIUS, mark);
    assert.deepStrictEqual(baseOf(steps, mark), base);
    const walked = walkedPointsOf(steps);
    assert.deepStrictEqual(walked[0], walked[walked.length - 1]);
  });
});

test('draws the rounded box alone for a mark inside it', () => {
  const steps = calloutOutlineOf(BOX, RADIUS, INNER_SPOT);
  assert.equal(baseOf(steps, INNER_SPOT), null);
  assert.deepStrictEqual(walkedPointsOf(steps), [
    { x: 108, y: 100 },
    { x: 182, y: 100 },
    { x: 190, y: 108 },
    { x: 190, y: 152 },
    { x: 182, y: 160 },
    { x: 108, y: 160 },
    { x: 100, y: 152 },
    { x: 100, y: 108 },
    { x: 108, y: 100 },
  ]);
});

test('rounds the corners by at most half the shorter side of the box', () => {
  const steps = calloutOutlineOf(BOX, 100, INNER_SPOT);
  assert.deepStrictEqual(walkedPointsOf(steps)[0], { x: 130, y: 100 });
});

HIT_CASES.forEach(({ label, mark, inWedge, besideWedge }) => {
  test(`holds a spot in the wedge of a mark ${label}, and not a spot beside that wedge`, () => {
    assert.equal(calloutHolds(inWedge.x, inWedge.y, BOX, RADIUS, mark), true);
    assert.equal(calloutHolds(besideWedge.x, besideWedge.y, BOX, RADIUS, mark), false);
  });
});

test('holds a spot in the box itself, wherever the mark lies', () => {
  assert.equal(calloutHolds(INNER_SPOT.x, INNER_SPOT.y, BOX, RADIUS, { x: 40, y: 130 }), true);
  assert.equal(calloutHolds(INNER_SPOT.x, INNER_SPOT.y, BOX, RADIUS, INNER_SPOT), true);
});
