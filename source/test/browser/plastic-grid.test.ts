import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { plastic, plasticSheet, plasticShapes, plasticView, type PlasticShape } from '../../model/plastic';
import { nextTurn, tipLoads, tipOf } from '../../model/plastic-crack';
import { hangingWeights } from '../../model/plastic-load';
import { plasticSceneParts } from '../../model/plastic-scene';
import { createViewTransform } from '../../model/view-transform';
import { composeSceneFormat } from '../../runtime/field-compose';
import { createFieldPlastic } from '../../runtime/field-plastic';
import { createPlasticAdapter } from '../../runtime/plastic-grid';
import { compilePlasticSolver, loadPlane } from '../../runtime/plastic-solve';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { plasticRest } from '../plastic-rest';

const { grid: node } = plasticSceneParts('force-lab'),
  { nx, ny } = plasticView,
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

/** A shape that cannot tear and carries no weights, unless `params` say so. */
async function open(shape: PlasticShape, more: Readonly<Record<string, number>> = {}) {
  const params = { tears: 0, weights: 0, ...more };
  const made = await createWebGpuContext();
  context = made;
  const withParams = (next: Readonly<Record<string, number>>): GridFieldObject => ({
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, shape: plasticShapes.indexOf(shape), ...next } },
    }),
    adapter = await createPlasticAdapter(made, withParams(params)),
    [wide, high] = adapter.nodes,
    outputs = made.device.createBuffer({ size: 4 * wide * high, usage: ['storage', 'copy_src'] }).gpu;
  const frames = async (count: number) => {
    for (let k = 0; k < count; k++) {
      adapter.advance(1 / 60, outputs, 0);
      await made.device.gpu.queue.onSubmittedWorkDone();
    }
    // One more, so that what is read of the pull is what it has come to.
    await new Promise((done) => setTimeout(done, 20));
    adapter.advance(0, outputs, 0);
    await new Promise((done) => setTimeout(done, 20));
  };
  return {
    adapter,
    frames,
    use: (next: Readonly<Record<string, number>>) => adapter.update(withParams({ ...params, ...next })),
    /** The hand, in widths from the picture's lower left corner. */
    hand: (x: number, y: number, holds = true) =>
      adapter.poke([{ x, y: 0.5 + ny / nx / 2 - y, amplitude: 0, holds }], world),
    force: () => adapter.plastic!.reading.force,
    /** How far the spot goes for a pull of 1: aside and up for one to the right, then for one up. */
    gives: () => readWords(made, adapter.plastic!.sums, [{ word: 16, count: 4 }]),
    torn: () => !!adapter.plastic!.reading.torn,
    /** Whether no crack has run. */
    async whole() {
      const { depths } = plasticSheet(shape),
        got = await readWords(made, adapter.plastic!.depths, [{ word: 0, count: depths.length }]);
      return got.every((depth, k) => depth === depths[k]);
    },
    /** Frames until something has happened. */
    async until(done: () => boolean, most: number) {
      for (let k = 0; k < most && !done(); k += 4) {
        await frames(4);
      }
      return done();
    },
    /** How far the plastic at a place has moved, in widths. */
    async moved(x: number, y: number) {
      const i = Math.round(y * nx) * (nx + 1) + Math.round(x * nx),
        [shift, pull] = await Promise.all([
          readWords(made, adapter.plastic!.shift, [{ word: 4 * i, count: 4 }]),
          readWords(made, adapter.plastic!.sums, [{ word: 30, count: 2 }]),
        ]);
      return [(shift[0] * pull[0] + shift[2] * pull[1]) / nx, (shift[1] * pull[0] + shift[3] * pull[1]) / nx];
    },
    /** N/mm² between the greatest and the least pull. */
    async stress(x: number, y: number) {
      const at = Math.round((ny / nx - y) * wide) * wide + Math.round(x * wide);
      return (await readWords(made, outputs, [{ word: at, count: 1 }]))[0];
    },
  };
}

