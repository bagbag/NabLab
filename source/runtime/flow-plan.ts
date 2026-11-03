import { validateCompositionFrame, type CompositionFrame } from '../composition';
import { vectorVelocityDomain, vectorVelocityKernels } from '../fields/vector-field';
import { copyFlowDefinition, flowResetRequired, type FlowDefinition } from '../model/flow-field';

/** Numeric meaning only; the common output-reference owner attaches producer identity. */
export const flowOutput = Object.freeze({
  kind: 'vector',
  meaning: 'velocity',
  components: 2,
  ...vectorVelocityDomain,
  evaluation: 'analytic-extension',
  dynamics: 'analytic-rk4',
  observation: Object.freeze({
    layout: 'endpoint-lattice',
    reconstruction: 'bilinear-components',
    outside: 'unavailable',
  }),
} as const);

/** Must match FlowParameters in flow-compute.ts. */
export const flowParameterBytes = 64;
const maxSamples = 1024;
function validateSamples(samples: number): void {
  if (!Number.isInteger(samples) || samples < 2 || samples > maxSamples) {
    throw Error(`Flow observation samples must be 2–${maxSamples}`);
  }
}
function validatePackedFrame(frame: CompositionFrame): void {
  validateCompositionFrame(frame);
  const packed = [frame.x, frame.y, frame.size, frame.rotation].map(Math.fround);
  if (!packed.every(Number.isFinite) || packed[2] <= 0) {
    throw Error('Composition frame must be representable in Flow Float32 parameters');
  }
}

/** Effective samples are runtime analysis preference and never become authored Flow family data. */
export function packFlowParameters(
  definition: FlowDefinition,
  frame: CompositionFrame,
  samples: number,
  serial = 0,
  firstSubstep = true,
): ArrayBuffer {
  const d = copyFlowDefinition(definition);
  validateSamples(samples);
  validatePackedFrame(frame);
  if (!Number.isInteger(serial) || serial < 0 || serial > 0xffffffff) {
    throw Error('Flow integration serial must fit uint32');
  }
  const bytes = new ArrayBuffer(flowParameterBytes),
    v = new DataView(bytes),
    p = d.producer,
    t = d.tracers;
  v.setUint32(0, vectorVelocityKernels.indexOf(p.kernel), true);
  v.setFloat32(4, p.strength, true);
  v.setFloat32(8, p.scale, true);
  v.setUint32(12, p.seed, true);
  v.setUint32(16, t?.tracerCount ?? 0, true);
  v.setUint32(20, t?.seed ?? 0, true);
  v.setFloat32(24, t?.lifetime ?? 0, true);
  v.setUint32(28, t ? ['respawn', 'wrap', 'stop'].indexOf(t.boundary) : 0, true);
  v.setUint32(32, samples, true);
  v.setUint32(36, serial, true);
  v.setFloat32(40, t ? 1 / (60 * (t.substeps ?? 8)) : 0, true);
  v.setUint32(44, firstSubstep ? 1 : 0, true);
  v.setFloat32(48, frame.x, true);
  v.setFloat32(52, frame.y, true);
  v.setFloat32(56, frame.size, true);
  v.setFloat32(60, frame.rotation, true);
  return bytes;
}

export function lowerFlowReset(definition: FlowDefinition, frame: CompositionFrame, samples: number) {
  const d = copyFlowDefinition(definition);
  const parameters = packFlowParameters(d, frame, samples);
  return {
    definition: d,
    parameters,
    velocityWorkgroups: Math.ceil(samples ** 2 / 64),
    tracerWorkgroups: d.tracers ? Math.ceil(d.tracers.tracerCount / 64) : 0,
    allocateTracerState: d.tracers !== undefined,
  } as const;
}

/** Caller publishes the serial only after every active substep succeeds. */
export function lowerFlowAdvance(
  definition: FlowDefinition,
  committedSerial: number,
  frame: CompositionFrame,
  samples: number,
  ticks = 1,
) {
  const d = copyFlowDefinition(definition);
  validateSamples(samples);
  validatePackedFrame(frame);
  if (
    !Number.isInteger(committedSerial) ||
    committedSerial < 0 ||
    committedSerial > 0xffffffff ||
    !Number.isInteger(ticks) ||
    ticks < 1 ||
    ticks > 6
  ) {
    throw Error('Flow advance requires a uint32 committed serial and 1–6 fixed ticks');
  }
  if (!d.tracers) {
    return { workgroups: 0, committedSerial, passes: [] as ArrayBuffer[] };
  }
  const substeps = d.tracers.substeps ?? 8;
  if (committedSerial + ticks * substeps > 0xffffffff) {
    throw Error('Flow serial exhausted; explicit reset required');
  }
  return {
    workgroups: Math.ceil(d.tracers.tracerCount / 64),
    committedSerial: committedSerial + ticks * substeps,
    passes: Array.from({ length: ticks * substeps }, (_, i) =>
      packFlowParameters(d, frame, samples, committedSerial + i + 1, i % substeps === 0),
    ),
  };
}

function sameFrame(a: CompositionFrame, b: CompositionFrame): boolean {
  return a.x === b.x && a.y === b.y && a.size === b.size && a.rotation === b.rotation;
}

/** Ordinary producer/lattice/frame edits preserve tracer state and never advance time. */
export function lowerFlowEdit(
  previous: FlowDefinition,
  next: FlowDefinition,
  previousFrame: CompositionFrame,
  nextFrame: CompositionFrame,
  previousSamples: number,
  nextSamples: number,
) {
  const a = copyFlowDefinition(previous),
    b = copyFlowDefinition(next);
  validateSamples(previousSamples);
  validateSamples(nextSamples);
  validatePackedFrame(previousFrame);
  validatePackedFrame(nextFrame);
  if (flowResetRequired(a, b)) {
    throw Error('Tracer initialization/integration edit requires explicit Reset');
  }
  const p = a.producer,
    q = b.producer;
  const recomputeVelocity =
    previousSamples !== nextSamples ||
    p.kernel !== q.kernel ||
    p.strength !== q.strength ||
    p.scale !== q.scale ||
    p.seed !== q.seed ||
    !sameFrame(previousFrame, nextFrame);
  return {
    definition: b,
    recomputeVelocity,
    preserveTracers: true as const,
    parameters: packFlowParameters(b, nextFrame, nextSamples),
    velocityWorkgroups: Math.ceil(nextSamples ** 2 / 64),
  };
}
