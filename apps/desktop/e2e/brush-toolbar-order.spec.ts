import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { BRUSH_BACKGROUND_STYLE_ID, brushPlugin } from '../src/features/tools/brushes/brushPlugin';
import { highlighterPlugin } from '../src/features/tools/brushes/highlighterPlugin';
import { drawingToolbarButtonOrder } from '../src/features/tools/drawingToolbar/drawingToolbarButtons';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';

/**
 * The buttons of a brush's floating toolbar, in the order the arrow keys walk them and the one tab stop hands
 * them out: the Brush's line, its width and its background while that is on, the Highlighter's line and width
 * alone, and the toolbar a line tool has always had. Pure Node, no browser: the order is read straight off the
 * button-order function the toolbar lays its buttons out with.
 */

/** The commands every toolbar with quick styles ends with, after the tool's own quick-style buttons. */
const TOOLBAR_COMMANDS = ['settings', 'lock', 'visibility', 'remove', 'more'];

/** A Brush's settings with its background off, which is where its record starts. */
const BACKGROUND_OFF: SettingValues = { [settingStyleKey(BRUSH_BACKGROUND_STYLE_ID, 'visible')]: false };

/** A Brush's settings with its background on, which is what its Style tab's checkbox turns on. */
const BACKGROUND_ON: SettingValues = { [settingStyleKey(BRUSH_BACKGROUND_STYLE_ID, 'visible')]: true };

test('the Brush toolbar walks its line colour and width, and its fill only while the background is on', () => {
  expect(drawingToolbarButtonOrder(brushPlugin.toolbarStyle, BACKGROUND_OFF)).toEqual([
    'grip',
    'lineColor',
    'lineWidth',
    ...TOOLBAR_COMMANDS,
  ]);
  expect(drawingToolbarButtonOrder(brushPlugin.toolbarStyle, BACKGROUND_ON)).toEqual([
    'grip',
    'lineColor',
    'fillColor',
    'lineWidth',
    ...TOOLBAR_COMMANDS,
  ]);
  // A pen's line is always solid, so neither toolbar offers the dash pattern the line tools do.
  expect(drawingToolbarButtonOrder(brushPlugin.toolbarStyle, BACKGROUND_ON)).not.toContain('lineStyle');
});

test('the Highlighter toolbar walks its line colour and width alone, with no fill and no line style', () => {
  expect(drawingToolbarButtonOrder(highlighterPlugin.toolbarStyle, {})).toEqual([
    'grip',
    'lineColor',
    'lineWidth',
    ...TOOLBAR_COMMANDS,
  ]);
});

test('a trendline keeps the toolbar buttons it has always had', () => {
  expect(drawingToolbarButtonOrder(trendlinePlugin.toolbarStyle, {})).toEqual([
    'grip',
    'lineColor',
    'textColor',
    'textSize',
    'lineWidth',
    'lineStyle',
    ...TOOLBAR_COMMANDS,
  ]);
});
