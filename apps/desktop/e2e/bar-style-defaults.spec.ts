import { expect, test } from '@playwright/test';
import { barStyleAppearanceOf } from '../src/features/chart/chartSettings/barStyleAppearanceSetting';
import { BAR_STYLES } from '../src/features/chart/engine/barStyle/barStyles';

/**
 * Every style's fields declare a readable default, so a chart with nothing saved reads a complete appearance
 * and the read of a field never throws.
 */
test('every bar style reads a complete appearance from its own defaults', () => {
  for (const style of BAR_STYLES) {
    const appearance = barStyleAppearanceOf(style, {});
    expect(appearance.style).toBe(style);
    expect(Object.values(appearance)).not.toContain(undefined);
  }
});
