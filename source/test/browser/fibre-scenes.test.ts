import { afterEach, expect, test } from 'vite-plus/test';

import { applyFieldEdits } from '../../model/field-edits';
import { createFieldScene } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { resolveSlider } from '../../model/scene-controls';
import { fibre, fibreBends } from '../../model/wave-shapes';
import { FieldSession } from '../../runtime/field-session';

const id = 'grid-fibre';
const gridId = `${id}-grid`;
const outletY = 0.68;

let session: FieldSession | undefined;
afterEach(() => session?.dispose());

/** The share of the settled light that is inside the glass, on a cut across the fibre behind its bend. */
async function coreShare(radius: number) {
  const { document, workspace } = createFieldScene(id);
  const view = {
    ...workspace.viewState.views[0],
    ...viewQuantities({ object: gridId, output: 'density' }),
  };
  const change = resolveSlider({ label: 'Bend', role: 'bend', of: 'fibre-index' }, document, view)!.change(
    radius,
  );
  if (!('operations' in change)) {
    throw Error('expected an edit');
  }
  const bent = applyFieldEdits(document, change.operations).document;
  let commit = await session!.replace(bent, {
    ...workspace,
    viewState: { ...workspace.viewState, views: [view] },
  });
  while (commit.time < 12) {
    commit = await session!.advance(0.5);
  }
  const { ref, lattice } = commit.outputs.find(
    ({ descriptor }) => descriptor.ref.object === gridId,
  )!.descriptor;
  const xs = Array.from({ length: 189 }, (_, i) => 0.03 + 0.005 * i);
  const reading = await session!.observe(
    {
      kind: 'samples',
      view: 0,
      output: ref,
      latticeId: lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points: xs.map((x) => [x, outletY] as const),
    },
    commit.generation.document,
  );
  if (reading.kind !== 'samples' || reading.samples.some(({ nativeValid }) => !nativeValid)) {
    throw Error('Missing fibre cut samples');
  }
  const light = reading.samples.map(({ components }) => components[0]);
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const core = light.filter((_, i) => Math.abs(xs[i] - fibre.bendX - radius) < fibre.halfWidth - 1e-9);
  return sum(core) / sum(light);
}

test('a gentle bend keeps the light in the fibre and a tight one loses most of it', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  session = new FieldSession(canvas, {});
  await session.ready;
  const gentle = await coreShare(fibreBends.gentle);
  const tight = await coreShare(fibreBends.tight);
  console.info('FIBRE_SCENE', JSON.stringify({ gentle, tight }));
  expect(gentle).toBeGreaterThan(0.8);
  expect(tight).toBeLessThan(0.5);
});
