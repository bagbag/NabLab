import liquidsWgsl from '../../fields/grid-two-liquids.wgsl?raw';
import type { GridDefinition } from '../../model/grid-field';
import type { GridSolverRecord } from '../grid-webgpu';

const pressureEntries = ['lq_divergence', 'lq_gather', 'lq_block_red', 'lq_block_black', 'lq_smear'];
/** Fewer sweeps than these let the tension's push grow from slice to slice. */
const blockSweeps = 12;
const nodeSweeps = 4;
const repeat = (times: number, entries: readonly string[]) =>
  Array.from({ length: times }, () => entries).flat();
const sequence = [
  'lq_surfaces',
  'lq_carry',
  'lq_divergence',
  'lq_gather',
  ...repeat(blockSweeps, ['lq_block_red', 'lq_block_black']),
  'lq_smear',
  ...repeat(nodeSweeps, ['lq_red', 'lq_black']),
  'lq_finish',
];

/** Soap leaves this share of the surface tension. */
const soapyTension = 0.1;
const tensionOf = ({ params }: GridDefinition) => params.tension * (params.soap >= 0.5 ? soapyTension : 1);

/**
 * Scene seconds: ripples a cell long must not outrun a slice, nor the upkeep of the surface, nor thickness spread
 * further than a cell.
 */
export const liquidsSlice = (definition: GridDefinition) => {
  const h = 1 / definition.size,
    { stirSpeed, thickness } = definition.params;
  return (
    definition.timeStep *
    Math.min(
      0.5 * Math.sqrt(h ** 3 / (2 * Math.PI * tensionOf(definition))),
      (0.7 * h) / (4 * stirSpeed),
      (0.22 * h ** 2) / thickness,
    )
  );
};

export const twoLiquidsSolver: GridSolverRecord = {
  wgsl: liquidsWgsl,
  components: 4,
  // The pressure, four of the surface and one with room for the blocks.
  planes: 6,
  slice: liquidsSlice,
  pack: (definition) => {
    const slice = liquidsSlice(definition),
      { size, params } = definition;
    return new Float32Array([
      slice * size,
      tensionOf(definition) * slice * size ** 2,
      params.thickness * slice * size ** 2,
      params.buoyancy * slice,
      params.heat * slice,
      params.stirSpeed * slice * size,
      slice,
      0,
      params.amount,
      params.shake,
    ]);
  },
  clock: 7,
  clockFromEvent: true,
  medium: [],
  entries: {
    step: 'lq_surfaces',
    poke: 'lq_poke',
    output: 'lq_output',
    init: 'lq_init',
    extra: ['lq_carry', ...pressureEntries, 'lq_red', 'lq_black', 'lq_finish', 'lq_blur_x', 'lq_blur_y'],
  },
  sequence: () => sequence,
  publish: ['lq_blur_x', 'lq_blur_y'],
  // The block sweeps run over 8 × 8 blocks of nodes, a group per 8 × 8 of those.
  groups: (entry, [nx, ny]) =>
    entry.startsWith('lq_block_') ? [Math.ceil(nx / 64), Math.ceil(ny / 64)] : undefined,
  // Two items: where, then the stir's velocity at your drag speed up to the Stir speed, in world units per second.
  poke: ({ size, params }, cell, _amplitude, velocity) => {
    const speed = Math.hypot(velocity?.x ?? 0, velocity?.y ?? 0),
      scale = speed > params.stirSpeed ? params.stirSpeed / speed : 1;
    return [
      cell.x,
      cell.y,
      0,
      params.dropWidth * size,
      (velocity?.x ?? 0) * scale,
      (velocity?.y ?? 0) * scale,
      velocity ? 1 : 0,
      0,
    ];
  },
};
