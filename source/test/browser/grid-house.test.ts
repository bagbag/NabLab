import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultGridDefinition, gridOutputBlockWords } from '../../model/grid-field';
import { houseCelsius, houseLayout, houseScene } from '../../model/house-scene';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext } from '../../runtime/webgpu-context';

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((done) => done()));

/**
 * One tall room of 4.5 m × 7 m whose walls hold its air close to 20 °C, with a slot of 0.5 m low in its left wall and one 3.5 m
 * higher in its right wall, in air of `outside` °C. `flows` reads what comes in low and goes out high, in m²/s, and the
 * mean stale share indoors.
 */
async function tallRoom(outside: number, open = true) {
  const context = await createWebGpuContext();
  cleanup.push(() => context.dispose());
  const [size, nx, ny] = [320, 640, 384],
    cell = 10 / size,
    base = defaultGridDefinition('house');
  const grid = await createGridAdapter(
    context,
    {
      ...scalarObjectDefaults('house'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...base,
        size,
        extent: { width: 2, height: 1.2 },
        params: { ...base.params, outside, warming: 1, buoyancy: (9.81 * houseCelsius.perUnit) / 293 / 10 },
        inputs: { indoors: { object: 'indoors', mapping: { mixing: 1 } } },
      },
    },
    0,
  );
  cleanup.push(() => grid.dispose());
  const words = gridOutputBlockWords(grid.definition, nx * ny);
  const out = context.device.createBuffer({ size: words * 4, usage: ['storage', 'copy_src'] });
  grid.advance(0, out.gpu, 0);
  const { medium, mediumStride, current, meanSquare } = grid.inspect(),
    { queue } = context.device.gpu;
  // In metres from the left and from the ground.
  const paint = (plane: Float32Array, [left, right, low, high]: readonly number[], value: number) => {
    for (let j = Math.round((12 - high) / cell); j < Math.round((12 - low) / cell); j++) {
      plane.fill(value, j * nx + Math.round(left / cell), j * nx + Math.round(right / cell));
    }
    return plane;
  };
  const plane = () => new Float32Array(nx * ny);
  const walls = plane();
  for (const wall of [
    [4.5, 4.75, 0, 7.25],
    [9.25, 9.5, 0, 7.25],
    [4.5, 9.5, 7, 7.25],
  ]) {
    paint(walls, wall, 1);
  }
  if (open) {
    paint(walls, [4.5, 4.75, 0.75, 1.25], 0);
    paint(walls, [9.25, 9.5, 4.25, 4.75], 0);
  }
  const room = [4.75, 9.25, 0, 7],
    inside = paint(plane(), room, 1),
    stale = new Float32Array(5 * nx * ny),
    air = new Float32Array(4 * nx * ny);
  stale.set(inside, nx * ny);
  stale.set(inside, 3 * nx * ny);
  inside.forEach((held, k) => {
    air[4 * k + 2] = held || walls[k] ? 0 : (outside - houseCelsius.zero) / houseCelsius.perUnit;
  });
  queue.writeBuffer(medium, 0, walls);
  queue.writeBuffer(medium, 3 * mediumStride, paint(plane().fill(1), [4.5, 9.5, 0, 7.25], 0));
  queue.writeBuffer(current, 0, air);
  queue.writeBuffer(meanSquare, 0, stale);
  const flows = async (seconds: number) => {
    grid.advance(seconds, out.gpu, 0);
    const read = context.device.createBuffer({ size: words * 4, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(out.gpu, 0, read.gpu, 0, words * 4);
    queue.submit([encoder.finish()]);
    const planes = new Float32Array(await read.read(words * 4));
    read.destroy();
    const across = (x: number, low: number) => {
      let sum = 0;
      for (let up = low + cell / 2; up < low + 0.5; up += cell) {
        sum += planes[2 * (Math.floor((12 - up) / cell) * nx + Math.round(x / cell))] * 10 * cell;
      }
      return sum;
    };
    let left = 0,
      nodes = 0;
    inside.forEach((held, k) => {
      left += held * planes[3 * nx * ny + k];
      nodes += held;
    });
    return { low: across(4.625, 0.75), high: across(9.375, 4.25), stale: left / nodes };
  };
  return { flows, context };
}

test('a warm house draws air in low and lets it out high as fast as the stack rule says, and turns round in the heat', async () => {
  // Q = 0.6 · A · √(2 g H ΔT/T) for one opening, over √2 for two alike in a row; 20 K over 3.5 m.
  const rule = 0.6 * 0.5 * Math.sqrt((9.81 * 3.5 * 20) / 293);
  const mean = async (outside: number) => {
    const { flows } = await tallRoom(outside);
    await flows(8);
    const read: Awaited<ReturnType<typeof flows>>[] = [];
    for (let k = 0; k < 12; k++) {
      read.push(await flows(0.5));
    }
    const of = (key: 'low' | 'high') => read.reduce((sum, flow) => sum + flow[key], 0) / read.length;
    return { low: of('low'), high: of('high'), stale: read.at(-1)!.stale };
  };
  const cold = await mean(0);
  expect(cold.low / rule).toBeGreaterThan(0.8);
  expect(cold.low / rule).toBeLessThan(1.2);
  expect(Math.abs(cold.high / cold.low - 1)).toBeLessThan(0.03);
  expect(cold.stale).toBeLessThan(0.95);
  const hot = await mean(40);
  expect(hot.low / rule).toBeLessThan(-0.8);
  expect(hot.high / rule).toBeLessThan(-0.8);
}, 90_000);

test('a shut house keeps its air', async () => {
  const { flows, context } = await tallRoom(0, false);
  const { low, high, stale } = await flows(10);
  expect(Math.abs(low) + Math.abs(high)).toBeLessThan(1e-3);
  expect(stale).toBeGreaterThan(0.999);
  expect(context.failure).toBeUndefined();
});

/** The scene's own house, shut, in air of `outside` °C with `moisture` g/kg indoors; reads the water in air and films. */
async function dampHouse(outside: number, moisture: number) {
  const context = await createWebGpuContext();
  cleanup.push(() => context.dispose());
  const { grid: node } = houseScene();
  if (node.kind !== 'grid') {
    throw Error('The house has no grid');
  }
  const grid = await createGridAdapter(
    context,
    { ...node, grid: { ...node.grid, params: { ...node.grid.params, outside, humidity: 0 } } },
    0,
  );
  cleanup.push(() => grid.dispose());
  const [nx, ny] = [640, 384],
    count = nx * ny,
    words = gridOutputBlockWords(grid.definition, count),
    out = context.device.createBuffer({ size: words * 4, usage: ['storage', 'copy_src'] });
  grid.advance(0, out.gpu, 0);
  const { medium, mediumStride, meanSquare } = grid.inspect(),
    { queue } = context.device.gpu,
    { air } = houseLayout;
  // One room round the living-room window, walls everywhere else.
  const walls = new Float32Array(count).fill(1),
    outdoors = new Float32Array(count),
    carried = new Float32Array(5 * count);
  const room: number[] = [];
  const at = (x: number, up: number) =>
    Math.floor((air.top - up) * 32) * nx + Math.floor((x - air.left) * 32);
  for (let up = 1 / 64; up < 2.5; up += 1 / 32) {
    for (let x = 0.25 + 1 / 64; x < 4.5; x += 1 / 32) {
      const node = at(x, up);
      room.push(node);
      walls[node] = 0;
      carried[2 * count + node] = carried[4 * count + node] = moisture;
    }
  }
  queue.writeBuffer(medium, 0, walls);
  queue.writeBuffer(medium, 3 * mediumStride, outdoors);
  queue.writeBuffer(meanSquare, 0, carried);
  const pane: number[] = [];
  for (let up = 1 + 1 / 64; up < 2.25; up += 1 / 32) {
    pane.push(at(0.25 - 1 / 64, up));
  }
  const after = async (seconds: number) => {
    grid.advance(seconds, out.gpu, 0);
    const read = context.device.createBuffer({ size: words * 4, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(out.gpu, 0, read.gpu, 0, words * 4);
    queue.submit([encoder.finish()]);
    const planes = new Float32Array(await read.read(words * 4));
    read.destroy();
    const sum = (nodes: readonly number[]) =>
      nodes.reduce((total, node) => total + planes[5 * count + node], 0);
    return { air: sum(room), film: sum(pane), full: room.length * moisture };
  };
  /** Other air in the room, with `left` g/kg, and what lies on the pane as it was. */
  const exchange = (left: number, film: number) => {
    for (const node of room) {
      carried[2 * count + node] = carried[4 * count + node] = left;
    }
    for (const node of pane) {
      carried[2 * count + node] = carried[4 * count + node] = film / pane.length;
    }
    queue.writeBuffer(meanSquare, 0, carried);
  };
  return { after, exchange };
}

test('a shut room keeps its water, in its air or on a pane colder than the dew point', async () => {
  // At 7 g/kg the dew point is 9 °C. The pane is at 20 °C − 37 % of the way to the outside.
  const mild = await (await dampHouse(10, 7)).after(8);
  expect(mild.film).toBe(0);
  expect(mild.air / mild.full).toBeCloseTo(1, 3);
  const { after, exchange } = await dampHouse(-20, 7);
  const cold = await after(8);
  expect(cold.film / cold.full).toBeGreaterThan(0.002);
  expect((cold.full - cold.air) / cold.film).toBeCloseTo(1, 2);
  // Dry air takes the water back.
  exchange(1, cold.film);
  const aired = await after(20);
  expect(aired.film / cold.film).toBeLessThan(0.05);
  expect(aired.air).toBeGreaterThan((aired.full / 7) * 1 + 0.98 * cold.film);
}, 30_000);

test('a click opens the window and the room’s air turns fresh, and only there', async () => {
  await page.viewport(1440, 900);
  const host = document.createElement('div');
  document.body.append(host);
  const { controller, dispose } = mountMainExplorer(host, initialMainRecipe('house-airing'));
  cleanup.push(() => {
    dispose();
    host.remove();
  });
  await controller.ready;
  const fresh = () =>
    host.querySelector('canvas[data-house]')?.getAttribute('data-house')?.split(' ').map(Number) ?? [];
  await expect.poll(fresh, { timeout: 20_000 }).toEqual([0, 0, 0, 0]);
  await page.getByRole('button', { name: 'Open: Living-room window', exact: true }).click();
  await expect.poll(() => fresh()[0], { timeout: 40_000 }).toBeGreaterThan(5);
  expect(fresh().slice(1)).toEqual([0, 0, 0]);
  await expect
    .element(page.getByRole('button', { name: 'Shut: Living-room window', exact: true }))
    .toBeInTheDocument();
  // Behind shut windows the ventilation unit freshens the rooms that it blows into, and only those at first.
  await page.getByRole('button', { name: 'Ventilation unit', exact: true }).click();
  await expect.poll(() => fresh()[0], { timeout: 20_000 }).toBeLessThan(2);
  await expect.poll(() => Math.min(fresh()[0], fresh()[2]), { timeout: 40_000 }).toBeGreaterThan(5);
  expect([fresh()[1], fresh()[3]]).toEqual([0, 0]);
}, 90_000);
