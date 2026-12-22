import { palette } from '../../../shared/theme/palette';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import {
  heldInsidePane,
  insideLabelCard,
  labelCardRowHeight,
  measureLabelCard,
  measureLabelCardText,
  paintLabelCard,
  setLabelCardFont,
  type LabelCardBox,
  type LabelCardSize,
} from './labelCard';

/**
 * The card a drawing shows on the pane while it cannot draw itself, e.g. because the bars it reads are not
 * loaded: one line of text at the pane's left edge, vertically centred, in the panel's own colours. Anchored
 * VWAP and the bars pattern share it, so both cards paint and catch a press the same way.
 */

/** How tall the card's line is written, in pane CSS px. */
const CARD_FONT_SIZE = 12;

/** Paints a message as the pane's card. */
export function paintPaneMessageCard(target: ChartDrawingPaintTarget, host: ChartToolHost, message: string): void {
  setLabelCardFont(target.context, CARD_FONT_SIZE);
  const rowHeight = labelCardRowHeight(CARD_FONT_SIZE);
  const size = measureLabelCard(target.context, [message], rowHeight);
  paintLabelCard(target.context, messageCardBox(host, size), rowHeight, {
    rows: [message],
    color: palette.text,
    background: { visible: true, color: palette.panel },
  });
}

/** Whether a press at the pane point lies on that card. */
export function nearPaneMessageCard(host: ChartToolHost, message: string, x: number, y: number): boolean {
  return insideLabelCard(messageCardBox(host, measureLabelCardText([message], CARD_FONT_SIZE)), x, y);
}

/** The box a card of `size` covers: as wide as its writing, at the pane's left edge and centred down the pane. */
function messageCardBox(host: ChartToolHost, size: LabelCardSize): LabelCardBox {
  const rect = host.geometry.viewport().chartRect;
  return {
    left: 0,
    top: heldInsidePane((rect.height - size.height) / 2, size.height, rect.height),
    width: size.width,
    height: size.height,
  };
}
