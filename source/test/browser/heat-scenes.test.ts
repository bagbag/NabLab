import { expect, test } from 'vite-plus/test';

import { barrierConductivity, chipCell, chipLayout, corePerWatt } from '../../model/chip-scene';
import { cloakLayout } from '../../model/cloak-scene';
import type { FieldDocument } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import type { HeatSceneId } from '../../model/heat-scenes';
import { windowLayout, windowResistance } from '../../model/window-scene';
import { FieldSession } from '../../runtime/field-session';

/** Temperatures after some seconds at places in world units from the middle of the grid. */
async function temperatures(
  id: HeatSceneId,
  seconds: number,
  places: readonly (readonly [number, number])[],
  change: (document: FieldDocument) => FieldDocument = (document) => document,
): Promise<readonly number[]> {
  const { document: scene, workspace } = createFieldScene(id);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  try {
    await session.ready;
    await session.replace(change(scene), workspace);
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

test('a chip warms by its load times the resistance of its heat sink', async () => {
  const { fins, chip, room } = chipLayout;
  // Just above the base in every fin, and the middle of the chip.
  const roots = fins.map(([left, , right, bottom]) => [(left + right) / 2, bottom - chipCell / 2] as const);
  const places = [[0.5 * chipCell, (chip[1] + chip[3]) / 2] as const, ...roots];
  const atLoad = (load: number) => (document: FieldDocument) => {
    const next = structuredClone(document) as unknown as {
      root: { children: { grid?: { inputs: { held: { mapping: { scale: number } } } } }[] };
    };
    next.root.children.find(({ grid }) => grid)!.grid!.inputs.held.mapping.scale = load;
    return next as unknown as FieldDocument;
  };
  const [half, full] = [
    await temperatures('grid-heat-sink-fins', 25, places, atLoad(50)),
    await temperatures('grid-heat-sink-fins', 25, places, atLoad(100)),
  ];
  // Twice the load, twice the rise; the room's 20 °C behind the core make a hundredth of a difference.
  expect((full[0] - room) / (half[0] - room)).toBeCloseTo(2, 1);
  // The power through the barrier leaves through the fins, each a rod with a closed tip (its efficiency tanh(mL) / mL).
  const [diffusivity, cooling] = [0.04, 0.3];
  const through =
    (diffusivity * barrierConductivity * (chip[2] - chip[0]) * (corePerWatt * 100 - full[0])) /
    (2 * chipCell);
  const m = Math.sqrt(cooling / diffusivity);
  const left = fins.reduce((sum, [from, top, to, bottom], k) => {
    const perDegree = (to - from) * Math.sqrt(cooling * diffusivity) * Math.tanh(m * (bottom - top));
    return sum + perDegree * (full[k + 1] - room);
  }, 0);
  expect(left / through).toBeGreaterThan(0.96);
  expect(left / through).toBeLessThan(1.04);
}, 10_000);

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