test('the held spot stays under the hand, and swings back to rest', async () => {
  const lab = await open('hook', { weights: 1 }),
    [x, y] = [0.52, 0.18];
  await lab.frames(90);
  expect(lab.force()).toBeCloseTo(0.05 * 9.81, 1);
  expect(lab.adapter.plastic!.reading.spare).toBe(5);
  // A hand takes the weight off.
  lab.hand(x, y);
  await lab.frames(6);
  expect(lab.force()).toBeLessThan(0.05);
  lab.hand(x + 0.01, y - 0.02);
  await lab.frames(1);
  const [right, up] = await lab.moved(x, y);
  expect(right).toBeCloseTo(0.01, 3);
  expect(up).toBeCloseTo(-0.02, 3);
  const force = lab.force();
  expect(force).toBeGreaterThan(1);
  // Twice the thickness takes twice the force for the same way.
  lab.use({ thickness: 2 * node.grid.params.thickness });
  await lab.frames(1);
  expect(lab.force() / force).toBeCloseTo(2, 2);
  lab.use({ weights: 0 });
  lab.hand(x, y, false);
  await lab.frames(70);
  expect(lab.force()).toBe(0);
  expect(Math.hypot(...(await lab.moved(x, y)))).toBe(0);
  // It hangs there again once the hand has let go.
  lab.hand(x, y);
  await lab.frames(6);
  lab.use({ weights: 1 });
  lab.hand(x, y, false);
  await lab.frames(150);
  expect(lab.force()).toBeCloseTo(0.05 * 9.81, 1);
});

test('the hand stops where the plastic no longer goes up in step', async () => {
  const lab = await open('hook');
  lab.hand(0.52, 0.18);
  await lab.frames(6);
  lab.hand(0.52, -0.22);
  await lab.frames(1);
  expect(lab.adapter.plastic!.reading.most).toBe(true);
  const most = lab.force();
  lab.hand(0.52, -0.32);
  await lab.frames(1);
  expect(lab.force() / most).toBeCloseTo(1, 2);
});

test('gears push with the flank that touches and let go of the other', async () => {
  const lab = await open('gears'),
    spot = [0.85, 0.44] as const,
    // In the root of the tooth of the left gear that lies between two of the right one.
    root = [0.455, 0.375] as const;
  for (const way of [1, -1]) {
    lab.hand(...spot);
    await lab.frames(2);
    lab.hand(spot[0], spot[1] + 0.008 * way);
    await lab.frames(8);
    const [right, up] = await lab.moved(...spot);
    expect(Math.hypot(right, up - 0.008 * way)).toBeLessThan(0.001);
    expect(await lab.stress(...root)).toBeGreaterThan(0.01);
    lab.hand(...spot, false);
    await lab.frames(60);
  }
});

test('a pressed disc carries the known load in its middle, and is not pulled', async () => {
  const lab = await open('disc');
  lab.hand(0.5, 0.65);
  await lab.frames(6);
  lab.hand(0.53, 0.63);
  await lab.frames(1);
  const { thickness } = node.grid.params,
    across = 2 * 0.232 * plasticView.width,
    middle = await lab.stress(0.5, 0.365),
    // The force is read back a moment after its frame.
    known = (8 * lab.force()) / (Math.PI * across * thickness);
  expect(lab.force()).toBeGreaterThan(1);
  expect(middle / known).toBeGreaterThan(0.95);
  expect(middle / known).toBeLessThan(1.05);
  lab.hand(0.5, 0.7);
  await lab.frames(1);
  expect(lab.force()).toBe(0);
});

