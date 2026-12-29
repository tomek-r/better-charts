import { adPlugin } from './ad/adPlugin';
import { adxPlugin } from './adx/adxPlugin';
import { aoPlugin } from './ao/aoPlugin';
import { atrPlugin } from './atr/atrPlugin';
import { bbpPlugin } from './bbp/bbpPlugin';
import { bbwPlugin } from './bbw/bbwPlugin';
import { bollingerPlugin } from './bollinger/bollingerPlugin';
import { withCalculation } from './calculation/withCalculation';
import { cciPlugin } from './cci/cciPlugin';
import type { ChartIndicatorPlugin } from './chartIndicatorPlugin';
import { cmfPlugin } from './cmf/cmfPlugin';
import { donchianPlugin } from './donchian/donchianPlugin';
import { emaPlugin } from './ema/emaPlugin';
import { hmaPlugin } from './hma/hmaPlugin';
import { ichimokuPlugin } from './ichimoku/ichimokuPlugin';
import { keltnerPlugin } from './keltner/keltnerPlugin';
import { macdPlugin } from './macd/macdPlugin';
import { mfiPlugin } from './mfi/mfiPlugin';
import { momPlugin } from './mom/momPlugin';
import { obvPlugin } from './obv/obvPlugin';
import { pdhlPlugin } from './pdhl/pdhlPlugin';
import { pivotsPlugin } from './pivots/pivotsPlugin';
import { psarPlugin } from './psar/psarPlugin';
import { rocPlugin } from './roc/rocPlugin';
import { rsiPlugin } from './rsi/rsiPlugin';
import { smaPlugin } from './sma/smaPlugin';
import { smmaPlugin } from './smma/smmaPlugin';
import { stddevPlugin } from './stddev/stddevPlugin';
import { stochPlugin } from './stoch/stochPlugin';
import { stochRsiPlugin } from './stochrsi/stochRsiPlugin';
import { supertrendPlugin } from './supertrend/supertrendPlugin';
import { volumePlugin } from './volume/volumePlugin';
import { vwapPlugin } from './vwap/vwapPlugin';
import { willrPlugin } from './willr/willrPlugin';
import { wmaPlugin } from './wma/wmaPlugin';

/**
 * Every chart indicator the app can add: each plugin with the Calculation section's timeframe and wait
 * switch, calculated through the one higher-timeframe wrapper. Adding an indicator is a folder under
 * `features/indicators/` and one entry here; the engine never imports this list. The list is kept
 * alphabetical by title, which is the order the dialog shows.
 */
export const CHART_INDICATOR_PLUGINS = [
  withCalculation(adPlugin),
  withCalculation(adxPlugin),
  withCalculation(atrPlugin),
  withCalculation(aoPlugin),
  withCalculation(bollingerPlugin),
  withCalculation(bbpPlugin),
  withCalculation(bbwPlugin),
  withCalculation(cmfPlugin),
  withCalculation(cciPlugin),
  withCalculation(donchianPlugin),
  withCalculation(hmaPlugin),
  withCalculation(ichimokuPlugin),
  withCalculation(keltnerPlugin),
  withCalculation(macdPlugin),
  withCalculation(momPlugin),
  withCalculation(mfiPlugin),
  withCalculation(emaPlugin),
  withCalculation(smaPlugin),
  withCalculation(wmaPlugin),
  withCalculation(obvPlugin),
  withCalculation(psarPlugin),
  withCalculation(pivotsPlugin),
  withCalculation(pdhlPlugin),
  withCalculation(rocPlugin),
  withCalculation(rsiPlugin),
  withCalculation(smmaPlugin),
  withCalculation(stddevPlugin),
  withCalculation(stochPlugin),
  withCalculation(stochRsiPlugin),
  withCalculation(supertrendPlugin),
  withCalculation(volumePlugin),
  withCalculation(vwapPlugin),
  withCalculation(willrPlugin),
] as const satisfies readonly ChartIndicatorPlugin[];

export type ChartIndicatorId = (typeof CHART_INDICATOR_PLUGINS)[number]['id'];

export type RegisteredChartIndicatorPlugin = ChartIndicatorPlugin<ChartIndicatorId>;

export function findChartIndicatorPlugin(id: string): RegisteredChartIndicatorPlugin | undefined {
  return CHART_INDICATOR_PLUGINS.find((plugin) => plugin.id === id);
}
