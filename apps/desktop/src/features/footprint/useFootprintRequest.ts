import { useState } from 'react';
import type { ChartFootprintRequest } from '../../shared/bridge/types';
import type { VolumeFootprintAppearance } from '../chart/engine/barStyle/barStyleAppearance';
import { chartFootprintRequest } from './chartFootprintRequest';

/** The rows a request asks the host for. */
type FootprintRowSize = ChartFootprintRequest['rowSize'];

/** Whether both row sizes ask for the same rows: the same kind, and the one number that kind reads. */
function sameRowSize(left: FootprintRowSize, right: FootprintRowSize): boolean {
  if (left.kind === 'auto' && right.kind === 'auto') {
    return left.atrLength === right.atrLength;
  }
  if (left.kind === 'manual' && right.kind === 'manual') {
    return left.ticksPerRow === right.ticksPerRow;
  }
  return false;
}

/** Whether both requests ask the host for the same footprints, reading explicitly the fields the host reads. */
function sameFootprintRequest(left: ChartFootprintRequest | null, right: ChartFootprintRequest | null): boolean {
  // One object is one request, taken as it stands rather than trusting it to carry every field the host reads.
  if (left === right) {
    return true;
  }
  if (left === null || right === null) {
    return false;
  }
  return (
    left.vaPercent === right.vaPercent &&
    left.imbalancePercent === right.imbalancePercent &&
    sameRowSize(left.rowSize, right.rowSize)
  );
}

/**
 * The request the chart footprint hands the host for `appearance`, and null while another style draws the bars. The
 * same object answers every render whose host-read fields are equal, so a recolour or a theme switch, which rebuilds
 * the whole appearance, leaves the footprint hook's dependencies untouched and the host publishes nothing again.
 */
export function useFootprintRequest(appearance: VolumeFootprintAppearance | null): ChartFootprintRequest | null {
  const request = appearance === null ? null : chartFootprintRequest(appearance);
  // A value kept from the previous render may be replaced during render while it differs; the request the host reads
  // stays the object the hook already handed out as long as every field of it is equal.
  const [kept, setKept] = useState(request);
  if (sameFootprintRequest(kept, request)) {
    return kept;
  }
  setKept(request);
  return request;
}
