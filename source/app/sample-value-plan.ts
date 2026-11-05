import { compositionTransformPoint, inverseCompositionFrame, validateCompositionFrame } from '../composition';
import { fieldRefKey, validateFieldRef, type FieldOutputDescriptor } from '../model/field-output';
import { latticeUnitFrame } from '../model/lattice';
import { planScalarValuePoints, type ScalarValuePoint } from '../model/scalar-values';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { formatSampleValue, scalarValueIndices } from '../visuals';

export type SampleValuePlanRequest = Readonly<{
  descriptor: FieldOutputDescriptor;
  view: ViewTransform;
  numericBounds?: Readonly<{ min: number; max: number }>;
  /** CSS-pixel width measured with the overlay's 12px system-ui font. */
  measureText: (text: string) => number;
}>;
export type SampleValuePlan = Readonly<{
  geometryKey: string;
  /** Integer lattice addresses of the labelled nodes. */
  points: readonly ScalarValuePoint[];
  /** World positions of those nodes, which is where the labels read the field. */
  worldPoints: readonly ScalarValuePoint[];
  positions: readonly ViewPoint[];
}>;

/** Pure geometry only. The caller owns query batches, reply validity and observation publication. */
export function planSampleValues({
  descriptor,
  view,
  numericBounds,
  measureText,
}: SampleValuePlanRequest): SampleValuePlan | undefined {
  validateFieldRef(descriptor.ref);
  if (descriptor.ref.kind !== 'scalar') {
    return undefined;
  }
  const { id, nx: samples } = descriptor.lattice;
  const frame = latticeUnitFrame(descriptor.lattice);
  validateCompositionFrame(frame);
  if (!Number.isSafeInteger(id) || id < 0) {
    throw Error('Value labels require a valid lattice id');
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
    numericBounds ? formatSampleValue(numericBounds.min).length : 0,
    numericBounds ? formatSampleValue(numericBounds.max).length : 0,
  );
  const measuredWidth = measureText('8'.repeat(characters));
  if (!Number.isFinite(measuredWidth) || measuredWidth < 0) {
    throw Error('Value label measurement must be a finite nonnegative CSS width');
  }
  const spacing = Math.max(40, measuredWidth + 4);
  const { cssWidth, cssHeight } = view.raster;
  const step = (frame.size * view.pixelsPerWorld) / (samples - 1);
  const stride = Math.max(1, Math.ceil(spacing / step));
  const left = 0,
    right = cssWidth;
  const top = 0,
    bottom = cssHeight;
  const inverse = inverseCompositionFrame(frame);
  const corners = [
    { x: left, y: top },
    { x: right, y: top },
    { x: left, y: bottom },
    { x: right, y: bottom },
  ].map((css) => {
    const world = viewCssToWorld(view, css);
    return compositionTransformPoint(inverse, world.x, world.y);
  });
  const [columns, rows] = (['x', 'y'] as const).map((axis) =>
    scalarValueIndices(
      Math.max(0, Math.ceil(Math.min(...corners.map((point) => point[axis])) * (samples - 1))),
      Math.min(samples - 1, Math.floor(Math.max(...corners.map((point) => point[axis])) * (samples - 1))),
      stride,
    ),
  );
  const points: ScalarValuePoint[] = [],
    worldPoints: ScalarValuePoint[] = [],
    positions: ViewPoint[] = [];
  for (const point of planScalarValuePoints(samples, columns, rows)) {
    const world = compositionTransformPoint(frame, point[0] / (samples - 1), point[1] / (samples - 1));
    const css = viewWorldToCss(view, world);
    if (css.x < left || css.x > right || css.y < top || css.y > bottom) {
      continue;
    }
    points.push(point);
    worldPoints.push([world.x, world.y]);
    positions.push(css);
  }
  return {
    geometryKey: JSON.stringify([
      fieldRefKey(descriptor.ref),
      id,
      samples,
      frame.x,
      frame.y,
      frame.size,
      frame.rotation,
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
