import reactionDiffusionWgsl from '../../fields/grid-reaction-diffusion.wgsl?raw';
import { grayScottRate, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

// Heat, Barkley and Gray-Scott share one kernel file and one step shape: forward Euler with the 5-point Laplacian. Each
// slice is the time step as a fraction of that scheme's stability bound for the authored values (fx-yino, fx-fjnux).

const cellsSquared = (definition: GridDefinition) => definition.size ** 2;

/** Heat's largest conductivity relative to the diffusivity: the conductivity clamp's max, 1 while the role is unbound. */
const heatLargest = (definition: GridDefinition) => definition.inputs.conductivity?.mapping.max ?? 1;

/** The sum of the four face weights and the ambient weight cannot exceed the authored time step fraction. */
export function heatSlice(definition: GridDefinition): number {
  const capacityMin = definition.inputs.capacity?.mapping.min ?? 1;
  const coolingMax = definition.inputs.cooling?.mapping.max ?? 0;
  return (
    (definition.timeStep * capacityMin) /
    (4 * definition.params.diffusivity * cellsSquared(definition) * heatLargest(definition) + coolingMax)
  );
}

/**
 * Barkley's bound is dt (8 D / h² + max|f′|) ≤ 2 with f′ = u(1 − u)(u − θ)/ε at most 1.5/ε (θ = (v + b)/a up to about
 * 1.4), plus the recovery rate 1/τ.
 */
export function barkleySlice(definition: GridDefinition): number {
  const { diffusivity, epsilon, tau } = definition.params;
  return (definition.timeStep * 2) / (8 * diffusivity * cellsSquared(definition) + 1.5 / epsilon + 1 / tau);
}

/** Diffusion's bound 1 / (4 D / h²) or, once reaction stiffness binds, one model step (1 / grayScottRate). */
export function grayScottSlice(definition: GridDefinition): number {
  const { diffusionU, diffusionV } = definition.params;
  return (
    definition.timeStep *
    Math.min(1 / grayScottRate, 1 / (4 * Math.max(diffusionU, diffusionV) * cellsSquared(definition)))
  );
}

/** The kernel's two vec4f after the shape (grid-reaction-diffusion.wgsl), in the order each step documents. */
const pack = (...values: number[]) => new Float32Array(values);

/** A poke item: centre in cells, amplitude, and the row's drop width in cells. */
const poke: GridSolverRecord['poke'] = (definition, cell, amplitude) => [
  cell.x,
  cell.y,
  amplitude,
  definition.params.dropWidth * definition.size,
];

// No solver here has an emitters role, so no drive.
const common = { wgsl: reactionDiffusionWgsl, poke } as const;

export const heatSolver: GridSolverRecord = {
  ...common,
  components: 1,
  slice: heatSlice,
  pack: (definition) => {
    const { held, capacity, cooling } = definition.inputs;
    const diffusivity = definition.params.diffusivity;
    const dt = heatSlice(definition);
    const diffusionWeight =
      capacity || cooling
        ? diffusivity * cellsSquared(definition) * dt
        : definition.timeStep / (4 * heatLargest(definition));
    return pack(
      diffusionWeight,
      dt,
      diffusivity * definition.size,
      cooling?.mapping.ambient ?? 0,
      held?.mapping.level ?? 0,
      held?.mapping.scale ?? 0,
      capacity || cooling ? 1 : 0,
      held ? 1 : 0,
    );
  },
  // Store relative conductivity and capacity minus one, and preserve the raw signed Held value.
  medium: [
    'clamp(1.0 + m.x * max(v, 0.0), m.y, m.z) - 1.0',
    'm.x * max(v, 0.0)',
    'v',
    'clamp(1.0 + m.x * max(v, 0.0), m.y, m.z) - 1.0',
    'clamp(m.x * max(v, 0.0), 0.0, m.y)',
  ],
  entries: {
    step: 'heat_step',
    poke: 'heat_poke',
    output: 'heat_output',
    init: 'heat_init',
    extra: ['heat_constrain'],
  },
};

export const barkleySolver: GridSolverRecord = {
  ...common,
  components: 2,
  slice: barkleySlice,
  pack: (definition) => {
    const { diffusivity, a, b, epsilon, tau } = definition.params,
      dt = barkleySlice(definition);
    return pack(dt / epsilon, diffusivity * cellsSquared(definition) * dt, dt / tau, 0, a, b, 0, 0);
  },
  // The initial front u and the initial recovery v, clamped to 0..1.
  medium: ['clamp(m.x * v, 0.0, 1.0)', 'clamp(m.x * v, 0.0, 1.0)'],
  entries: { step: 'barkley_step', poke: 'barkley_poke', output: 'barkley_output', init: 'barkley_init' },
};

export const grayScottSolver: GridSolverRecord = {
  ...common,
  components: 2,
  slice: grayScottSlice,
  pack: (definition) => {
    const { diffusionU, diffusionV, feed, kill } = definition.params,
      dt = grayScottSlice(definition),
      n2 = cellsSquared(definition);
    return pack(
      dt * grayScottRate,
      diffusionU * n2 * dt,
      diffusionV * n2 * dt,
      0,
      feed * dt,
      (feed + kill) * dt,
      0,
      0,
    );
  },
  // The seed's strength, clamped to 0..1.
  medium: ['clamp(m.x * v, 0.0, 1.0)'],
  entries: {
    step: 'gray_scott_step',
    poke: 'gray_scott_poke',
    output: 'gray_scott_output',
    init: 'gray_scott_init',
  },
};