test('the load at the tip of the crack is what the model says', { timeout: 60000 }, async () => {
  const made = await createWebGpuContext();
  context = made;
  const { cells, crack } = plasticSheet('crack'),
    solver = (await compilePlasticSolver(made, nx, ny, plastic.poisson))(),
    model = plasticRest(nx, ny, plastic.poisson),
    { gpu } = made.device,
    rounds = 28;
  model.cells.set(cells);
  // The upper grip is pulled aside and up.
  for (let i = 400; i < 624; i++) {
    const k = 4 * (Math.round(0.65 * nx) * (nx + 1) + i);
    model.load[k] = model.load[k + 3] = 1 / 224;
  }
  gpu.queue.writeBuffer(solver.cells, 0, cells);
  gpu.queue.writeBuffer(solver.outer, 16 * loadPlane * solver.nodes, new Float32Array(model.load));
  const encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  solver.setup(pass);
  solver.resume(pass);
  model.setup();
  model.resume();
  for (let k = 0; k < rounds; k++) {
    solver.round(pass);
    model.round();
  }
  pass.end();
  made.submit(encoder);
  const shift = await readWords(made, solver.outer, [{ word: 0, count: 4 * solver.nodes }]);
  solver.dispose();
  const [chip, known] = [shift, model.shift].map((values) =>
    tipLoads({ values, x: 0, y: 0, wide: nx + 1 }, cells, nx, tipOf(crack!), 0, plastic.poisson),
  );
  for (const way of [0, 1]) {
    expect(nextTurn(chip[way]).load / nextTurn(known[way]).load).toBeCloseTo(1, 2);
    expect(nextTurn(chip[way]).turn).toBeCloseTo(nextTurn(known[way]).turn, 2);
  }
});

test('nothing tears at the pull that waits', { timeout: 60000 }, async () => {
  for (const shape of plasticShapes.filter((name) => plasticSheet(name).start.share !== 'weights')) {
    const lab = await open(shape, { tears: 1 }),
      { x, y, way } = plasticSheet(shape).start,
      length = Math.hypot(...way);
    await lab.frames(8);
    const waits = lab.force();
    expect(waits).toBeGreaterThan(0.1);
    lab.hand(x, y);
    await lab.frames(6);
    for (let k = 1; k < 80 && lab.force() < waits; k++) {
      lab.hand(x + (0.001 * k * way[0]) / length, y + (0.001 * k * way[1]) / length);
      await lab.frames(1);
    }
    await lab.frames(10);
    expect(lab.force()).toBeGreaterThan(0.99 * waits);
    expect(await lab.whole()).toBe(true);
    lab.adapter.dispose();
    context!.dispose();
    context = undefined;
  }
});

test(
  'a crack that is pulled gently runs on, waits, and leaves a true rest state',
  { timeout: 60000 },
  async () => {
    const lab = await open('crack', { tears: 1 });
    lab.hand(0.45, 0.65);
    await lab.frames(6);
    lab.hand(0.45, 0.659);
    await lab.frames(600);
    expect(await lab.whole()).toBe(false);
    expect(lab.torn()).toBe(false);
    // At rest a pull to the right lifts the spot as far as the same pull up moves it to the right.
    const [right, across, back, up] = await lab.gives();
    expect(Math.abs(across - back) / Math.sqrt(right * up)).toBeLessThan(0.01);
    const waits = lab.force();
    await lab.frames(60);
    expect(lab.force()).toBeCloseTo(waits, 3);
  },
);

test('a hook that is pulled too hard tears in two, falls, and is whole again after a restart', async () => {
  const lab = await open('hook', { tears: 1, weights: 1 }),
    [x, y] = [0.52, 0.18];
  lab.hand(x, y);
  await lab.frames(6);
  lab.hand(x, y - 0.06);
  expect(await lab.until(lab.torn, 400)).toBe(true);
  await lab.frames(60);
  // The lower part is in the hand, and the shank hangs at rest.
  const [right, up] = await lab.moved(x, y);
  expect(right).toBeCloseTo(0, 3);
  expect(up).toBeCloseTo(-0.06, 3);
  expect(Math.hypot(...(await lab.moved(0.5, 0.52)))).toBe(0);
  expect(lab.force()).toBe(0);
  lab.hand(x, y, false);
  await lab.frames(120);
  // It lies on the bench, below the picture's lower edge.
  const { piece } = lab.adapter.plastic!;
  expect(piece!.y).toBeLessThan(piece!.from.y - 100);
  expect(piece!.y).toBeGreaterThan(hangingWeights.bench);
  // Only the shank is left to be held, and a hold clears the bench.
  lab.hand(0.5, 0.52);
  await lab.frames(8);
  expect(lab.torn()).toBe(false);
  expect(lab.force()).toBe(0);
  lab.adapter.restart(0);
  await lab.frames(40);
  expect(lab.force()).toBeGreaterThan(0.3);
  expect(await lab.whole()).toBe(true);
});

