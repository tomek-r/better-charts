import type { ToggleCommandLabels } from '../../../shared/ui/button/ToggleCommandButton';

/**
 * The names of the drawing commands the floating toolbar and the object tree both offer. One name per
 * command, so both places read the same and their buttons still match after a rename. A toggle names
 * the state it leads to: `off` while the drawing is unlocked or shown, `on` once it is locked or hidden.
 */

export const DRAWING_SETTINGS_LABEL = 'Drawing settings';

export const DRAWING_LOCK_LABELS: ToggleCommandLabels = { off: 'Lock drawing', on: 'Unlock drawing' };

export const DRAWING_VISIBILITY_LABELS: ToggleCommandLabels = { off: 'Hide drawing', on: 'Show drawing' };

export const REMOVE_DRAWING_LABEL = 'Remove drawing';

/** The quick-style buttons a tool that declares them gets, between the grip and the settings button. */
export const LINE_COLOR_LABEL = 'Line color';
export const FILL_COLOR_LABEL = 'Fill color';
export const PROFIT_FILL_COLOR_LABEL = 'Profit background color';
export const STOP_FILL_COLOR_LABEL = 'Stop background color';
export const TEXT_COLOR_LABEL = 'Text color';
export const TEXT_SIZE_LABEL = 'Font size';
export const LINE_WIDTH_LABEL = 'Line width';
export const LINE_STYLE_LABEL = 'Line style';

/** The menu of the toolbar's last button: the paint order and the copy command. */
export const MORE_ACTIONS_LABEL = 'More actions';
export const BRING_TO_FRONT_LABEL = 'Bring to front';
export const BRING_FORWARD_LABEL = 'Bring forward';
export const SEND_BACKWARD_LABEL = 'Send backward';
export const SEND_TO_BACK_LABEL = 'Send to back';
export const CLONE_DRAWING_LABEL = 'Clone';
