// The Light grid's adapter on the real GPU: colours leave a prism where Snell's law sends them, blue further than red;
// nothing grows in a closed box of the strongest glass; and light settles after the glass moves as if it had always
// stood there.
import { afterEach, expect, test } from 'vite-plus/test';

import { shapeDistance } from '../../fields/shape-field';
import type { GridFieldObject } from '../../model/field-document';
import {
  defaultGridDefinition,
  gridLattice,
  gridOutputPlane,
  type GridDefinition,
} from '../../model/grid-field';
import { glassIndex, lightTones, strongestGlass } from '../../model/light';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter, type GridMedium } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const owned: { destroy(): void }[] = [];
afterEach(() => {
  owned.splice(0).forEach((item) => item.destroy());
  context?.dispose();
  context = undefined;
});

const degrees = Math.PI / 180;
async function lightGrid(patch: Partial<GridDefinition>, params: Record<string, number> = {}) {
  context ??= await createWebGpuContext();
  const defaults = defaultGridDefinition('light');
  const node: GridFieldObject = {
    ...scalarObjectDefaults('light'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaults, size: 640, ...patch, params: { ...defaults.params, ...params } },
  };
  const adapter = await createGridAdapter(context, node, 0),
    { nx, ny, i0, j0, h } = gridLattice(node.grid, node.frame),
    outputs = context.device.createBuffer({ size: nx * ny * 20, usage: ['storage', 'copy_src'] });
  owned.push({ destroy: () => adapter.dispose() }, outputs);
  return {
    adapter,
    nx,
    ny,
    /** Fills a role's plane, the glass unless told otherwise, from a depth in world units at each state node's world position. */
    glass(depth: (x: number, y: number) => number, role = 0) {
      const [columns, rows] = adapter.nodes,
        plane = Float32Array.from({ length: columns * rows }, (_, k) => {
          const x = (i0 - adapter.band + (k % columns)) * h,
            y = (j0 - adapter.band + Math.floor(k / columns)) * h;
          return Math.min(1, Math.max(0, depth(x, y) / h + 0.5));
        });
      context!.device.gpu.queue.writeBuffer(adapter.inspect().medium, role * plane.byteLength, plane);
    },
    /** Frame by frame, so that tests running beside this one get their share of the GPU. */
    async run(seconds: number, lamp?: GridMedium['lamp']) {
      let slices = 0;
      for (let left = seconds; left > 0; left -= 1 / 30) {
        slices += adapter.advance(Math.min(left, 1 / 30), outputs.gpu, 0, {
          roles: [undefined, undefined],
          params: new Uint32Array(1),
          inputs: undefined,
          world: node.frame,
          ...(lamp && { lamp }),
        });
        await context!.device.gpu.queue.onSubmittedWorkDone();
      }
      return slices;
    },
    /** The published brightness, and its value at a world position. */
    async light() {
      const { word } = gridOutputPlane(node.grid, nx * ny, 'density');
      const all = new Float32Array(await outputs.read(nx * ny * 20)),
        plane = all.slice(word, word + nx * ny);
      return {
        plane,
        at: (x: number, y: number) => plane[(Math.round(y / h) - j0) * nx + Math.round(x / h) - i0] ?? 0,
      };
    },
  };
}
async function current(adapter: GridAdapter): Promise<Float32Array> {
  const source = adapter.inspect().current,
    staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(source.size));
}

const material = { index: 1.55, dispersion: 1 },
  apex = 46 * degrees,
  prism = { x: 0.28, y: 0.3, size: 0.25 },
  lampAt = { x: -0.28, y: 0.44, size: 0.15, rotation: -17 * degrees },
  extent = { width: 1.8, height: 1.4 };
const prismDepth = (x: number, y: number, left = prism.x) =>
  prism.size *
  shapeDistance('triangle', 2 * Math.tan(apex / 2), (x - left) / prism.size, (y - prism.y) / prism.size);
const bound = { glass: { object: 'prism', mapping: material } };

