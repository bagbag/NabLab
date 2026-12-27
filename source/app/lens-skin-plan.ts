import { compositionTransformPoint, inverseCompositionFrame, type CompositionFrame } from '../composition';
import { shapeDistance, smoothMin } from '../fields/shape-field';
import type { FieldGroupDefinition, FieldObjectDefinition, ScalarFieldObject } from '../model/field-document';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { glassAppearance, glassIndexIncrement } from '../model/wave-glass';
import { spatialStrength, type SpatialRuntimeState } from '../runtime/spatial-state';
import { planGlassBody, type GlassBody } from './glass-body';
import type { SourceMarker } from './scene-presentation-overlay';

export const emitterBarWidth = 10;

type WaveSkin = Pick<SourceMarker, 'x' | 'y' | 'glassLens' | 'emitterBar'>;
type WaveSkins = Readonly<{
  /** Skins that stand for their whole object, by its id. */
  objects: ReadonlyMap<string, WaveSkin>;
  /** Glass that is seen but not taken hold of, by the id of its index object. */
  bodies: ReadonlyMap<string, GlassBody>;
}>;

function glassLens(
  object: FieldGroupDefinition,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
  state: SpatialRuntimeState,
): WaveSkin | undefined {
  const group = object.aggregate;
  if (
    group?.kind !== 'scalar' ||
    group.method !== 'intersection' ||
    group.gain <= 0 ||
    object.children.length !== 2
  ) {
    return undefined;
  }
  const circles = object.children.flatMap((face) => {
    const frame = frames.get(face.id);
    if (
      !frame ||
      !enabled.has(face.id) ||
      face.kind !== 'field' ||
      face.producer.kind !== 'shape' ||
      face.producer.shape !== 'circle'
    ) {
      return [];
    }
    const gain = spatialStrength(state, face.id, face.gain);
    // Shifting each operand equally commutes with smoothMin and keeps the positive Index footprint.
    return gain > 0 ? [{ ...frame, radius: frame.size + face.offset + group.offset / gain, gain }] : [];
  });
  if (circles.length !== 2 || circles.some(({ radius, gain }) => radius <= 0 || gain <= 0)) {
    return undefined;
  }

  const [a, b] = circles;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  const start = Math.max(-a.radius, distance - b.radius);
  const end = Math.min(a.radius, distance + b.radius);
  if (start >= end) {
    return undefined;
  }
  const fraction = distance ? (start + end) / (2 * distance) : 0;
  const center = { x: a.x + dx * fraction, y: a.y + dy * fraction };
  const blend = group.blend ?? { width: 0, profile: 'circular' };
  const depth = ({ x, y }: ViewPoint) =>
    group.gain *
    smoothMin(
      a.gain * (a.radius - Math.hypot(x - a.x, y - a.y)),
      b.gain * (b.radius - Math.hypot(x - b.x, y - b.y)),
      blend,
    );
  return glassOutline(object, center, 2 * Math.min(a.radius, b.radius), depth, view);
}

function glassShape(
  object: ScalarFieldObject,
  frame: CompositionFrame,
  view: ViewTransform,
  state: SpatialRuntimeState,
): WaveSkin | undefined {
  const { producer, offset } = object;
  if (producer.kind !== 'shape') {
    return;
  }
  const gain = spatialStrength(state, object.id, object.gain);
  if (gain <= 0) {
    return;
  }
  const aspect = producer.shape === 'circle' ? 1 : producer.aspect;
  const inverse = inverseCompositionFrame(frame);
  const depth = ({ x, y }: ViewPoint) => {
    const local = compositionTransformPoint(inverse, x, y);
    return gain * (frame.size * shapeDistance(producer.shape, aspect, local.x - 0.5, local.y - 0.5) + offset);
  };
  return glassOutline(object, frame, Math.hypot(aspect, 1) * frame.size + Math.max(0, offset), depth, view);
}

