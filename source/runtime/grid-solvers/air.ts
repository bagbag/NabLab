import airWgsl from '../../fields/grid-air.wgsl?raw';
import lbmWgsl from '../../fields/grid-lbm.wgsl?raw';
import nacaWgsl from '../../fields/naca-wing.wgsl?raw';
import { sourceGivesIn, type GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

/** Lattice steps per scene second: the fastest air the scene asks for then moves a tenth of a node a step. */
const stepsPerSecond = ({ size, params }: GridDefinition) => 10 * size * params.fastest;

export const airSolver: GridSolverRecord = {
  wgsl: `const LBM_VESSEL = false;\nconst LBM_AIR = true;\nconst LBM_CROWN = false;\nconst AIR_GIVE = ${sourceGivesIn.over.toFixed(1)};\nconst AIR_LEAST = ${sourceGivesIn.least};\n${nacaWgsl}\n${lbmWgsl}\n${airWgsl}`,
  components: 9,
  // The flow and the temperatures (fields/grid-air.wgsl).
  planes: 6,
  slice: (definition) => 1 / stepsPerSecond(definition),
  pack: (definition) => {
    const { size, params, inputs } = definition,
      steps = stepsPerSecond(definition),
      { speed = 0, direction = 0 } = inputs.fan?.mapping ?? {},
      turn = (direction * Math.PI) / 180;
    return new Float32Array([
      0.5 + (3 * params.viscosity * size ** 2) / steps,
      18 * Math.SQRT2 * params.smagorinsky ** 2,
      (inputs.source?.mapping.limit ?? 0) - params.room,
      steps / size,
      steps,
      params.room,
      params.warming / steps,
      params.capacity,
      (speed * Math.cos(turn) * size) / steps,
      (speed * Math.sin(turn) * size) / steps,
      (params.buoyancy * size) / steps ** 2,
      params.start - params.room,
    ]);
  },
  // A shape fades out past its edge and never quite ends, so what counts for less than a thousandth is air.
  medium: [
    'select(0.0, m.x * v, v > 0.001)',
    'select(0.0, m.x * v, v > 0.001)',
    'm.x * max(v, 0.0)',
    'clamp(v, 0.0, 1.0)',
  ],
  entries: {
    step: 'lbm_step',
    poke: 'lbm_poke',
    output: 'air_output',
    init: 'air_init',
    extra: ['air_heat'],
  },
  sequence: () => ['lbm_step', 'air_heat'],
  poke: () => [],
};
