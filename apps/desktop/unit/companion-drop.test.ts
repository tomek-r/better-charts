// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { CompanionDock } from '../src/features/side-drawers/companionDock';
import { companionDropAt } from '../src/features/side-drawers/companionDrop';

type DropRow = readonly [
  pointerX: number,
  windowWidth: number,
  tradeWidth: number | null,
  companionWidth: number,
  dock: CompanionDock,
  expectedDock: CompanionDock,
  expectedLineX: number,
];

// pointerX, windowWidth, tradeWidth, companionWidth, current dock, expected dock, expected lineX
const DROP_TABLE: readonly DropRow[] = [
  [256, 1024, null, 340, 'chartLeft', 'chartLeft', 56],
  [768, 1024, null, 340, 'chartLeft', 'tradeLeft', 964],
  [256, 1024, null, 340, 'tradeLeft', 'chartLeft', 56],
  [768, 1024, null, 340, 'tradeLeft', 'tradeLeft', 964],
  [256, 1024, null, 340, 'tradeRight', 'chartLeft', 56],
  [768, 1024, null, 340, 'tradeRight', 'tradeRight', 964],
  [256, 1024, 340, 340, 'chartLeft', 'chartLeft', 56],
  [768, 1024, 340, 340, 'chartLeft', 'tradeLeft', 964],
  [256, 1024, 340, 340, 'tradeLeft', 'chartLeft', 56],
  [768, 1024, 340, 340, 'tradeLeft', 'tradeLeft', 964],
  [256, 1024, 340, 340, 'tradeRight', 'chartLeft', 56],
  [768, 1024, 340, 340, 'tradeRight', 'tradeRight', 964],
  [360, 1440, null, 340, 'chartLeft', 'chartLeft', 56],
  [1080, 1440, null, 340, 'chartLeft', 'tradeLeft', 1380],
  [360, 1440, null, 340, 'tradeLeft', 'chartLeft', 56],
  [1080, 1440, null, 340, 'tradeLeft', 'tradeLeft', 1380],
  [360, 1440, null, 340, 'tradeRight', 'chartLeft', 56],
  [1080, 1440, null, 340, 'tradeRight', 'tradeRight', 1380],
  [360, 1440, 340, 340, 'chartLeft', 'chartLeft', 56],
  [1080, 1440, 340, 340, 'chartLeft', 'tradeLeft', 1036],
  [360, 1440, 340, 340, 'tradeLeft', 'chartLeft', 56],
  [1080, 1440, 340, 340, 'tradeLeft', 'tradeLeft', 1036],
  [360, 1440, 340, 340, 'tradeRight', 'chartLeft', 56],
  [800, 1440, 340, 340, 'tradeRight', 'tradeLeft', 688],
  [1080, 1440, 340, 340, 'tradeRight', 'tradeRight', 1036],
  [800, 1440, 340, 460, 'tradeRight', 'tradeRight', 916],
  [1300, 1440, 340, 340, 'chartLeft', 'tradeRight', 1384],
  [1300, 1440, 340, 340, 'tradeLeft', 'tradeRight', 1384],
  [1300, 1440, 340, 340, 'tradeRight', 'tradeRight', 1036],
  [620, 1216, 340, 340, 'tradeRight', 'tradeLeft', 464],
  [1000, 1216, 340, 340, 'tradeRight', 'tradeRight', 812],
  [1000, 1216, 340, 340, 'tradeLeft', 'tradeRight', 1160],
  [1000, 1215, 340, 340, 'tradeRight', 'tradeRight', 1155],
];

test.each(DROP_TABLE)(
  'pointer at %dpx in a %dpx window with trade %s, companion %d and dock %s drops %s, line at %dpx',
  (pointerX, windowWidth, tradeWidth, companionWidth, dock, expectedDock, expectedLineX) => {
    expect(companionDropAt(pointerX, { windowWidth, tradeWidth, companionWidth, dock })).toStrictEqual({
      dock: expectedDock,
      lineX: expectedLineX,
    });
  },
);
