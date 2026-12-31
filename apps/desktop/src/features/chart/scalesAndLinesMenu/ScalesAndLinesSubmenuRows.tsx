import { useChartSettings } from '../chartSettings/ChartSettingsProvider';
import { withScalesValue } from '../chartSettings/chartSettings';
import { scalesAppearanceOf } from '../chartSettings/scalesAppearanceSetting';
import type { ChartSettingValue } from '../chartSettings/settingFields';
import { useCandlesFollowLast } from '../chartSettings/useCandlesFollowLast';
import { bidAskDrawingModeOf, bidAskDrawingsOf, type BidAskDrawings } from './bidAskDrawingMode';
import { lastPriceDrawingsOf, lastPriceModeOf } from './lastPriceDrawingMode';
import { ScalesAndLinesMenuRow } from './ScalesAndLinesMenuRow';
import type { SubmenuName } from './scalesAndLinesMenuRows';

interface ScalesAndLinesSubmenuRowsProps {
  readonly submenu: SubmenuName;
  /** Runs after one of the boxes is saved, so the menu closes behind it. */
  readonly onSaved: () => void;
}

/**
 * The boxes of one of the menu's submenus: what the price axis writes beside its prices, or what it draws
 * of the quote and of the last traded price. Each box is saved the way the dialog's rows save their fields.
 */
export function ScalesAndLinesSubmenuRows({ submenu, onSaved }: ScalesAndLinesSubmenuRowsProps) {
  const { settings, keep } = useChartSettings();
  const followsLast = useCandlesFollowLast();
  const scales = scalesAppearanceOf(settings.scales);
  const bidAsk = bidAskDrawingsOf(scales.bidAsk.mode);
  const lastPrice = lastPriceDrawingsOf(scales.lastPrice.mode, followsLast);
  const save = (key: string, value: ChartSettingValue) => {
    keep(withScalesValue(settings, key, value));
    onSaved();
  };
  /** The quote keeps its own colours and stores the one drawing the flipped box left it. */
  const saveDrawings = (drawings: BidAskDrawings) =>
    save('bidAsk', { ...scales.bidAsk, mode: bidAskDrawingModeOf(drawings) });
  /** The last price stores the one mode that draws what the flipped box left it. */
  const saveLastPriceDrawings = (drawings: BidAskDrawings) => save('lastPrice', lastPriceModeOf(drawings, followsLast));

  if (submenu === 'lines') {
    return (
      <>
        <ScalesAndLinesMenuRow
          kind="checkbox"
          checked={bidAsk.lines}
          label="Bid and ask lines"
          onActivate={() => saveDrawings({ ...bidAsk, lines: !bidAsk.lines })}
        />
        <ScalesAndLinesMenuRow
          kind="checkbox"
          checked={lastPrice.lines}
          label="Last price line"
          onActivate={() => saveLastPriceDrawings({ ...lastPrice, lines: !lastPrice.lines })}
        />
      </>
    );
  }
  return (
    <>
      <ScalesAndLinesMenuRow
        kind="checkbox"
        checked={scales.symbolNameLabel}
        label="Symbol name label"
        onActivate={() => save('symbolNameLabel', !scales.symbolNameLabel)}
      />
      <ScalesAndLinesMenuRow
        kind="checkbox"
        checked={bidAsk.labels}
        label="Bid and ask labels"
        onActivate={() => saveDrawings({ ...bidAsk, labels: !bidAsk.labels })}
      />
      <ScalesAndLinesMenuRow
        kind="checkbox"
        checked={lastPrice.labels}
        label="Last price label"
        onActivate={() => saveLastPriceDrawings({ ...lastPrice, labels: !lastPrice.labels })}
      />
      <ScalesAndLinesMenuRow
        kind="checkbox"
        checked={scales.countdown}
        label="Countdown to bar close"
        onActivate={() => save('countdown', !scales.countdown)}
      />
    </>
  );
}
