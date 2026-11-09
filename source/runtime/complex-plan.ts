import { validateCompositionFrame, type CompositionFrame } from '../composition';
import {
  complexUnits,
  dot3,
  validateComplexProducer,
  type ComplexProducer,
  type ComplexUnits,
  type EmitterProducer,
  type Vec3,
} from '../model/complex-field';
import { emitterTiming } from '../model/emitter';

export type ComplexPlan = Readonly<{ units: ComplexUnits; records: ArrayBuffer; count: number }>;
// Matches ComplexTerm in complex-field.wgsl: header, coefficient/frequencies, origin, dx, dy. An orbital term
// (kind 0) packs coefficient * e^(-iEt) in the coefficient lanes, normalization * scale^l in the angularFrequency
// lane and scale (2/n) in the wavenumber lane, so the shader skips those per-pixel. An emitter
// (kind 3) packs n = waveform, l = detail, angularFrequency/wavenumber = carrier/end carrier, and the w lanes
// phase rate, window and softening (cx_emitter in complex-field.wgsl).
export const complexTermBytes = 80;

// Orbital term phase is 0.5/n^2*t for n=1..4, so every term is periodic in 4*pi*lcm(1,4,9,16).
const atomicPeriod = 4 * Math.PI * 144;

/**
 * f32 clocks lose phase resolution as time grows, so hosts upload clocks wrapped by an exact
 * period of every phase they drive (f64 here, f32-rounded angular frequency as the GPU sees it).
 */
export function wrapAtomicTime(atomicTime: number): number {
  return atomicTime % atomicPeriod;
}
export function wrapWaveTime(sceneTime: number, angularFrequency: number): number {
  const omega = Math.fround(angularFrequency);
  return omega > 0 ? sceneTime % ((2 * Math.PI) / omega) : sceneTime;
}

export const emitterWaveforms = ['steady', 'pulse', 'burst', 'chirp'] as const;

/**
 * The emitter's two GPU clocks: time since its start (front, envelope and per-pixel hand-over; clamped at 0, where
 * the field is still zero) and that time wrapped by the f32 carrier period for the steady formula's phase.
 */
export function emitterClocks(
  producer: EmitterProducer,
  sceneTime: number,
): Readonly<{ sinceStart: number; carrier: number }> {
  const sinceStart = Math.max(0, sceneTime - producer.start);
  return { sinceStart, carrier: wrapWaveTime(sinceStart, emitterTiming(producer).omega) };
}

const factorial = (k: number): number => (k <= 1 ? 1 : k * factorial(k - 1));

/**
 * Frame is resolved by the sole spatial/runtime owner, not read from a second tree. An orbital's records carry its
 * phase at `atomicTime` (wrapAtomicTime of the model time), so the records are valid for that time only.
 */
