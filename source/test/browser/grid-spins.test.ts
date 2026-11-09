// The spin grids on the real GPU: the Ising kernel follows its CPU twin sweep for sweep and reaches the exact
// statistics of a 4x4 lattice, a 256² magnet is ordered at T 1.5 and disordered at T 3.5, and an XY lattice at low
// temperature has the energy of its spin waves.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { isingEnumerate, isingEnergy, isingSweep } from '../fixtures/ising-reference';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

/** A grid of n by n nodes (size 64, so the extent is n / 64), with the sweeps per second at the range's top. */
async function lattice(solver: 'ising' | 'xy', n: number, params: Record<string, number>) {
  context ??= await createWebGpuContext();
  const defaults = defaultGridDefinition(solver),
    definition: GridDefinition = {
      ...defaults,
      size: 64,
      extent: { width: n / 64, height: n / 64 },
      params: { ...defaults.params, sweeps: 1000, ...params },
    };
  const node: GridFieldObject = {
    ...scalarObjectDefaults('spins'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: definition,
  };
  const adapter = await createGridAdapter(context, node, 0);
  created.push(adapter);
  const outputs = context.device.createBuffer({ size: 16 * n * n, usage: ['storage', 'copy_src'] });
  owned.push(outputs);
  // The init entry runs on the first advance; take it before the state is written.
  adapter.advance(0, outputs.gpu, 0);
  return {
    adapter,
    /** Whole sweeps (the owed fraction rounds up at 0.05). */
    sweep: (count: number) => adapter.advance((count + 0.2) / definition.params.sweeps, outputs.gpu, 0),
    /** The state's spins or angles, and the sweeps the first node has taken. */
    async state() {
      const words = new Float32Array(await readBuffer(adapter.inspect().current, 8 * n * n));
      return { values: words.filter((_, k) => k % 2 === 0), count: words[1] };
    },
    /** Medium plane `role` (0 initial, 1 temperature, 2 field), written where the medium pass would. */
    plane(role: number, value: number) {
      const { medium, mediumStride } = adapter.inspect();
      context!.device.gpu.queue.writeBuffer(medium, role * mediumStride, new Float32Array(n * n).fill(value));
    },
    fill(value: number) {
      const words = new Float32Array(2 * n * n);
      for (let k = 0; k < n * n; k++) {
        words[2 * k] = value;
      }
      const { current, previous, third } = adapter.inspect();
      [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, words));
    },
  };
}
async function readBuffer(source: GPUBuffer, bytes: number): Promise<ArrayBuffer> {
  const staging = context!.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, bytes);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return staging.read(bytes);
}

test('the kernel follows its CPU twin sweep for sweep on a 4x4 lattice', async () => {
  const params = { temperature: 2.5, field: 0.2, seed: 5 },
    magnet = await lattice('ising', 4, params),
    { values } = await magnet.state(),
    twin = Int8Array.from(values),
    sweeps = 40;
  expect(new Set(twin).size).toBe(2);
  magnet.sweep(sweeps);
  for (let sweep = 0; sweep < sweeps; sweep++) {
    isingSweep(twin, 4, params.temperature, params.field, params.seed, sweep);
  }
  const after = await magnet.state();
  expect(Array.from(after.values)).toEqual(Array.from(twin));
  expect(after.count).toBe(sweeps);
}, 60_000);

test('long runs of the 4x4 kernel have the exact mean energy and magnetization', async () => {
  const params = { temperature: 2.5, field: 0.2 },
    exact = isingEnumerate(4, params.temperature, params.field),
    magnet = await lattice('ising', 4, params);
  let energy = 0,
    magnetization = 0;
  const samples = 500;
  magnet.sweep(100);
  for (let k = 0; k < samples; k++) {
    magnet.sweep(6);
    const { values } = await magnet.state();
    energy += isingEnergy(values, 4, params.field) / 16;
    magnetization += Math.abs(values.reduce((sum, s) => sum + s, 0)) / 16;
  }
  expect(energy / samples).toBeCloseTo(exact.meanEnergy, 1);
  expect(magnetization / samples).toBeCloseTo(exact.meanAbsMagnetization, 1);
}, 120_000);

test('a 256² magnet is ordered below the Curie point and disordered above it', async () => {
  const magnetization = async (temperature: number) => {
    const magnet = await lattice('ising', 256, { temperature });
    magnet.fill(1);
    magnet.sweep(400);
    const { values } = await magnet.state();
    return values.reduce((sum, s) => sum + s, 0) / values.length;
  };
  expect(await magnetization(1.5)).toBeGreaterThan(0.95);
  created.splice(0).forEach((item) => item.dispose());
  expect(Math.abs(await magnetization(3.5))).toBeLessThan(0.1);
}, 120_000);

test('a cold XY lattice has the energy of its spin waves, 2 - T/2 per site', async () => {
  const temperature = 0.1,
    n = 64,
    xy = await lattice('xy', n, { temperature });
  xy.fill(0);
  xy.sweep(500);
  const { values } = await xy.state();
  let energy = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const theta = values[y * n + x];
      energy -=
        Math.cos(theta - values[y * n + ((x + 1) % n)]) + Math.cos(theta - values[((y + 1) % n) * n + x]);
    }
  }
  expect(energy / (n * n)).toBeCloseTo(-2 + temperature / 2, 2);
}, 120_000);

test('the temperature and field planes add to T and h per node', async () => {
  const magnetization = async (plane: number, value: number, params: Record<string, number>) => {
    const magnet = await lattice('ising', 64, params);
    magnet.fill(-1);
    magnet.plane(plane, value);
    magnet.sweep(300);
    const { values } = await magnet.state();
    return values.reduce((sum, s) => sum + s, 0) / values.length;
  };
  // At T 1.5 the magnet holds its spins down; a field of +1.5 turns them up and a temperature raised by 3 melts them.
  expect(await magnetization(2, 0, { temperature: 1.5 })).toBeLessThan(-0.95);
  expect(await magnetization(2, 1.5, { temperature: 1.5 })).toBeGreaterThan(0.95);
  expect(Math.abs(await magnetization(1, 3, { temperature: 1.5 }))).toBeLessThan(0.3);
}, 120_000);
