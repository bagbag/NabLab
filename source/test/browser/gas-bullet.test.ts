import { afterEach, expect, test } from 'vite-plus/test';

import { applyFieldEdits } from '../../model/field-edits';
import { createFieldScene } from '../../model/field-scenes';
import { FieldSession } from '../../runtime/field-session';

let session: FieldSession | undefined;
afterEach(() => session?.dispose());

test('a wedge at Mach 2 is brought to its speed and carries the bow wave the oblique shock relation gives', async () => {
  const scene = createFieldScene('grid-gas-bullet'),
    grid = 'grid-gas-bullet-grid',
    mach = 2,
    canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const { document } = applyFieldEdits(scene.document, [
    { kind: 'set-enabled', targets: ['bullet'], enabled: false },
    { kind: 'set-enabled', targets: ['wedge'], enabled: true },
    { kind: 'patch-grid-parameter', target: grid, parameter: 'inflowSpeed', value: mach * 0.2 },
  ]);
  session = new FieldSession(canvas, {});
  await session.ready;
  let commit = await session.replace(document, scene.workspace);
  for (let k = 0; k < 40; k++) {
    commit = await session.advance(0.1);
  }
  const pressure = commit.outputs.find(
      ({ descriptor: { ref } }) => ref.object === grid && 'name' in ref && ref.name === 'pressure',
    )!.descriptor,
    rows = Array.from({ length: 300 }, (_, k) => 0.15 + k / 1000),
    // The bow wave's height over the wedge's nose, going down to the wedge, at a place along it.
    front = async (x: number) => {
      const observed = await session!.observe(
        {
          view: 0,
          kind: 'samples',
          output: pressure.ref,
          latticeId: pressure.lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points: rows.map((y) => [x, y] as const),
        },
        commit.generation.document,
      );
      if (observed.kind !== 'samples') {
        throw Error('Missing samples');
      }
      const values = observed.samples.map(({ components }) => components[0]),
        rest = 0.2 ** 2 / 1.4;
      expect(values[0]).toBeCloseTo(rest, 3);
      return 0.47 - rows[values.findIndex((value) => value > 1.3 * rest)];
    },
    slope = ((await front(0.6)) - (await front(0.44))) / 0.16,
    // tan of the wedge's half angle, from the shock's angle.
    tanTheta = (beta: number) =>
      (2 * ((mach * Math.sin(beta)) ** 2 - 1)) /
      Math.tan(beta) /
      (mach ** 2 * (1.4 + Math.cos(2 * beta)) + 2);
  let beta = Math.asin(1 / mach);
  while (tanTheta(beta) < 0.18) {
    beta += 1e-3;
  }
  expect((Math.atan(slope) * 180) / Math.PI).toBeCloseTo((beta * 180) / Math.PI, -0.3);
});
