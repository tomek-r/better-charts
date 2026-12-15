export const TRADING_CONTROLS_VISIBILITIES = ['always', 'hover'] as const;
export type TradingControlsVisibility = (typeof TRADING_CONTROLS_VISIBILITIES)[number];

export const PNL_DISPLAY_UNITS = ['money', 'points', 'percent'] as const;
export type PnlDisplayUnit = (typeof PNL_DISPLAY_UNITS)[number];

export const TRADING_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type TradingAlignment = (typeof TRADING_ALIGNMENTS)[number];

/** A P&L a checkbox shows and hides, drawn in the unit a drop-down names. */
export interface ToggledPnlDisplay {
  readonly visible: boolean;
  readonly unit: PnlDisplayUnit;
}

/** What the chart shows of the account's trading, which the Trading tab of the settings chooses. */
export interface TradingDisplayOptions {
  readonly reversePositionButton: boolean;
  readonly positionsAndOrders: boolean;
  readonly tradingControls: TradingControlsVisibility;
  readonly profitAndLossValue: boolean;
  readonly positionPnl: ToggledPnlDisplay;
  readonly bracketPnl: ToggledPnlDisplay;
  readonly extendedPriceLines: boolean;
  readonly alignment: TradingAlignment;
}

export const DEFAULT_TRADING_DISPLAY_OPTIONS: TradingDisplayOptions = {
  reversePositionButton: true,
  positionsAndOrders: true,
  tradingControls: 'always',
  profitAndLossValue: true,
  positionPnl: { visible: true, unit: 'money' },
  bracketPnl: { visible: true, unit: 'money' },
  extendedPriceLines: true,
  alignment: 'left',
};

function sameToggledPnlDisplay(a: ToggledPnlDisplay, b: ToggledPnlDisplay): boolean {
  return a.visible === b.visible && a.unit === b.unit;
}

/** Whether two displays draw the same thing, so a settings change that alters neither leaves the chart alone. */
export function sameTradingDisplayOptions(a: TradingDisplayOptions, b: TradingDisplayOptions): boolean {
  return a.reversePositionButton === b.reversePositionButton && sameTradingAppearance(a, b);
}

/** Compares every trading appearance field except the reverse-position toggle. */
function sameTradingAppearance(a: TradingDisplayOptions, b: TradingDisplayOptions): boolean {
  return (
    a.positionsAndOrders === b.positionsAndOrders &&
    a.tradingControls === b.tradingControls &&
    a.profitAndLossValue === b.profitAndLossValue &&
    sameToggledPnlDisplay(a.positionPnl, b.positionPnl) &&
    sameToggledPnlDisplay(a.bracketPnl, b.bracketPnl) &&
    a.extendedPriceLines === b.extendedPriceLines &&
    a.alignment === b.alignment
  );
}
