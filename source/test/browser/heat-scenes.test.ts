import { expect, test } from 'vite-plus/test';

import { chipLayout } from '../../model/chip-scene';
import { cloakLayout } from '../../model/cloak-scene';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import type { HeatSceneId } from '../../model/heat-scenes';
import { windowLayout, windowResistance } from '../../model/window-scene';
import { FieldSession } from '../../runtime/field-session';

/** Temperatures after some seconds at places in world units from the middle of the grid. */
async function temperatures(
  id: HeatSceneId,
  seconds: number,
  places: readonly (readonly [number, number])[],
): Promise<readonly number[]> {
  const { document: scene, workspace } = createFieldScene(id);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    await session.replace(scene, workspace);
    const commit = await session.advance(seconds);
    const { descriptor } = commit.outputs.find(({ descriptor: { ref } }) => ref.output === 'value')!;
    const result = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: places.map(([x, y]) => [0.5 + x, 0.5 + y] as const),
      },
      commit.generation.document,
    );
    return result.kind === 'samples' ? result.samples.map(({ components }) => components[0]) : [];
  } finally {
    session.dispose();
    canvas.remove();
  }
}

test('fresh food starts raw in a pan that stays hot', async () => {
  const { document: scene, workspace } = createFieldScene('grid-heat-copper-pan');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    // A paused draw waits for its readings.
    await session.replace(scene, { ...workspace, playback: { ...workspace.playback, playing: false } });
    /** The copper pan's middle and the coldest of its butter after some more seconds. */
    const copper = async (seconds: number) => {
      await session.advance(seconds);
      const pan = (await session.draw())!.views[0].pans![1];
      return { metal: pan.middle, butter: Math.min(...pan.butter) };
    };
    await copper(0.1);
    const cooked = await copper(10);
    expect(cooked.metal).toBeGreaterThan(170);
    expect(cooked.butter).toBeGreaterThan(100);
    session.freshFood();
    const fresh = await copper(0.1);
    expect(fresh.metal).toBeGreaterThan(170);
    expect(fresh.butter).toBeLessThan(32);
    expect((await copper(3)).butter).toBeGreaterThan(70);
  } finally {
    session.dispose();
    canvas.remove();
  }
});

test('the copper pan heats evenly to the known profile while the steel one stays cold at its edge', async () => {
  const [middle, ring, between, edge, steelMiddle, steelRing, steelEdge] = await temperatures(
    'grid-heat-copper-pan',
    20,
    [0.84, 0.945, 1.04, 1.13, 0.16, 0.265, 0.45].map((x) => [x - 0.5, 0] as const),
  );
  // Steady heat in a disc that loses it to air at 20: modified Bessel functions from the burner's edge to the rim.
  const share = (temperature: number) => (temperature - 20) / 160;
  expect(ring).toBe(180);
  expect(share(middle)).toBeCloseTo(0.992, 2);
  expect(share(between)).toBeCloseTo(0.938, 2);
  expect(share(edge)).toBeCloseTo(0.915, 2);
  expect(steelRing).toBe(180);
  expect(steelMiddle).toBeLessThan(150);
  expect(steelEdge).toBeLessThan(40);
}, 10_000);

test('the glass facing the room is as cold as its share of the resistance to the winter air', async () => {
  const { inside, glass, gap, outside } = windowResistance;
  const read = await temperatures(
    'grid-heat-double-glazing',
    15,
    windowLayout.windows.map((window) => window.glass),
  );
  const expected = [inside + glass + outside, inside + glass + gap + glass + outside].map(
    (total) => 20 - (30 * inside) / total,
  );
  expect(expected[0]).toBeLessThan(0);
  expect(expected[1]).toBeGreaterThan(8);
  expected.forEach((temperature, k) => expect(Math.abs(read[k] - temperature)).toBeLessThan(0.3));
}, 10_000);

