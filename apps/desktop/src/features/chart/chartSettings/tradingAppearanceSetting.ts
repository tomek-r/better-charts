import {
  DEFAULT_TRADING_DISPLAY_OPTIONS,
  PNL_DISPLAY_UNITS,
  TRADING_ALIGNMENTS,
  TRADING_CONTROLS_VISIBILITIES,
  type ToggledPnlDisplay,
  type TradingDisplayOptions,
} from '../engine/trading/tradingDisplayOptions';
import type { TradingSettingValues } from './chartSettings';
import { isSettingRecord, readBoolean, readOption } from './settingValueReaders';

/** The P&L a toggled-choice field holds, each part that does not read falling back to its default one. */
function toggledPnlOf(raw: unknown, fallback: ToggledPnlDisplay): ToggledPnlDisplay {
  if (!isSettingRecord(raw)) {
    return fallback;
  }
  return {
    visible: readBoolean(raw.visible, fallback.visible),
    unit: readOption(raw.value, PNL_DISPLAY_UNITS, fallback.unit),
  };
}

/** What the chart draws of the account's trading, each field that does not read falling back to its default one. */
export function tradingDisplayOptionsOf(values: TradingSettingValues): TradingDisplayOptions {
  const defaults = DEFAULT_TRADING_DISPLAY_OPTIONS;
  return {
    positionsAndOrders: readBoolean(values.positionsAndOrders, defaults.positionsAndOrders),
    reversePositionButton: readBoolean(values.reversePositionButton, defaults.reversePositionButton),
    tradingControls: readOption(values.tradingControls, TRADING_CONTROLS_VISIBILITIES, defaults.tradingControls),
    profitAndLossValue: readBoolean(values.profitAndLossValue, defaults.profitAndLossValue),
    positionPnl: toggledPnlOf(values.positionPnl, defaults.positionPnl),
    bracketPnl: toggledPnlOf(values.bracketPnl, defaults.bracketPnl),
    extendedPriceLines: readBoolean(values.extendedPriceLines, defaults.extendedPriceLines),
    alignment: readOption(values.alignment, TRADING_ALIGNMENTS, defaults.alignment),
  };
}
