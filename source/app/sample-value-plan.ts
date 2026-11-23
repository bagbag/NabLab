import { DEFAULT_ANALYSIS_CELL_BUDGET, analysisLattice } from '../model/analysis-lattice';
import { fieldRefKey, validateFieldRef, type FieldOutputDescriptor } from '../model/field-output';
import { kindOf } from '../model/quantity';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { formatSampleValue } from '../visuals';

export type SampleValuePlanRequest = Readonly<{
  descriptor: FieldOutputDescriptor;
  view: ViewTransform;
  /** The grid is the fixed rectangle, which ends the labels. */
  fixed: boolean;
  /** The analysis cell budget the session drew with; labels sit only on nodes that grid has. */
  cellBudget?: number;
  numericBounds?: Readonly<{ min: number; max: number }>;
  /** CSS-pixel width measured with the overlay's 12px system-ui font. */
  measureText: (text: string) => number;
}>;
export type ScalarValuePoint = readonly [number, number];
export type SampleValuePlan = Readonly<{
  geometryKey: string;
  /** Absolute node addresses of the labelled nodes, in the density's own step. */
  points: readonly ScalarValuePoint[];
  /** World positions of those nodes, which is where the labels read the field. */
  worldPoints: readonly ScalarValuePoint[];
  positions: readonly ViewPoint[];
}>;

/** Pure geometry only. The caller owns query batches, reply validity and observation publication. */
export function planSampleValues({
  descriptor,
  view,
  fixed,
  cellBudget = DEFAULT_ANALYSIS_CELL_BUDGET,
  numericBounds,
  measureText,
}: SampleValuePlanRequest): SampleValuePlan | undefined {
  validateFieldRef(descriptor.ref);
  if (kindOf(descriptor.ref) !== 'scalar') {
    return undefined;
  }
  const { id, h } = descriptor.lattice;
  if (!Number.isSafeInteger(id) || id < 0 || !(h > 0) || !Number.isFinite(h)) {
    throw Error('Value labels require a valid lattice id and step');
  }
  if (
    numericBounds &&
    (!Number.isFinite(numericBounds.min) ||
      !Number.isFinite(numericBounds.max) ||
      numericBounds.min > numericBounds.max)
  ) {
    throw Error('Value label bounds must be finite and ordered');
  }
  const characters = Math.max(
    5,
    numericBounds ? formatSampleValue(numericBounds.min, descriptor.units).length : 0,
    numericBounds ? formatSampleValue(numericBounds.max, descriptor.units).length : 0,
  );
  const measuredWidth = measureText('8'.repeat(characters));
  if (!Number.isFinite(measuredWidth) || measuredWidth < 0) {
    throw Error('Value label measurement must be a finite nonnegative CSS width');
  }
  const spacing = Math.max(40, measuredWidth + 4);
  const { cssWidth, cssHeight } = view.raster;
  // Labels sit on absolute multiples of the stride, so panning moves them and never reassigns them.
  const stride = Math.max(1, Math.ceil(spacing / (h * view.pixelsPerWorld)));
  // Only nodes the analysis grid has: it ends at the fixed rectangle and may have doubled its step.
  const range = analysisLattice(Math.round(1 / h), fixed, view.camera, [view.raster], cellBudget),
    k = Math.round(range.h / h);
  const corners = [viewCssToWorld(view, { x: 0, y: 0 }), viewCssToWorld(view, { x: cssWidth, y: cssHeight })];
  const [columns, rows] = (
    [
      ['x', range.i0, range.nx],
      ['y', range.j0, range.ny],
    ] as const
  ).map(([axis, origin, count]) => {
    const first = Math.max(origin * k, Math.ceil(Math.min(corners[0][axis], corners[1][axis]) / h)),
      last = Math.min((origin + count - 1) * k, Math.floor(Math.max(corners[0][axis], corners[1][axis]) / h));
    const indices: number[] = [];
    for (let i = Math.ceil(first / stride) * stride; i <= last; i += stride) {
      indices.push(i);
    }
    return indices;
  });
  const points: ScalarValuePoint[] = [],
    worldPoints: ScalarValuePoint[] = [],
    positions: ViewPoint[] = [];
  for (const y of rows) {
    for (const x of columns) {
      const world = { x: x * h, y: y * h };
      const css = viewWorldToCss(view, world);
      if (css.x < 0 || css.x > cssWidth || css.y < 0 || css.y > cssHeight) {
        continue;
      }
      points.push([x, y]);
      worldPoints.push([world.x, world.y]);
      positions.push(css);
    }
  }
  return {
    geometryKey: JSON.stringify([
      fieldRefKey(descriptor.ref),
      id,
      h,
      fixed,
      view.camera.x,
      view.camera.y,
      view.camera.zoom,
      cssWidth,
      cssHeight,
      spacing,
    ]),
    points,
    worldPoints,
    positions,
  };
}
