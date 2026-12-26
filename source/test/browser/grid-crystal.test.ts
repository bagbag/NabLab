// Crystal grids on the real GPU: the pair law's rest distance, the bath's temperature, energy without the bath, and
// six-fold order that appears in the cold and is gone in the heat.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { crystalSigma } from '../../runtime/grid-solvers/crystal';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const owned: { destroy(): void }[] = [],
  created: GridAdapter[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((item) => item.destroy());
  context?.dispose();
  context = undefined;
});

/** A crystal grid with one slice size of 0.005 τ and 1 τ per scene second, so `run` takes reduced time. */
async function crystal(params: Record<string, number>) {
  context ??= await createWebGpuContext();
  const base = defaultGridDefinition('crystal'),
    object = (patch: Record<string, number>): GridFieldObject => ({
      ...scalarObjectDefaults('box'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...base, size: 64, params: { ...base.params, atomSize: 0.0125, pace: 1, ...patch } },
    }),
    plate = await createGridAdapter(context, object(params), 0),
    outputs = context.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 3 * 4,
      usage: ['storage'],
    }),
    sigma = crystalSigma(plate.definition);
  created.push(plate);
  owned.push(outputs);
  plate.advance(0, outputs.gpu, 0);
  return {
    sigma,
    set: (patch: Record<string, number>) => plate.update(object({ ...params, ...patch })),
    run(time: number) {
      for (let left = time; left > 1e-9; left -= 5) {
        plate.advance(Math.min(5, left), outputs.gpu, 0);
      }
    },
    /** Positions in cells and velocities in σ/τ, eight floats an atom. */
    write: (data: Float32Array<ArrayBuffer>) =>
      context!.device.gpu.queue.writeBuffer(plate.inspect().particles!, 0, data),
    async atoms() {
      const source = plate.inspect().particles!,
        staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
        encoder = context!.device.gpu.createCommandEncoder();
      owned.push(staging);
      encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
      context!.device.gpu.queue.submit([encoder.finish()]);
      const data = new Float32Array(await staging.read(source.size));
      return Array.from({ length: data.length / 8 }, (_, i) => ({
        x: data[8 * i] / sigma,
        y: data[8 * i + 1] / sigma,
        vx: data[8 * i + 2],
        vy: data[8 * i + 3],
      }));
    },
  };
}
type Atoms = Awaited<ReturnType<Awaited<ReturnType<typeof crystal>>['atoms']>>;

const kinetic = (atoms: Atoms) =>
  atoms.reduce((sum, { vx, vy }) => sum + (vx * vx + vy * vy) / 2, 0) / atoms.length;
/** Lennard-Jones energy per atom, shifted to zero at the cutoff. */
function potential(atoms: Atoms) {
  const pair = (r: number) => 4 * (r ** -12 - r ** -6);
  let sum = 0;
  atoms.forEach((a, i) =>
    atoms.slice(i + 1).forEach((b) => {
      const r = Math.hypot(a.x - b.x, a.y - b.y);
      sum += r < 2.5 ? pair(r) - pair(2.5) : 0;
    }),
  );
  return sum / atoms.length;
}
/** Mean size of ψ6 over the atoms, fewer than six neighbours counting as six. */
function order(atoms: Atoms) {
  return (
    atoms.reduce((total, a) => {
      let re = 0,
        im = 0,
        n = 0;
      for (const b of atoms) {
        const r = Math.hypot(a.x - b.x, a.y - b.y);
        if (r > 0 && r < 1.5) {
          const angle = 6 * Math.atan2(b.y - a.y, b.x - a.x);
          re += Math.cos(angle);
          im += Math.sin(angle);
          n++;
        }
      }
      return total + Math.hypot(re, im) / Math.max(n, 6);
    }, 0) / atoms.length
  );
}

test('two atoms settle 2^(1/6) atom sizes apart', async () => {
  const pair = await crystal({ count: 2, temperature: 0, exchange: 1 });
  pair.write(
    Float32Array.from([
      30,
      30,
      0,
      0,
      0,
      0,
      0,
      0,
      30 + 1.2 * pair.sigma,
      30 + 0.9 * pair.sigma,
      0,
      0,
      0,
      0,
      0,
      0,
    ]),
  );
  pair.run(60);
  const [a, b] = await pair.atoms();
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 ** (1 / 6), 3);
});

test('the atoms take the set temperature, and follow a change of it', async () => {
  const box = await crystal({ count: 2000, temperature: 0.3, exchange: 1 });
  const measured = async () => {
    let sum = 0;
    for (let k = 0; k < 10; k++) {
      box.run(1);
      sum += kinetic(await box.atoms()) / 10;
    }
    return sum;
  };
  box.run(20);
  expect(Math.abs((await measured()) / 0.3 - 1)).toBeLessThan(0.05);
  box.set({ temperature: 1 });
  box.run(10);
  expect(Math.abs((await measured()) / 1 - 1)).toBeLessThan(0.05);
});

test('with the bath off a crystal keeps its energy over 10 000 slices', async () => {
  const box = await crystal({ count: 800, temperature: 0.4, exchange: 0, start: 1 });
  const energy = async () => {
    const atoms = await box.atoms();
    return kinetic(atoms) + potential(atoms);
  };
  const before = await energy();
  let worst = 0;
  for (let k = 0; k < 10; k++) {
    box.run(5);
    worst = Math.max(worst, Math.abs((await energy()) - before));
  }
  // The kinetic share is about 0.2 of the bond energy; the energy stays within a hundredth of it.
  expect(worst).toBeLessThan(0.01);
});

test('cold atoms spread over the box gather into six-fold order, and heat takes it away', async () => {
  const box = await crystal({ count: 2000, temperature: 0.3 });
  expect(order(await box.atoms())).toBeLessThan(0.1);
  box.run(150);
  const cold = order(await box.atoms());
  box.set({ temperature: 1.5 });
  box.run(30);
  const hot = order(await box.atoms());
  expect(cold).toBeGreaterThan(0.6);
  expect(hot).toBeLessThan(0.3);
});
