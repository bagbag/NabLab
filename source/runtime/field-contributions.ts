import type { CombineMethod } from '../field';
import type { FieldGpuSample } from './field-gpu-layout';
import type { FieldDisplayContributions } from './field-wgsl';
import type { SpatialRuntimeState } from './spatial-state';

/** What each source adds to the field at one point (docs/architecture.md#contributions). */
export type FieldPointContributions = Readonly<{
  /** The root's value from the same dispatch as the terms; null where unavailable or without a split. */
  value: number | null;
  /** True: terms plus groupOffsets make the value. False: each source's own value, not shares. */
  additive: boolean;
  /** The root's method when it is a scalar group. */
  method: CombineMethod | null;
  /** In Sources order; empty when the root has no per-source split. */
  terms: readonly Readonly<{ object: string; value: number | null }>[];
  /** Additive only: what groups add as constants, `value - Σ terms`; null otherwise or when a part is unavailable. */
  groupOffsets: number | null;
  /** The largest term under a max or Union root, the smallest under min or Intersection, the largest magnitude under Strongest (first on ties); else null. */
  marked: string | null;
}>;

const scalar = (sample: FieldGpuSample | undefined) => (sample?.nativeValid ? sample.components[0] : null);

/** Maps a contributions read (root value, then one sample per object) to its rows. */
export function pointContributions(
  split: FieldDisplayContributions,
  samples: readonly FieldGpuSample[],
): FieldPointContributions {
  if (samples.length !== (split.objects.length ? split.objects.length + 1 : 0)) {
    throw Error('Contributions read does not match its split');
  }
  const value = scalar(samples[0]),
    terms = split.objects.map((object, i) => Object.freeze({ object, value: scalar(samples[i + 1]) }));
  const known = terms.filter((term): term is { object: string; value: number } => term.value !== null);
  const groupOffsets =
    split.additive && value !== null && known.length === terms.length && terms.length
      ? value - known.reduce((sum, term) => sum + term.value, 0)
      : null;
  let marked: string | null = null;
  const largest = split.method === 'max' || split.method === 'union',
    smallest = split.method === 'min' || split.method === 'intersection';
  const strongest = split.method === 'strongest';
  if (!split.additive && (largest || smallest || strongest) && known.length) {
    const better = strongest
      ? (a: number, b: number) => Math.abs(a) > Math.abs(b)
      : largest
        ? (a: number, b: number) => a > b
        : (a: number, b: number) => a < b;
    marked = known.reduce((best, term) => (better(term.value, best.value) ? term : best)).object;
  }
  return Object.freeze({
    value,
    additive: split.additive,
    method: split.method,
    terms: Object.freeze(terms),
    groupOffsets,
    marked,
  });
}

/**
 * The rows to show: a source a merge removed keeps its term (a zero the program still carries) but has no row,
 * like a disabled one. Value, Total and Group offsets stay as read, since the dropped term is zero.
 */
export function contributionRows(
  terms: FieldPointContributions['terms'],
  poses: SpatialRuntimeState['poses'] | undefined,
): FieldPointContributions['terms'] {
  return terms.filter((term) => !poses?.[term.object]?.removed);
}
