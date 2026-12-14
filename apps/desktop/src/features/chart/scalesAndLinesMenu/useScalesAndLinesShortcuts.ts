import { useEffect } from 'react';
import { isAltOnly } from '../../../shared/ui/keyboard/shortcutKeys';
import { offersTextEditing } from '../../../shared/ui/textEditing/textEditingTarget';
import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import { withScalesValue } from '../chartSettings/chartSettings';
import { scalesAppearanceOf } from '../chartSettings/scalesAppearanceSetting';
import { drawsLogarithmicPrices, priceScaleModeOf } from '../engine/surface/chartScalesAppearance';

const INVERT_KEY_CODE = 'KeyI';
const LOGARITHMIC_KEY_CODE = 'KeyL';

/**
 * The price scale's two shortcuts, the ones the Scales and lines menu names: Option+I (Alt+I) flips the scale
 * over and Option+L (Alt+L) switches it between even and logarithmic spacing. Both are saved settings, so they
 * are kept the way the menu's rows keep them, and the chart draws them a render later.
 */
export function useScalesAndLinesShortcuts(): void {
  const { settings, keep } = useChartSettings();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (offersTextEditing(event.target)) {
        return;
      }
      const scales = scalesAppearanceOf(settings.scales);
      if (event.code === INVERT_KEY_CODE && isAltOnly(event)) {
        event.preventDefault();
        keep(withScalesValue(settings, 'invertScale', !scales.invertScale));
        return;
      }
      if (event.code === LOGARITHMIC_KEY_CODE && isAltOnly(event)) {
        event.preventDefault();
        const mode = priceScaleModeOf(!drawsLogarithmicPrices(scales.priceScaleMode));
        keep(withScalesValue(settings, 'priceScaleMode', mode));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keep, settings]);
}
