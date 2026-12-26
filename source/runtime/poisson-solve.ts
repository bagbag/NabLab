import poissonMediumWgsl from '../fields/poisson-medium.wgsl?raw';
import poissonSolveSource from '../fields/poisson-solve.wgsl?raw';
import { poissonMaxNodesPerAxis } from '../model/grid-field';

// The steady Poisson solve as a grid solver record uses it (fx-tcgex): `poissonSolveWgsl` is the kernels,
// `poissonSolveEntries` the entry names to compile and `poissonSolveSequence` the entries of one slice. The medium and
// state layout, and the method, are in fields/poisson-solve.wgsl.

/** The finest side is capped by model admission; the coarsest level is at most 8 nodes a side. */
const maxLevel = Math.log2(poissonMaxNodesPerAxis / 8);

const levels = (to: number) => Array.from({ length: to }, (_, level) => level);
/** The kernels over the fine nodes, each calling the library's `cg_` function of its name. */
const nodeKernels = ['begin', 'residual', 'zero_z', 'copy_p', 'ap', 'axpy', 'update_p'] as const;
const shifts = { shift_r: [1, 1], shift_z: [2, 2], shift_phi: [0, 3] } as const;
// Partial sums: held count, r, z, phi, r·z, p·Ap.
const parts = { held: 0, r: 1, z: 2, phi: 3, rz: 4, pap: 5 } as const;

const group = `@compute @workgroup_size(8, 8)`;
const perLevel = (level: number) => `
${group}
fn ps_smooth_red_${level}(@builtin(global_invocation_id) id: vec3u) { ps_smooth(${level}u, 0u, id); }
${group}
fn ps_smooth_black_${level}(@builtin(global_invocation_id) id: vec3u) { ps_smooth(${level}u, 1u, id); }
${group}
fn ps_coarsen_${level}(@builtin(global_invocation_id) id: vec3u) { ps_coarsen(${level}u, id); }
${group}
fn ps_restrict_${level}(@builtin(global_invocation_id) id: vec3u) { ps_restrict(${level}u, id); }
${group}
fn ps_prolong_${level}(@builtin(global_invocation_id) id: vec3u) { ps_prolong(${level}u, id); }`;
const coarse = (level: number) => `
${group}
fn ps_coarse_${level}(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) { ps_coarse(${level}u, li, wg); }`;

const nodeEntry = (name: string, call: string) => `
${group}
fn ps_${name}(@builtin(global_invocation_id) id: vec3u) { ${call}; }`;
const partEntry = (name: string, kind: number) => `
${group}
fn ps_part_${name}(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nwg: vec3u) {
  ps_reduce(ps_term(id, ${kind}u), li, wg, nwg);
}`;
// The final sums, which also derive CG's step: α = r·z / p·Ap after the p·Ap sum, β = new r·z / old r·z (and the new
// r·z becomes the old) after the r·z sum of an iteration. `body` runs on thread 0 with the sum as `total`.
const finalEntry = (name: string, body: string) => `
${group}
fn ps_final_${name}(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u, @builtin(num_workgroups) nwg: vec3u) {
  if (!ps_total(li, wg, nwg)) { return; }
  if (li == 0u) {
    let total = ps_wsum[0];
    ${body}
  }
}`;

const generated = [
  ...nodeKernels.map((name) => nodeEntry(name, `cg_${name}(id)`)),
  ...Object.entries(shifts).map(([name, [comp, slot]]) =>
    nodeEntry(name, `ps_shift(id, ${comp}u, ${slot}u)`),
  ),
  ...Object.entries(parts).map(([name, kind]) => partEntry(name, kind)),
  finalEntry('held', 'scalars[PS_HELD] = total;'),
  finalEntry('sr', 'scalars[PS_SUM_R] = total;'),
  finalEntry('sz', 'scalars[PS_SUM_Z] = total;'),
  finalEntry('sphi', 'scalars[PS_SUM_PHI] = total;'),
  finalEntry('rz', 'scalars[PS_RZ] = total;'),
  finalEntry(
    'pap',
    `scalars[PS_PAP] = total;
    scalars[PS_ALPHA] = select(0.0, scalars[PS_RZ] / total, total > 0.0 && scalars[PS_RZ] > 0.0);`,
  ),
  finalEntry(
    'rznew',
    `let rz = scalars[PS_RZ];
    scalars[PS_BETA] = select(0.0, total / rz, rz > 0.0);
    scalars[PS_RZ] = total;`,
  ),
  ...levels(maxLevel).map(perLevel),
  ...levels(maxLevel + 1).map(coarse),
].join('\n');