function glassOutline(
  object: FieldObjectDefinition,
  center: ViewPoint,
  reach: number,
  depth: (point: ViewPoint) => number,
  view: ViewTransform,
): WaveSkin | undefined {
  const inside = depth(center);
  if (!Number.isFinite(inside) || inside <= 0) {
    return undefined;
  }
  // Trace the positive Index footprint from an interior point.
  const outline = Array.from({ length: 80 }, (_, sample) => {
    const angle = (sample / 80) * 2 * Math.PI;
    const x = Math.cos(angle),
      y = Math.sin(angle);
    const at = (radius: number) => ({ x: center.x + radius * x, y: center.y + radius * y });
    let low = 0,
      high = reach;
    for (let step = 0; step < 16; step++) {
      const mid = (low + high) / 2;
      if (depth(at(mid)) > 0) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return viewWorldToCss(view, at((low + high) / 2));
  });
  const increment = object.waveMaterial === 'glass' ? glassIndexIncrement : inside;
  return { ...viewWorldToCss(view, center), glassLens: { outline, index: 1 + increment } };
}

function emitterBar(
  object: FieldGroupDefinition,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
  label?: string,
): WaveSkin | undefined {
  const points: ViewPoint[] = [];
  for (const node of object.children) {
    if (!enabled.has(node.id)) {
      continue;
    }
    if (node.kind !== 'complex-field' || node.producer.kind !== 'emitter') {
      return undefined;
    }
    if (node.producer.amplitude.some((component) => component !== 0)) {
      points.push(viewWorldToCss(view, frames.get(node.id)!));
    }
  }
  const first = points[0];
  if (points.length < 2) {
    return undefined;
  }
  const gap = (a: ViewPoint, b: ViewPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  const tip = points.reduce((far, point) => (gap(first, point) > gap(first, far) ? point : far));
  const base = points.reduce((far, point) => (gap(tip, point) > gap(tip, far) ? point : far));
  const length = gap(base, tip);
  if (length < emitterBarWidth) {
    return undefined;
  }
  if (
    points.some(
      ({ x, y }) => Math.abs((tip.x - base.x) * (y - base.y) - (tip.y - base.y) * (x - base.x)) > length,
    )
  ) {
    return undefined;
  }
  return { x: (base.x + tip.x) / 2, y: (base.y + tip.y) / 2, emitterBar: { ends: [base, tip], label } };
}

export function boundWaveSkins(
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
  state: SpatialRuntimeState,
  mirrored: boolean,
): WaveSkins {
  const skins = new Map<string, WaveSkin>();
  const bodies = new Map<string, GlassBody>();
  if (mirrored) {
    return { objects: skins, bodies };
  }
  for (const grid of enabled.values()) {
    if (grid.kind !== 'grid' || grid.grid.solver !== 'wave') {
      continue;
    }
    const index = enabled.get(grid.grid.inputs.index?.object ?? '');
    const emitters = enabled.get(grid.grid.inputs.emitters?.object ?? '');
    if (index?.appearance === glassAppearance && !skins.has(index.id)) {
      const frame = frames.get(index.id);
      const skin =
        index.kind === 'group'
          ? glassLens(index, enabled, frames, view, state)
          : index.kind === 'field' && frame
            ? glassShape(index, frame, view, state)
            : undefined;
      const body = !skin && planGlassBody(index, enabled, frames, view);
      if (skin) {
        skins.set(index.id, skin);
      } else if (body) {
        bodies.set(index.id, body);
      }
    }
    if (emitters?.kind !== 'group') {
      continue;
    }
    // Where several inputs stand apart, each says its name.
    const inputs = emitters.children.filter((child) => child.kind === 'group' && enabled.has(child.id));
    for (const [bar, label] of [
      [emitters, undefined] as const,
      ...inputs.map((input) => [input, input.name] as const),
    ]) {
      if (bar.kind === 'group' && bar.appearance === 'emitter-bar' && !skins.has(bar.id)) {
        const skin = emitterBar(bar, enabled, frames, view, label);
        if (skin) {
          skins.set(bar.id, skin);
        }
      }
    }
  }
  return { objects: skins, bodies };
}
