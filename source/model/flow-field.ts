import { validateVectorVelocity, type VectorVelocityDefinition } from '../fields/vector-field';

export type FlowBoundary = 'respawn' | 'wrap' | 'stop';
export type FlowTracerDefinition = Readonly<{
  tracerCount: number;
  seed: number;
  lifetime: number;
  boundary: FlowBoundary;
  /** RK4 substeps per 1/60 scene second; default 8, independent of the observed lattice. */
  substeps?: number;
}>;

/** Family payload; spatial placement and global sample preference belong to the document. */
export type FlowDefinition = Readonly<{
  producer: VectorVelocityDefinition;
  tracers?: FlowTracerDefinition;
}>;

/** Legacy flat execution input. Samples is an effective runtime lattice, not authored family data. */
export type FlowSampledDefinition = Readonly<
  FlowTracerDefinition & {
    velocity: VectorVelocityDefinition;
    samples: number;
  }
>;

export function validateFlowTracerDefinition(tracers: FlowTracerDefinition): void {
  if (
    !tracers ||
    !Number.isInteger(tracers.tracerCount) ||
    tracers.tracerCount < 1 ||
    tracers.tracerCount > 16384
  ) {
    throw Error('Tracer count must be 1–16384');
  }
  if (!Number.isInteger(tracers.seed) || tracers.seed < 0 || tracers.seed > 0xffffffff) {
    throw Error('Tracer seed must be uint32');
  }
  if (!Number.isFinite(tracers.lifetime) || tracers.lifetime < 1 || tracers.lifetime > 30) {
    throw Error('Tracer lifetime must be 1–30 seconds');
  }
  if (!['respawn', 'wrap', 'stop'].includes(tracers.boundary)) {
    throw Error('Unknown tracer boundary');
  }
  const substeps = tracers.substeps === undefined ? 8 : tracers.substeps;
  if (!Number.isInteger(substeps) || substeps < 1 || substeps > 16) {
    throw Error('RK4 substeps must be 1–16 per tick');
  }
}

export function copyFlowTracerDefinition(tracers: FlowTracerDefinition): FlowTracerDefinition {
  validateFlowTracerDefinition(tracers);
  return {
    tracerCount: tracers.tracerCount,
    seed: tracers.seed,
    lifetime: tracers.lifetime,
    boundary: tracers.boundary,
    substeps: tracers.substeps ?? 8,
  };
}

export function validateFlowDefinition(definition: FlowDefinition): void {
  if (!definition || typeof definition !== 'object') {
    throw Error('Flow definition is required');
  }
  validateVectorVelocity(definition.producer);
  if (definition.tracers !== undefined) {
    validateFlowTracerDefinition(definition.tracers);
  }
}

/** Copy only family data, dropping foreign fields and caller aliases. */
export function copyFlowDefinition(definition: FlowDefinition): FlowDefinition {
  validateFlowDefinition(definition);
  const { kind, kernel, strength, scale, seed } = definition.producer;
  const producer = { kind, kernel, strength, scale, seed };
  return definition.tracers === undefined
    ? { producer }
    : { producer, tracers: copyFlowTracerDefinition(definition.tracers) };
}

/** Tracer-cache initialization/disposal only; never a request to reset the scene clock. */
export function flowResetRequired(previous: FlowDefinition, next: FlowDefinition): boolean {
  const a = copyFlowDefinition(previous).tracers,
    b = copyFlowDefinition(next).tracers;
  if (a === undefined || b === undefined) {
    return a !== b;
  }
  return (
    a.tracerCount !== b.tracerCount ||
    a.seed !== b.seed ||
    a.lifetime !== b.lifetime ||
    a.boundary !== b.boundary ||
    a.substeps !== b.substeps
  );
}
