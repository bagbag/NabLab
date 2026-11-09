import type { CompositionFrame } from '../composition';
import adapterWgsl from '../fields/complex-field.wgsl?raw';
import emitterWgsl from '../fields/emitter.wgsl?raw';
/// <reference path="../wgsl.d.ts" />
import orbitalWgsl from '../fields/orbital.wgsl?raw';
import type { ComplexProducer } from '../model/complex-field';
import {
  complexTermBytes,
  emitterClocks,
  packComplexProducer,
  wrapAtomicTime,
  wrapWaveTime,
  type ComplexPlan,
} from './complex-plan';

/** Binding-free functions; the shared execution owner supplies the producer term loop and resources. */
export const complexComputeWgsl = `${orbitalWgsl}\n${emitterWgsl}\n${adapterWgsl}`;

export const COMPLEX_COMPUTE_ABI = Object.freeze({
  termStrideBytes: complexTermBytes,
  clockFloats: 2,
  atomicTime: 0,
  sceneSeconds: 1,
});

export type ComplexComputePreparation = ComplexPlan &
  Readonly<{
    code: string;
    /** cx_term receives params[atomicTime] and params[sceneSeconds] in that order. */
    params: Float32Array;
  }>;

/** Numeric edits replace records/clocks without changing shader code or owning a clock/device. */
export function prepareComplexCompute(
  producer: ComplexProducer,
  worldFrame: CompositionFrame,
  sceneTime: number,
): ComplexComputePreparation {
  if (typeof sceneTime !== 'number' || !Number.isFinite(sceneTime) || sceneTime < 0) {
    throw new Error('Complex scene time must be finite and nonnegative');
  }
  let clocks: number[], atomicTime: number | undefined;
  if (producer.kind === 'orbital') {
    atomicTime = wrapAtomicTime(producer.modelTimeRate * sceneTime);
    clocks = [atomicTime, sceneTime];
  } else if (producer.kind === 'emitter') {
    const { carrier, sinceStart } = emitterClocks(producer, sceneTime);
    clocks = [carrier, sinceStart];
  } else {
    clocks = [0, wrapWaveTime(sceneTime, producer.angularFrequency)];
  }
  const params = Float32Array.from(clocks);
  for (let i = 0; i < clocks.length; i++) {
    if (!Number.isFinite(params[i]) || (clocks[i] !== 0 && params[i] === 0)) {
      throw new Error('Complex clock is outside nonzero finite Float32 range');
    }
  }
  return { ...packComplexProducer(producer, worldFrame, atomicTime), code: complexComputeWgsl, params };
}
