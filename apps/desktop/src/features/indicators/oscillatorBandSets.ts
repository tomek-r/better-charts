import type { OscillatorBands } from './oscillatorBands';

const BAND_COLOR = '#787B86';
const MIDDLE_BAND_COLOR = '#787B8680';
const BACKGROUND_COLOR = '#787B861A';

/** The three levels an oscillator measures its reading between, upper first, in the bands' shared colours. */
function bandsAt(upper: number, middle: number, lower: number): OscillatorBands {
  return {
    upper: { title: 'Upper Band', price: upper, color: BAND_COLOR },
    middle: { title: 'Middle Band', price: middle, color: MIDDLE_BAND_COLOR },
    lower: { title: 'Lower Band', price: lower, color: BAND_COLOR },
    background: BACKGROUND_COLOR,
  };
}

/** The bands of an oscillator bounded between 0 and 100: 80 above, 50 at its middle and 20 below. */
export const BOUNDED_BANDS: OscillatorBands = bandsAt(80, 50, 20);

/** The bands of the Commodity Channel Index: 100 either side of the zero line it measures around. */
export const CCI_BANDS: OscillatorBands = bandsAt(100, 0, -100);

/** The bands of Williams %R, whose scale reads 0 at the highest price and -100 at the lowest. */
export const WILLIAMS_BANDS: OscillatorBands = bandsAt(-20, -50, -80);
