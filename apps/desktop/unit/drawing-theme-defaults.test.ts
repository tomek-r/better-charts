import { afterEach, describe, expect, it } from 'vitest';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { settingStyleKey } from '../src/features/chart/engine/settings/settingStyles';
import { readFixedRangeProfileSettings } from '../src/features/tools/fixedRangeProfile/fixedRangeProfileSettings';
import { TEXT_COLOR_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { notePlugin } from '../src/features/tools/notes/notePlugin';
import { pinPlugin } from '../src/features/tools/notes/pinPlugin';
import { signpostPlugin } from '../src/features/tools/notes/signpostPlugin';
import { tablePlugin } from '../src/features/tools/notes/tablePlugin';
import { TEXT_NOTE_BACKGROUND_STYLE_ID, TEXT_NOTE_BORDER_STYLE_ID } from '../src/features/tools/notes/textNoteSettings';
import { setActivePalette, themePalette, type ThemeMode, type ThemePalette } from '../src/shared/theme/palette';
import { createPreviewToolHost } from '../e2e/helpers/fakeToolHost';
import { clickPane, exportedRecordOf } from '../e2e/helpers/onePointTool';

const MODES: ThemeMode[] = ['dark', 'light'];
const BACKGROUND_KEY = settingStyleKey(TEXT_NOTE_BACKGROUND_STYLE_ID, 'color');
const BORDER_KEY = settingStyleKey(TEXT_NOTE_BORDER_STYLE_ID, 'color');
const NOTE_LINE_COLOR_KEY = 'line.color';
const PIN_POINT: [number, number] = [20, 100];

/** Makes the mode the active theme and answers its palette, which the expectations read. */
function activateTheme(mode: ThemeMode): ThemePalette {
  setActivePalette(mode);
  return themePalette(mode);
}

afterEach(() => {
  setActivePalette('dark');
});

describe('text drawing defaults follow the active theme', () => {
  it.each(MODES)('note, pin, signpost and table resolve their colours from the %s palette', (mode) => {
    const palette = activateTheme(mode);

    for (const plugin of [notePlugin, pinPlugin, signpostPlugin, tablePlugin]) {
      const settings = resolveSettingValues(plugin, undefined);

      expect(settings[TEXT_COLOR_INPUT_ID]).toBe(palette.text);
      expect(settings[BACKGROUND_KEY]).toBe(palette.raised);
      expect(settings[BORDER_KEY]).toBe(palette.borderStrong);
    }
  });

  it.each(MODES)('the note line colour is the %s text colour', (mode) => {
    const palette = activateTheme(mode);

    const settings = resolveSettingValues(notePlugin, undefined);

    expect(settings[NOTE_LINE_COLOR_KEY]).toBe(palette.text);
  });
});

describe('fixed range profile defaults follow the active theme', () => {
  it.each(MODES)('its appearance resolves its colours from the %s palette', (mode) => {
    const palette = activateTheme(mode);

    const { appearance } = readFixedRangeProfileSettings(undefined);

    expect(appearance.vah.color).toBe(palette.textBright);
    expect(appearance.val.color).toBe(palette.textBright);
    expect(appearance.valuesColor).toBe(palette.text);
    expect(appearance.upColor).toBe(palette.up);
    expect(appearance.downColor).toBe(palette.down);
    expect(appearance.poc.color).toBe(palette.profilePoc);
    expect(appearance.histogramBoxColor).toBe(`${palette.raised}00`);
    expect(appearance.valuesBackgroundColor).toBe(`${palette.raised}00`);
  });
});

describe('a pin tool places with the theme active when it places', () => {
  it('uses the light colours when the theme switched after the tool was built', () => {
    setActivePalette('dark');
    const tool = new pinPlugin.toolClass(createPreviewToolHost());

    setActivePalette('light');
    clickPane(tool, PIN_POINT);

    const light = themePalette('light');
    const { settings } = exportedRecordOf(tool);

    expect(settings[TEXT_COLOR_INPUT_ID]).toBe(light.text);
    expect(settings[BACKGROUND_KEY]).toBe(light.raised);
    expect(settings[BORDER_KEY]).toBe(light.borderStrong);
  });

  it('keeps the dark colours of a pin placed before the theme switched', () => {
    setActivePalette('dark');
    const tool = new pinPlugin.toolClass(createPreviewToolHost());
    clickPane(tool, PIN_POINT);

    setActivePalette('light');

    const { settings } = exportedRecordOf(tool);
    expect(settings[BACKGROUND_KEY]).toBe(themePalette('dark').raised);
  });
});