/** Composed after grid-common.wgsl; declares the bindings and the kernels (the consumer adds its poke and output). */
export const poissonSolveWgsl = `${poissonSolveSource}\n${generated}`;
/** The solve with conductance and charge from the medium (fields/poisson-medium.wgsl). */
export const poissonMediumSolveWgsl = `${poissonSolveWgsl}\n${poissonMediumWgsl}`;

export const poissonSolveEntries: readonly string[] = [
  ...nodeKernels,
  ...Object.keys(shifts),
  ...Object.keys(parts).map((name) => `part_${name}`),
  ...['held', 'sr', 'sz', 'sphi', 'rz', 'pap', 'rznew'].map((name) => `final_${name}`),
  ...levels(maxLevel).flatMap((level) => [
    `smooth_red_${level}`,
    `smooth_black_${level}`,
    `coarsen_${level}`,
    `restrict_${level}`,
    `prolong_${level}`,
  ]),
  ...levels(maxLevel + 1).map((level) => `coarse_${level}`),
].map((name) => `ps_${name}`);

/** The coarsest level of a grid: halved (rounding up) until at most 8 nodes a side. */
export function poissonCoarsest(nodes: readonly [number, number]): number {
  let level = 0;
  while (Math.max(Math.ceil(nodes[0] / 2 ** level), Math.ceil(nodes[1] / 2 ** level)) > 8) {
    level++;
  }
  if (level > maxLevel) {
    throw Error(`Poisson grids span at most ${poissonMaxNodesPerAxis} nodes a side`);
  }
  return level;
}

/**
 * One slice: the warm start and the faces, the residual, then `iterations` preconditioned CG steps. Each
 * preconditioner is a V-cycle (two red-black Gauss-Seidel sweeps down and up, the probe's smoother) with the coarsest
 * level relaxed in one workgroup. Without a held node the means of the residual and the solution are projected out.
 */
export function poissonSolveSequence(
  nodes: readonly [number, number],
  iterations: number,
): readonly string[] {
  const coarsest = poissonCoarsest(nodes);
  const smooth = (level: number) => [`ps_smooth_red_${level}`, `ps_smooth_black_${level}`];
  const vcycle = (level: number): string[] =>
    level === coarsest
      ? [`ps_coarse_${level}`]
      : [
          ...smooth(level),
          ...smooth(level),
          `ps_restrict_${level}`,
          ...vcycle(level + 1),
          `ps_prolong_${level}`,
          ...smooth(level),
          ...smooth(level),
        ];
  const precondition = ['ps_zero_z', ...vcycle(0), 'ps_part_z', 'ps_final_sz', 'ps_shift_z'];
  return [
    'ps_begin',
    'ps_part_held',
    'ps_final_held',
    'ps_residual',
    'ps_part_r',
    'ps_final_sr',
    'ps_shift_r',
    ...levels(coarsest).map((level) => `ps_coarsen_${level}`),
    ...precondition,
    'ps_copy_p',
    'ps_part_rz',
    'ps_final_rz',
    ...Array.from({ length: iterations }, (_, k) => [
      'ps_ap',
      'ps_part_pap',
      'ps_final_pap',
      'ps_axpy',
      ...(k === iterations - 1 ? [] : [...precondition, 'ps_part_rz', 'ps_final_rznew', 'ps_update_p']),
    ]).flat(),
    'ps_part_phi',
    'ps_final_sphi',
    'ps_shift_phi',
  ];
}

/** Workgroups of an entry that works on one level's nodes; undefined for those over the whole grid. */
export function poissonSolveGroups(
  entry: string,
  nodes: readonly [number, number],
): readonly [number, number] | undefined {
  const [, kernel, at] =
    entry.match(/^ps_(smooth_red|smooth_black|coarsen|restrict|prolong|coarse)_(\d+)$/) ?? [];
  if (!kernel) {
    return undefined;
  }
  // The coarsest level is one workgroup; coarsening and restricting write the next level.
  const level = Number(at) + (kernel === 'coarsen' || kernel === 'restrict' ? 1 : 0);
  return kernel === 'coarse'
    ? [1, 1]
    : [Math.ceil(nodes[0] / 2 ** level / 8), Math.ceil(nodes[1] / 2 ** level / 8)];
}
