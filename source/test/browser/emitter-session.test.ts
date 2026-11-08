import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import type { Complex, EmitterProducer } from '../../model/complex-field';
import { emitterField } from '../../model/emitter';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import type { FieldSession } from '../../runtime/field-session';
import { TrackedSession, observeSamples } from '../fixtures/observe';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

// The orbital scene publishes its complex field's amplitude; the emitter replaces the orbital in it.
const recipe = initialMainRecipe('orbital-superposition', 17);
const output = recipe.workspace.modes.living.views[0].binding.output;
const centre = [0.47, 0.52] as const;

const withEmitter = (node: FieldObjectDefinition, producer: EmitterProducer): FieldObjectDefinition =>
  node.kind === 'complex-field'
    ? { ...node, frame: { x: centre[0], y: centre[1], size: 0.6, rotation: 0.4 }, producer }
    : node.kind === 'group'
      ? {
          ...node,
          // An emitter's amplitude is dimensionless, the orbital's a0^-3/2.
          aggregate: node.aggregate && { ...node.aggregate, units: 'dimensionless' },
          children: node.children.map((child) => withEmitter(child, producer)),
        }
      : node;

async function open(producer: EmitterProducer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const edited: FieldDocument = {
    ...recipe.document,
    root: withEmitter(recipe.document.root, producer) as FieldDocument['root'],
  };
  const latticeOf = (published: Pick<Awaited<ReturnType<FieldSession['replace']>>, 'outputs'>) =>
    published.outputs.find((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(output))!.descriptor
      .lattice;
  let lattice = latticeOf(await session.replace(edited, recipe.workspace, false));
  return {
    session,
    // Pan or zoom without advancing: the camera keeps the plan, and the draw re-places the view lattices, the
    // emitter lattices with them, which must be refilled.
    moveCamera: async (camera: (typeof recipe.workspace)['camera']) => {
      lattice = latticeOf(await session.setWorkspace({ ...recipe.workspace, camera }));
      expect((await session.draw())?.drawErrors).toEqual([]);
    },
    read: async (points: readonly (readonly [number, number])[]) =>
      (await observeSamples(session, output, lattice.id, points)).samples.map(
        (sample) => [sample.components[0], sample.components[1]] as Complex,
      ),
  };
}

const points: (readonly [number, number])[] = [];
for (const r of [0, 0.01, 0.05, 0.13, 0.27, 0.41]) {
  points.push([centre[0] + r * Math.cos(1.1 * r * 40), centre[1] + r * Math.sin(1.1 * r * 40)]);
}
const emitter = (
  waveform: EmitterProducer['waveform'],
  patch: Partial<EmitterProducer> = {},
): EmitterProducer => ({
  kind: 'emitter',
  waveform,
  frequency: 1.3,
  amplitude: [0.8, -0.35],
  phaseRate: 0.6,
  start: 0.25,
  detail: 16,
  ...patch,
});

test.each([
  ['steady', emitter({ kind: 'steady' }), [0.2, 1.1, 2.4, 5.3]],
  ['pulse', emitter({ kind: 'pulse' }), [0.5, 1.2, 2.2]],
  ['burst', emitter({ kind: 'burst', cycles: 3 }), [0.9, 2.1, 3.4]],
  ['chirp', emitter({ kind: 'chirp', endFrequency: 2.4, duration: 3 }), [1.4, 2.8]],
] as const)('a %s emitter in a scene reads its exact field, its frame placing it', async (_, e, times) => {
  const { session, read } = await open(e);
  let now = 0;
  for (const t of times) {
    await session.advance(t - now);
    now = t;
    await expectExact(e, await read(points), now, `t=${now}`);
  }
});

test('a pan or zoom while paused refills the lattice, so the field stays exact', async () => {
  const e = emitter({ kind: 'burst', cycles: 3 });
  const { session, read, moveCamera } = await open(e);
  await session.advance(2.1);
  for (const camera of [
    { x: 0.55, y: 0.45, zoom: 1.3 },
    { x: 0.4, y: 0.6, zoom: 0.7 },
  ]) {
    await moveCamera(camera);
    await expectExact(e, await read(points), 2.1, `camera ${JSON.stringify(camera)}`);
  }
});

async function expectExact(e: EmitterProducer, gpu: Complex[], now: number, label: string) {
  const cpu = points.map(([x, y]) =>
    emitterField(e, Math.hypot(x - centre[0], y - centre[1]), now - e.start),
  );
  const peak = Math.max(1e-6, ...cpu.map((value) => Math.hypot(...value)));
  gpu.forEach((value, i) =>
    expect(Math.hypot(value[0] - cpu[i][0], value[1] - cpu[i][1]) / peak, `${label} point ${i}`).toBeLessThan(
      2e-3,
    ),
  );
}
