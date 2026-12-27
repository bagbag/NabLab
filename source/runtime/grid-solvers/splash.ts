import splashWgsl from '../../fields/grid-splash.wgsl?raw';
import { gridLattice, type GridDefinition } from '../../model/grid-field';
import { gridParticlesWgsl, particleCount } from '../grid-particles';
import type { GridSolverRecord } from '../grid-webgpu';
import {
  poissonSolveEntries,
  poissonSolveGroups,
  poissonSolveSequence,
  poissonSolveWgsl,
} from '../poisson-solve';

/** Slices per scene second at time step 1: one a frame on a 120 Hz display. */
const slicesPerSecond = 120;
const splashSlice = (definition: GridDefinition) => definition.timeStep / slicesPerSecond;
/** The bound the kernels hold particles to (REACH), in cells per scene second. */
const splashSpeed = (definition: GridDefinition) => 8 / splashSlice(definition);
/** Set: the hand drags water at half that bound at most, which leaves room for what falls and the pressure. */
const handShare = 0.5;

/** Each pass doubles the height of water a cell has looked up through; eight cover 256 cells. */
const shadeLevels = [0, 1, 2, 3, 4, 5, 6, 7];
const shadeWgsl = shadeLevels
  .map(
    (level) => `@compute @workgroup_size(8, 8)
fn splash_shade_${level}(@builtin(global_invocation_id) id: vec3u) { splash_shade(id, ${level}u); }`,
  )
  .join('\n');
const shades = shadeLevels.map((level) => `splash_shade_${level}`);

/** The corner cell held open to the air grounds the solve, so the passes that take out the mean of one with nothing
 * held have no work. */
const meanPasses = new Set(
  // prettier-ignore
  ['part_held', 'final_held', 'part_r', 'final_sr', 'shift_r', 'part_z', 'final_sz', 'shift_z', 'part_phi', 'final_sphi', 'shift_phi'].map((name) => `ps_${name}`),
);

export const splashSolver: GridSolverRecord = {
  wgsl: `${gridParticlesWgsl}\n${poissonSolveWgsl}\n${splashWgsl}\n${shadeWgsl}`,
  // The pressure solve's layout (fields/poisson-solve.wgsl); what outlives a slice is in the planes.
  components: 4,
  planes: 14,
  body: true,
  slice: splashSlice,
  pack: (definition) => {
    const { gravity, splash, foam, flow, dropWidth } = definition.params;
    return new Float32Array([
      splashSlice(definition),
      gravity * definition.size,
      splash,
      flow * definition.size,
      definition.edges === 'open' ? 1 : 0,
      foam,
      definition.size,
      dropWidth * definition.size,
    ]);
  },
  // Walls: input minus level, solid where positive. Water and tap: positive inside.
  medium: ['v - m.x', 'v', 'v'],
  entries: {
    step: 'splash_clear',
    poke: 'splash_poke',
    output: 'splash_output',
    init: 'splash_init',
    extra: [
      'splash_ball',
      'splash_scatter',
      'splash_grid',
      'splash_project',
      'splash_move',
      'splash_cover',
      ...shades,
      ...poissonSolveEntries,
    ],
  },
  // Then the cover, so the water shows before time runs.
  start: ['splash_spare', 'splash_ready', 'splash_clear', 'splash_scatter', 'splash_grid', 'splash_cover'],
  // Only the picture reads the light.
  publish: shades,
  sequence: (definition) => {
    const { nx, ny } = gridLattice(definition, { x: 0, y: 0 });
    return [
      'splash_ball',
      'splash_clear',
      'splash_scatter',
      'splash_grid',
      ...poissonSolveSequence([nx, ny], definition.params.iterations).filter(
        (entry) => !meanPasses.has(entry),
      ),
      'splash_project',
      'splash_move',
      'splash_cover',
    ];
  },
  groups: (entry, nodes) => (entry === 'splash_ball' ? [1, 1] : poissonSolveGroups(entry, nodes)),
  particles: {
    // Four a cell.
    count: ({ params, size }) =>
      Math.min(particleCount.max, Math.max(1, Math.round(4 * params.capacity * size ** 2))),
    speed: splashSpeed,
    perParticle: ['splash_spare', 'splash_scatter', 'splash_move'],
  },
  // Two items: where, how strongly and whether it is a drag, then the drag's velocity in cells per second.
  poke: (definition, cell, amplitude, velocity) => {
    const x = (velocity?.x ?? 0) * definition.size,
      y = (velocity?.y ?? 0) * definition.size,
      scale = Math.min(1, (handShare * splashSpeed(definition)) / Math.hypot(x, y) || 1);
    return [cell.x, cell.y, amplitude, 0, x * scale, y * scale, velocity ? 1 : 0, 0];
  },
  // A poke only tells the slices what to do, so there is nothing to rebuild after one.
  startAfterPoke: false,
};