/** A chip's cooler at `load` watts and a fan of `wind` world units a second, once it has settled: its °C, and the heat the air carries out of the picture. */
async function cooler(load: number, wind: number, fins: keyof typeof chipLayout.fins = 'fins-many') {
  const { document: scene, workspace } = createFieldScene('grid-heat-sink-fins');
  const change = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind === 'group'
      ? {
          ...node,
          enabled: node.id in chipLayout.fins ? node.id === fins : node.enabled,
          children: node.children.map(change),
        }
      : node.kind === 'grid'
        ? {
            ...node,
            grid: {
              ...node.grid,
              inputs: {
                ...node.grid.inputs,
                source: { object: 'chip-power', mapping: { power: load, limit: 1000 } },
                fan: { object: 'wind', mapping: { speed: wind, direction: 0 } },
              },
            },
          }
        : node;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    await session.replace({ ...scene, root: change(scene.root) as FieldDocument['root'] }, workspace);
    const cell = 1 / 240;
    // Nodes along the open edges, just inside the thicker air: left, right and top, and which way is out.
    const [side, top, floor] = [222.5, -88.5, 97.5];
    const upright = Array.from({ length: floor - top + 1 }, (_, k) => top + k);
    const across = Array.from({ length: 2 * side + 1 }, (_, k) => k - side);
    const edge = [
      ...upright.map((y) => ({ x: -side, y, out: [-1, 0] })),
      ...upright.map((y) => ({ x: side, y, out: [1, 0] })),
      ...across.map((x) => ({ x, y: top, out: [0, -1] })),
    ];
    const { chip, room } = chipLayout;
    const points = [
      [0.5 + (chip[0] + chip[2]) / 2 + cell / 2, 0.5 + (chip[1] + chip[3]) / 2 + cell / 2] as const,
      ...edge.map(({ x, y }) => [0.5 + x * cell, 0.5 + y * cell] as const),
    ];
    const read = async (commit: Awaited<ReturnType<typeof session.advance>>, output: string) => {
      const { descriptor } = commit.outputs.find(({ descriptor: { ref } }) => ref.output === output)!;
      const result = await session.observe(
        {
          view: 0,
          kind: 'samples',
          // The view follows the velocity and is coloured by the temperature.
          ...(output === 'value' && { source: 'drawn' as const }),
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
      return result.kind === 'samples' ? result.samples.map(({ components }) => components) : [];
    };
    // A reading waits for the GPU. Without one, all the work queues up there and the files beside this one stand still.
    for (let k = 0; k < 40; k++) {
      await read(await session.advance(1), 'velocity');
    }
    const seconds = 12;
    let [warmth, carried] = [0, 0];
    for (let k = 0; k < seconds; k++) {
      const commit = await session.advance(1);
      const [warm, flow] = [await read(commit, 'value'), await read(commit, 'velocity')];
      warmth += warm[0][0];
      edge.forEach(({ out }, i) => {
        const [u, v] = flow[i + 1];
        carried += (u * out[0] + v * out[1]) * (warm[i + 1][0] - room) * cell;
      });
    }
    return { chip: warmth / seconds, watts: carried / seconds / 0.03 };
  } finally {
    session.dispose();
    canvas.remove();
  }
}

test('the air carries off the chip’s heat, twice the load makes it twice as warm, and no fan or crowded fins cool it worse', async () => {
  const [half, full] = [await cooler(50, 0.8), await cooler(100, 0.8)];
  const crowded = await cooler(100, 0.8, 'fins-crowd');
  const still = await cooler(100, 0);
  expect(Math.abs(full.watts - 100)).toBeLessThan(4);
  expect((full.chip - 20) / (half.chip - 20)).toBeGreaterThan(1.85);
  expect((full.chip - 20) / (half.chip - 20)).toBeLessThan(2.05);
  expect(crowded.chip).toBeGreaterThan(full.chip + 10);
  expect(still.chip).toBeGreaterThan(full.chip + 30);
}, 120_000);

test('heat passes a cloaked box as if nothing were there, and bends round a bare one', async () => {
  const { height, edge, ring, bare, cloaked } = cloakLayout;
  const [top, inner] = [-height / 2 + edge, height - 2 * edge];
  // Without boxes the temperature falls evenly from 80 °C at the upper edge to 0 °C at the lower one.
  const even = (y: number) => 80 * (1 - (y - top) / inner);
  const around = (centre: { x: number; y: number }) =>
    Array.from({ length: 16 }, (_, k) => {
      const angle = (k * Math.PI) / 8;
      const reach = ring + 0.015;
      return [centre.x + reach * Math.cos(angle), centre.y + reach * Math.sin(angle)] as const;
    });
  const places = [...around(cloaked), ...around(bare)];
  const read = await temperatures('grid-heat-thermal-cloak', 25, places);
  const off = places.map(([, y], k) => Math.abs(read[k] - even(y)));
  const [hidden, seen] = [Math.max(...off.slice(0, 16)), Math.max(...off.slice(16))];
  expect(hidden).toBeLessThan(1.5);
  expect(seen).toBeGreaterThan(3 * hidden);
}, 10_000);
