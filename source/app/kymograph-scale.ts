import { legendScales, passLook, resolve, type OutputAvailable } from '../looks';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import type { WorkspaceView } from '../model/field-workspace';
import { typeOf } from '../model/quantity';
import type { KymographColorScale } from './kymograph-view';

export function writeKymographAngleColor(
  angle: number,
  rgba: Uint8ClampedArray,
  destination: Uint8ClampedArray,
  offset: number,
): void {
  const turns = angle / (2 * Math.PI),
    wrapped = ((turns % 1) + 1) % 1,
    position = wrapped * 255,
    low = Math.floor(position),
    high = Math.min(low + 1, 255),
    fraction = position - low;
  for (let channel = 0; channel < 3; channel++) {
    destination[offset + channel] = Math.round(
      rgba[low * 4 + channel]! * (1 - fraction) + rgba[high * 4 + channel]! * fraction,
    );
  }
}

/** Match the probed reading's visible palette; when it has no colored layer, use the view's field palette. */
export function kymographColorScale(
  view: Pick<WorkspaceView, 'subject' | 'look'>,
  output: FieldRef,
  bounds: Readonly<{ min: number; max: number }>,
  fieldRange?: Readonly<{ min: number; max: number }>,
  available?: OutputAvailable,
): KymographColorScale | undefined {
  if (typeOf(output) === 'angle') {
    return { palette: 'twilight', angular: true };
  }
  const matching = legendScales(view.look, view.subject, available).find((entry) => {
    const resolved = resolve(view.subject, entry.quantity);
    return resolved && fieldRefKey(resolved.ref) === fieldRefKey(output);
  });
  const scale = matching?.scale ?? passLook(view.look, view.subject, available).look.fieldScale,
    range =
      scale.colorRange === 'fixed'
        ? scale.fixedBounds
        : scale.colorRange === 'field' && fieldRange && fieldRange.min < fieldRange.max
          ? fieldRange
          : bounds;
  return range && range.min < range.max
    ? ({ ...scale, min: range.min, max: range.max } satisfies KymographColorScale)
    : undefined;
}
