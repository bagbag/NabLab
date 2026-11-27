import type { FieldLensFocusObservation, FieldSubmittedView } from '../runtime/field-session';

export function acceptedLensFocus(
  submitted: FieldSubmittedView,
  time: number,
  reading: FieldLensFocusObservation | undefined,
  playing = false,
): FieldLensFocusObservation | undefined {
  const basis = submitted.lensFocus;
  if (
    !basis ||
    !reading ||
    reading.view !== submitted.surface ||
    reading.grid !== basis.grid ||
    reading.medium !== basis.medium ||
    reading.region !== basis.region
  ) {
    return undefined;
  }
  const { generation } = submitted;
  const age = time - reading.time;
  return reading.generation.session === generation.session &&
    reading.generation.document === generation.document &&
    reading.generation.update <= generation.update &&
    age >= 0 &&
    (playing ? age <= 0.25 : age === 0 && reading.generation.update === generation.update)
    ? reading
    : undefined;
}
