import shallowWaterWgsl from '../../fields/grid-shallow-water.wgsl?raw';
import { gridSolverRows, waterGravity, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** c·dt/h at the stability limit of the staggered forward-backward scheme in 2D: 1/√2. */
export const shallowWaterStabilityLimit = Math.SQRT1_2;

// Three local midpoint corrections bound rotation-only drift at this maximum angle.
const rotationAngleLimit = 1 / 32;
/** Scene seconds after Restart at which the first of the drops that fall by themselves lands. */
const firstDrop = 0.1;
const stillSlice = ['water_step'];
const rotatingSlice = [
  'water_rotation_residual',
  'water_rotation_first',
  'water_rotation_second',
  'water_rotation_flux',
  'water_rotating_step',
];
const seaSlice = ['water_sea_flux', 'water_sea_step'];
const rotatingSeaSlice = [
  'water_sea_residual',
  'water_rotation_first',
  'water_rotation_second',
  'water_rotation_flux',
  'water_sea_step',
];
/** Whether the grid takes the sea slice: anything beyond waves in a closed basin. */
const isSea = ({ edges, params }: GridDefinition) =>
  edges === 'open' || params.advection > 0 || params.drag > 0 || params.dye > 0;

const groundMapping = gridSolverRows['shallow-water'].roles[0].mapping;

/** The ground clamp's depth: the bound mapping's, else the row's initial (an unbound bed is flat at its negative). */
export function groundDeepest(definition: GridDefinition): number {
  return (
    definition.inputs.ground?.mapping.deepest ?? groundMapping.find(({ key }) => key === 'deepest')!.initial
  );
}

/** The deepest water the authored values allow: the sea over the deepest bed, plus the margin for drops and run-up. */
export function deepestWater(definition: GridDefinition): number {
  return Math.max(0, definition.params.seaLevel + groundDeepest(definition)) + definition.params.depthMargin;
}

/** The sea slice carries momentum in one forward step: near the plain limit, grid noise grows behind a fast front. */
const seaStability = 0.7;

/**
 * Set: the hand drags water at half a wave's speed at most (the shader holds each face to the same share of its own
 * depth's). A faster push would outrun the waves and pile water past what the Depth margin allows for.
 */
const handFroude = 0.5;

/** The time step as a fraction of both the gravity-wave CFL limit and the midpoint rotation limit. */
export function shallowWaterSlice(definition: GridDefinition): number {
  const gravitySlice =
    (definition.timeStep * shallowWaterStabilityLimit * (isSea(definition) ? seaStability : 1)) /
    (definition.size * Math.sqrt(waterGravity * deepestWater(definition)));
  return Math.min(gravitySlice, (definition.timeStep * rotationAngleLimit) / Math.abs(definition.params.f0));
}

export const shallowWaterSolver: GridSolverRecord = {
  wgsl: shallowWaterWgsl,
  // Depth, the two face fluxes and the bed height the step saw, which the output pass cannot read from the medium.
  components: 4,
  // The original residual and one alternating pair of fluxes, then the foam (read, written) and the wet ground.
  planes: 7,
  slice: shallowWaterSlice,
  pack: (definition) => {
    const dt = shallowWaterSlice(definition),
      k = dt * definition.size;
    return new Float32Array([
      k * waterGravity,
      k,
      groundDeepest(definition),
      definition.params.seaLevel,
      dt * definition.params.f0,
      dt,
      definition.params.advection,
      definition.params.drag,
      definition.params.swellHeight,
      (2 * Math.PI) / definition.params.swellPeriod,
      (definition.params.swellDirection * Math.PI) / 180,
      definition.edges === 'open' ? 1 : 0,
      0,
      definition.params.dye,
      definition.params.depthMargin,
    ]);
  },
  clock: 12,
  // Bed height + deepest, so an unbound or valueless plane (0) is the flat bed at -deepest. m is (level, scale, deepest).
  medium: ['max(m.y * (v - m.x), -m.z) + m.z'],
  entries: {
    step: 'water_step',
    poke: 'water_poke',
    output: 'water_output',
    init: 'water_init',
    extra: [...new Set([...rotatingSlice, ...seaSlice, ...rotatingSeaSlice])],
  },
  sequence: (definition) =>
    definition.params.f0 === 0
      ? isSea(definition)
        ? seaSlice
        : stillSlice
      : isSea(definition)
        ? rotatingSeaSlice
        : rotatingSlice,
  // Raised water and scooped water in turn, so the level stays, scattered over a round tank.
  drops: ({ params, extent }, from, to) => {
    const { dropEvery } = params,
      drops = [];
    if (dropEvery > 0) {
      const count = (at: number) => Math.max(0, Math.floor((at - firstDrop) / dropEvery) + 1),
        end = count(to);
      for (let n = Math.max(count(from), end - 8); n < end; n++) {
        const radius = 0.38 * Math.sqrt((0.15 + 0.618 * n) % 1),
          angle = 2.6 + 2.4 * n;
        drops.push({
          x: extent.width * radius * Math.cos(angle),
          y: extent.height * radius * Math.sin(angle),
          amplitude: (n % 2 ? -1 : 1) * Math.min(0.04, params.depthMargin),
        });
      }
    }
    return drops;
  },
  // Two items: a drop, then the hand's velocity in world units per second, held to the fastest it drags water.
  poke: (definition, cell, amplitude, velocity) => {
    const x = velocity?.x ?? 0,
      y = velocity?.y ?? 0,
      fastest = handFroude * Math.sqrt(waterGravity * deepestWater(definition)),
      scale = Math.min(1, fastest / Math.hypot(x, y) || 1);
    const radius = definition.params.dropWidth * definition.size;
    return [cell.x, cell.y, amplitude, radius, x * scale, y * scale, velocity ? 1 : 0, 0];
  },
};
