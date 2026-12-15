import {
  DEFAULT_TRADING_DISPLAY_OPTIONS,
  PNL_DISPLAY_UNITS,
  type PnlDisplayUnit,
} from '../engine/trading/tradingDisplayOptions';
import { settingField, type ChartSettingField, type SettingsSectionFields } from './settingFields';

const PNL_UNIT_LABELS: Record<PnlDisplayUnit, string> = {
  money: 'Money',
  points: 'Points',
  percent: 'Percent',
};

const PNL_UNIT_OPTIONS = PNL_DISPLAY_UNITS.map((value) => ({ value, label: PNL_UNIT_LABELS[value] }));

const TRADING_CONTROLS_OPTIONS = [
  { value: 'always', label: 'Always visible' },
  { value: 'hover', label: 'Visible on mouse over' },
];

const ALIGNMENT_OPTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

/** The controls are drawn only while the positions and orders they belong to are drawn. */
const TRADING_CONTROLS_VISIBILITY = { key: 'positionsAndOrders', values: [true] };

/** Both P&L rows are drawn only while the P&L value they label is shown. */
const PNL_VISIBILITY = { key: 'profitAndLossValue', values: [true] };

const POSITIONS_AND_ORDERS_FIELD = settingField(
  'checkbox',
  'positionsAndOrders',
  'Positions and orders',
  DEFAULT_TRADING_DISPLAY_OPTIONS.positionsAndOrders,
);

const REVERSE_POSITION_BUTTON_FIELD = settingField(
  'checkbox',
  'reversePositionButton',
  'Reverse position',
  DEFAULT_TRADING_DISPLAY_OPTIONS.reversePositionButton,
  { visibleWhen: TRADING_CONTROLS_VISIBILITY },
);
const TRADING_CONTROLS_FIELD = settingField(
  'choice',
  'tradingControls',
  'Trading controls',
  DEFAULT_TRADING_DISPLAY_OPTIONS.tradingControls,
  { options: TRADING_CONTROLS_OPTIONS, visibleWhen: TRADING_CONTROLS_VISIBILITY },
);

const PROFIT_AND_LOSS_VALUE_FIELD = settingField(
  'checkbox',
  'profitAndLossValue',
  'Profit and loss value',
  DEFAULT_TRADING_DISPLAY_OPTIONS.profitAndLossValue,
);

const POSITION_PNL_FIELD = settingField(
  'toggledChoice',
  'positionPnl',
  'Positions',
  {
    visible: DEFAULT_TRADING_DISPLAY_OPTIONS.positionPnl.visible,
    value: DEFAULT_TRADING_DISPLAY_OPTIONS.positionPnl.unit,
  },
  { options: PNL_UNIT_OPTIONS, visibleWhen: PNL_VISIBILITY },
);

const BRACKET_PNL_FIELD = settingField(
  'toggledChoice',
  'bracketPnl',
  'Brackets',
  {
    visible: DEFAULT_TRADING_DISPLAY_OPTIONS.bracketPnl.visible,
    value: DEFAULT_TRADING_DISPLAY_OPTIONS.bracketPnl.unit,
  },
  { options: PNL_UNIT_OPTIONS, visibleWhen: PNL_VISIBILITY },
);

const EXTENDED_PRICE_LINES_FIELD = settingField(
  'checkbox',
  'extendedPriceLines',
  'Extended price lines across the entire chart width',
  DEFAULT_TRADING_DISPLAY_OPTIONS.extendedPriceLines,
);

const ALIGNMENT_FIELD = settingField(
  'choice',
  'alignment',
  'Order and position alignment',
  DEFAULT_TRADING_DISPLAY_OPTIONS.alignment,
  { options: ALIGNMENT_OPTIONS },
);

const TRADING_APPEARANCE_FIELDS: readonly ChartSettingField[] = [
  POSITIONS_AND_ORDERS_FIELD,
  TRADING_CONTROLS_FIELD,
  REVERSE_POSITION_BUTTON_FIELD,
  PROFIT_AND_LOSS_VALUE_FIELD,
  POSITION_PNL_FIELD,
  BRACKET_PNL_FIELD,
  EXTENDED_PRICE_LINES_FIELD,
  ALIGNMENT_FIELD,
];

/** What the Trading tab draws: what the chart shows of the account's positions and orders, in the dialog's order. */
export const TRADING_SETTINGS: readonly SettingsSectionFields[] = [
  { title: 'Appearance', fields: TRADING_APPEARANCE_FIELDS },
];

/** Every trading field, the section boundaries dropped, in the order the dialog draws them. */
export function tradingFields(): readonly ChartSettingField[] {
  return TRADING_SETTINGS.flatMap((section) => section.fields);
}
