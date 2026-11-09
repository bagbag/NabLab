import { afterEach, expect, test } from 'vite-plus/test';

import { fieldRefKey } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import type { FieldSession } from '../../runtime/field-session';
import { TrackedSession, observeSamples } from '../fixtures/observe';
import { orbitalReference } from '../fixtures/orbital-reference';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const density = { object: 'bond-density', kind: 'scalar', output: 'value' } as const;
const middle: readonly [number, number] = [0.5, 0.5],
  nucleus: readonly [number, number] = [0.35, 0.5];

async function open(id: 'orbital-bonding' | 'orbital-antibonding') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const scene = createFieldScene(id);
  const first = await session.replace(scene.document, scene.workspace, false);
  const lattice = first.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(density))!
    .descriptor.lattice;
  return async (points: readonly (readonly [number, number])[]) =>
    (await observeSamples(session, density, lattice.id, points)).samples.map(
      (sample) => sample.components[0],
    );
}

test('Bonding piles charge between the nuclei, above either orbital alone', async () => {
  const read = await open('orbital-bonding');
  const [mid] = await read([middle]);
  // One 1s orbital 0.75 a0 (0.15 world at 5 a0 per unit) from its nucleus.
  const [alone] = orbitalReference([0.75, 0, 0], [1, 0, 0]);
  expect(mid).toBeGreaterThan(alone ** 2);
  expect(mid).toBeCloseTo(4 * alone ** 2, 2);
});

test('Antibonding opens a node between the nuclei, and dragging a nucleus moves it', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const scene = createFieldScene('orbital-antibonding');
  const first = await session.replace(scene.document, scene.workspace, false);
  const lattice = first.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(density))!
    .descriptor.lattice;
  const read = async (point: readonly [number, number]) =>
    (await observeSamples(session, density, lattice.id, [point])).samples[0].components[0];
  const peak = await read(nucleus);
  expect(peak).toBeGreaterThan(0.1);
  expect(await read(middle)).toBeLessThan(1e-3 * peak);

  // The drag is a frame patch on the nucleus, as for any object.
  await session.edit([{ kind: 'patch-spatial-transform', target: 'bond-b', patch: { frame: { x: 0.8 } } }]);
  expect(await read(middle)).toBeGreaterThan(0.01 * peak);
  expect(await read([0.575, 0.5])).toBeLessThan(1e-3 * peak);
});