test(
  'weights that the hook bears hang there, and one more tears it through',
  { timeout: 60000 },
  async () => {
    const lab = await open('hook', { tears: 1, weights: 2 });
    await lab.frames(180);
    expect(lab.force()).toBeCloseTo(0.1 * 9.81, 1);
    expect(await lab.whole()).toBe(true);
    lab.use({ weights: 3 });
    // No hand: only the third weight, which nothing takes back once a crack runs.
    expect(await lab.until(lab.torn, 600)).toBe(true);
    await lab.frames(120);
    const { piece, weights, reading } = lab.adapter.plastic!;
    expect(reading.torn).toBe('weights');
    // Both lie on the bench, below the picture's lower edge.
    expect(piece!.y).toBeLessThan(piece!.from.y - 150);
    expect(piece!.y).toBeGreaterThan(hangingWeights.bench);
    expect(weights!.hangs).toBe(false);
    expect(weights!.y).toBeCloseTo(hangingWeights.bench + hangingWeights.hanger.foot, -1);
    expect(weights!.blow.hard).toBeGreaterThan(0.3);
    expect(reading.spare).toBeUndefined();
    expect(lab.force()).toBe(0);
    // Another thickness is another hook, which bears them.
    lab.use({ weights: 3, thickness: 6 });
    await lab.frames(180);
    expect(lab.torn()).toBe(false);
    expect(lab.force()).toBeCloseTo(0.15 * 9.81, 1);
    expect(await lab.whole()).toBe(true);
    // Shaved down under its load it tears.
    lab.use({ weights: 3, thickness: 4 });
    expect(await lab.until(lab.torn, 600)).toBe(true);
  },
);

test('the picture is drawn in its workshop and alone', async () => {
  const made = await createWebGpuContext();
  context = made;
  const adapter = await createPlasticAdapter(made, node),
    [wide, high] = adapter.nodes,
    outputs = made.device.createBuffer({ size: 4 * wide * high, usage: ['storage', 'copy_src'] }).gpu,
    art = await createFieldPlastic(made),
    { gpu } = made.device,
    raster = { cssWidth: 256, cssHeight: 144, width: 256, height: 144 },
    // GPUTextureUsage.RENDER_ATTACHMENT | COPY_SRC.
    target = gpu.createTexture({
      size: [raster.width, raster.height],
      format: composeSceneFormat,
      usage: 0x10 | 0x01,
    });
  adapter.advance(1 / 60, outputs, 0);
  const middle = async (room: boolean) => {
    const encoder = gpu.createCommandEncoder(),
      bytes = gpu.createBuffer({ size: 2048 * raster.height, usage: 0x01 | 0x08 });
    art.prepare(
      encoder,
      {
        ...adapter.plastic!,
        origin: { x: 0, y: 0.125 },
        column: { x: 1 / wide, y: 0 },
        row: { x: 0, y: 1 / wide },
        nodes: adapter.nodes,
        filters: true,
        room,
      },
      createViewTransform({ x: 0.43, y: 0.589, zoom: 1.13 }, raster),
    );
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
    });
    art.draw(pass);
    pass.end();
    encoder.copyTextureToBuffer({ texture: target }, { buffer: bytes, bytesPerRow: 2048 }, [
      raster.width,
      raster.height,
    ]);
    made.submit(encoder);
    await bytes.mapAsync(1);
    const halves = new Uint16Array(bytes.getMappedRange().slice(0));
    bytes.destroy();
    /** How bright a pixel is, red to blue. */
    return (x: number, y: number) =>
      [...halves.subarray(1024 * y + 4 * x, 1024 * y + 4 * x + 3)].map(
        // Half floats: light is never below 0.
        (half) => 2 ** ((half >> 10) - 25) * (1024 + (half & 1023)),
      );
  };
  const room = await middle(true),
    alone = await middle(false);
  // The bench is warm wood, and alone there is only the dark filter.
  const [red, , blue] = room(230, 142);
  expect(red).toBeGreaterThan(1.5 * blue);
  expect(Math.max(...alone(230, 142))).toBeLessThan(0.02);
  // The filters stay dark in both.
  expect(Math.max(...room(100, 60))).toBeLessThan(0.05);
  art.dispose();
  adapter.dispose();
});