test('each colour leaves the prism within 0.4 degrees of its Snell direction, blue furthest', async () => {
  const measured: number[] = [];
  for (const tone of [lightTones[1], lightTones[5], lightTones[9]]) {
    const scene = await lightGrid({ extent, inputs: bound }, { color: tone.nm, spread: 0 });
    scene.glass(prismDepth);
    await scene.run(2.4, lampAt);
    const light = await scene.light();
    // Snell at both faces; angles from the way right, positive downwards.
    const n = glassIndex(material, tone.nm),
      entry = Math.asin(Math.sin(lampAt.rotation - apex / 2) / n) + apex / 2,
      snell = Math.asin(n * Math.sin(entry + apex / 2)) - apex / 2;
    // The beam's middle at two distances from the exit face.
    const middle = (distance: number) => {
      let sum = 0,
        x = 0,
        y = 0;
      for (let angle = snell - 0.25; angle < snell + 0.25; angle += 0.001) {
        const px = prism.x + 0.106 + distance * Math.cos(angle),
          py = prism.y + distance * Math.sin(angle),
          weight = light.at(px, py) ** 2;
        sum += weight;
        x += weight * px;
        y += weight * py;
      }
      return { x: x / sum, y: y / sum };
    };
    const near = middle(0.45),
      far = middle(0.85),
      angle = Math.atan2(far.y - near.y, far.x - near.x) / degrees;
    console.log(`${Math.round(tone.nm)} nm: Snell ${(snell / degrees).toFixed(2)}, wave ${angle.toFixed(2)}`);
    expect(Math.abs(angle - snell / degrees)).toBeLessThan(0.4);
    measured.push(angle);
  }
  const [red, green, blue] = measured;
  expect(green).toBeGreaterThan(red + 2);
  expect(blue).toBeGreaterThan(green + 5);
}, 60_000);

test('light settles behind moved glass as if it had always stood there', async () => {
  const still = await lightGrid({ extent, inputs: bound }),
    moved = await lightGrid({ extent, inputs: bound });
  still.glass(prismDepth);
  await still.run(3, lampAt);
  moved.glass((x, y) => prismDepth(x, y, prism.x - 0.05));
  await moved.run(1.9, lampAt);
  // Dragged over a few frames.
  for (let step = 1; step <= 6; step++) {
    moved.glass((x, y) => prismDepth(x, y, prism.x - 0.05 + (0.05 * step) / 6));
    await moved.run(1 / 60, lampAt);
  }
  const compare = async () => {
    const [a, b] = [(await still.light()).plane, (await moved.light()).plane];
    let difference = 0,
      total = 0;
    a.forEach((value, k) => {
      difference += (value - b[k]) ** 2;
      total += value ** 2;
    });
    return Math.sqrt(difference / total);
  };
  const course = [await compare()];
  for (let step = 0; step < 6; step++) {
    await moved.run(1 / 3, lampAt);
    course.push(await compare());
  }
  console.log(`After the move, every 1/3 s: ${course.map((value) => value.toFixed(4)).join(' ')}`);
  expect(course[0]).toBeGreaterThan(0.1);
  expect(course.at(-1)).toBeLessThan(0.05);
}, 60_000);

test('a bound mirror stops the light and sends it back', async () => {
  const scene = await lightGrid({ extent, size: 384, inputs: { mirrors: { object: 'wall', mapping: {} } } });
  scene.glass((x) => (Math.abs(x - 0.5) < 0.01 ? 1 : -1), 1);
  await scene.run(2, { x: -0.1, y: 0.5, size: 0.2, rotation: 0 });
  const light = await scene.light();
  expect(light.at(0.8, 0.5)).toBeLessThan(0.01);
  // A standing wave: the light there and back.
  expect(light.at(0.35, 0.5)).toBeGreaterThan(1);
}, 60_000);

test('nothing grows in a closed box of the strongest glass', async () => {
  const scene = await lightGrid(
      {
        size: 128,
        edges: 'reflect',
        timeStep: 0.99,
        inputs: { glass: { object: 'block', mapping: strongestGlass } },
      },
      { wavelength: 0.1 },
    ),
    { adapter } = scene;
  scene.glass((x) => (x > 0.5 ? 1 : -1));
  const start = Float32Array.from({ length: scene.nx * scene.ny }, () => Math.random() - 0.5);
  const { current: now, previous } = adapter.inspect();
  context!.device.gpu.queue.writeBuffer(now, 0, start);
  context!.device.gpu.queue.writeBuffer(previous, 0, start);
  const strength = (values: Float32Array) => values.reduce((sum, value) => sum + value * value, 0);
  const slices = await scene.run(30);
  expect(slices).toBeGreaterThan(10_000);
  const end = strength(await current(adapter));
  console.log(`${slices} slices: strength ${strength(start).toFixed(0)} to ${end.toFixed(0)}`);
  expect(adapter.halted).toBe(false);
  expect(end).toBeLessThan(1.2 * strength(start));
}, 60_000);
