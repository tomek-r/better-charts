/**
 * Where another chart's crosshair rests: the instrument it belongs to, the bar time in UTC seconds
 * and the price, or null while that chart's pointer names none.
 */
export interface ChartPointerPosition {
  readonly symbol: string;
  readonly timeSeconds: number;
  readonly price: number | null;
}
