import leniaWgsl from '../../fields/grid-lenia.wgsl?raw';
import { orbium, orbiumCells, orbiumHeading, orbiumRadius } from '../../model/lenia-creatures';
import type { GridSolverRecord } from '../grid-webgpu';

export const leniaSolver: GridSolverRecord = {
  wgsl: `const ORBIUM_CELLS = ${orbiumCells};\nconst ORBIUM_RADIUS = ${orbiumRadius}.0;\nconst ORBIUM = array<f32, ${orbium.length}>(${orbium.map((value) => value.toFixed(5)).join(',')});\n${leniaWgsl}`,
  components: 1,
  slice: ({ params }) => 1 / params.steps,
  pack: ({ params, timeStep, size }) =>
    new Float32Array([
      params.radius * size,
      timeStep,
      params.center,
      params.width,
      params.crowding,
      params.crowdLimit,
      params.wallTouch,
      params.creatures,
      params.seed,
    ]),
  // 1 inside a wall.
  medium: ['f32(v > m.x)'],
  entries: { step: 'lenia_step', poke: 'lenia_poke', output: 'lenia_output', init: 'lenia_init' },
  fft: { pack: 'lenia_pack', unpack: 'lenia_unpack', kernel: 'lenia_kernel' },
  // A poke item: centre in cells, amplitude, and the creature's rotation. It heads along the drag, else by where it lands.
  poke: (_, cell, amplitude, velocity) => [
    cell.x,
    cell.y,
    amplitude,
    (velocity && Math.hypot(velocity.x, velocity.y) > 0.01
      ? Math.atan2(velocity.y, velocity.x)
      : cell.x * 2.4 + cell.y * 5.1) - orbiumHeading,
  ],
};