export function packComplexProducer(
  producer: ComplexProducer,
  worldFrame: CompositionFrame,
  atomicTime?: number,
): ComplexPlan {
  validateComplexProducer(producer);
  if (producer.kind === 'orbital' && (atomicTime === undefined || !Number.isFinite(atomicTime))) {
    throw new Error('An orbital needs a finite atomic time to pack its phase');
  }
  validateCompositionFrame(worldFrame);
  // An emitter measures distance in world units (k = ω/c0), so its frame's size does not scale it.
  const size = producer.kind === 'emitter' ? 1 : worldFrame.size;
  const c = Math.cos(worldFrame.rotation) / size;
  const s = Math.sin(worldFrame.rotation) / size;
  const localOrigin = [-c * worldFrame.x - s * worldFrame.y, s * worldFrame.x - c * worldFrame.y] as const;
  const count = producer.kind === 'orbital' ? producer.terms.length : 1;
  const records = new ArrayBuffer(count * complexTermBytes),
    view = new DataView(records);
  let origin: Vec3 = [localOrigin[0], localOrigin[1], 0],
    dx: Vec3 = [c, -s, 0],
    dy: Vec3 = [s, c, 0];
  if (producer.kind === 'orbital') {
    const { slice, orientation } = producer,
      scale = slice.bohrPerLocalUnit;
    const rotateBack = (p: Vec3): Vec3 => [
      dot3(p, orientation[0]),
      dot3(p, orientation[1]),
      dot3(p, orientation[2]),
    ];
    const coordinate = (i: number): number =>
      slice.originBohr[i] + scale * (slice.right[i] * localOrigin[0] - slice.up[i] * localOrigin[1]);
    const point: Vec3 = [coordinate(0), coordinate(1), coordinate(2)];
    origin = rotateBack(point);
    dx = rotateBack([
      scale * (slice.right[0] * c + slice.up[0] * s),
      scale * (slice.right[1] * c + slice.up[1] * s),
      scale * (slice.right[2] * c + slice.up[2] * s),
    ]);
    dy = rotateBack([
      scale * (slice.right[0] * s - slice.up[0] * c),
      scale * (slice.right[1] * s - slice.up[1] * c),
      scale * (slice.right[2] * s - slice.up[2] * c),
    ]);
  }
  const f32 = (offset: number, value: number): void => {
    const packed = Math.fround(value);
    if (!Number.isFinite(packed) || (value !== 0 && packed === 0)) {
      throw new Error('Complex input is outside nonzero finite Float32 range');
    }
    view.setFloat32(offset, packed, true);
  };
  if (producer.kind === 'emitter') {
    const timing = emitterTiming(producer);
    view.setUint32(0, 3, true);
    view.setInt32(4, emitterWaveforms.indexOf(producer.waveform.kind), true);
    view.setInt32(8, producer.detail, true);
    view.setInt32(12, 0, true);
    for (const [lane, value] of [
      [16, producer.amplitude[0]],
      [20, producer.amplitude[1]],
      [24, timing.omega],
      [28, timing.omegaEnd],
      [32, origin[0]],
      [36, origin[1]],
      [44, producer.phaseRate],
      [48, dx[0]],
      [52, dx[1]],
      [60, timing.window],
      [64, dy[0]],
      [68, dy[1]],
      [76, timing.softening],
    ] as const) {
      // Zero is a real value here (an unrotated axis, no phase rate), so only finiteness is checked.
      if (!Number.isFinite(Math.fround(value))) {
        throw new Error('Emitter input is outside finite Float32 range');
      }
      view.setFloat32(lane, value, true);
    }
    return { units: complexUnits(producer), records, count };
  }
  for (let i = 0; i < count; i++) {
    const offset = i * complexTermBytes,
      term = producer.kind === 'orbital' ? producer.terms[i] : undefined;
    view.setUint32(offset, producer.kind === 'orbital' ? 0 : producer.geometry === 'plane' ? 1 : 2, true);
    view.setInt32(offset + 4, term?.n ?? 0, true);
    view.setInt32(offset + 8, term?.l ?? 0, true);
    view.setInt32(offset + 12, term?.m ?? 0, true);
    let coefficient = term
      ? term.coefficient
      : producer.kind === 'complex-wave'
        ? producer.coefficient
        : [0, 0];
    let lane24 = producer.kind === 'complex-wave' ? producer.angularFrequency : 0,
      lane28 = producer.kind === 'complex-wave' ? producer.wavenumber : 0;
    if (term) {
      const { n, l } = term,
        angle = (0.5 / (n * n)) * atomicTime!,
        scale = 2 / n;
      coefficient = [
        term.coefficient[0] * Math.cos(angle) - term.coefficient[1] * Math.sin(angle),
        term.coefficient[0] * Math.sin(angle) + term.coefficient[1] * Math.cos(angle),
      ];
      lane24 = Math.sqrt((scale ** 3 * factorial(n - l - 1)) / (2 * n * factorial(n + l))) * scale ** l;
      lane28 = scale;
    }
    f32(offset + 16, coefficient[0]);
    f32(offset + 20, coefficient[1]);
    f32(offset + 24, lane24);
    f32(offset + 28, lane28);
    for (const [lane, vector] of [
      [32, origin],
      [48, dx],
      [64, dy],
    ] as const) {
      for (let axis = 0; axis < 3; axis++) {
        f32(offset + lane + 4 * axis, vector[axis]);
      }
    }
  }
  return { units: complexUnits(producer), records, count };
}
