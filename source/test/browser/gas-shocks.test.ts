// The sonic boom and the shocked bubble on the real GPU against what is known of them.
import { afterEach, expect, test } from 'vite-plus/test';

import { applyFieldEdits, type FieldEditOperation } from '../../model/field-edits';
import { createFieldScene, type FieldSceneId } from '../../model/field-scenes';
import { withSelectedOutput } from '../../model/field-workspace';
import { jumps, shockWidth } from '../../runtime/boom-gauge';
import { FieldSession } from '../../runtime/field-session';

let session: FieldSession | undefined;
afterEach(() => session?.dispose());

/** A scene as edited; its `read` gives the output it shows at places in the world. */
async function open(id: FieldSceneId, shows: 'density' | 'pressure', edits: readonly FieldEditOperation[]) {
  const scene = createFieldScene(id),
    canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  session = new FieldSession(canvas, {});
  await session.ready;
  const object = `${id}-grid`;
  let commit = await session.replace(
    applyFieldEdits(scene.document, edits).document,
    withSelectedOutput(
      scene.workspace,
      [0],
      shows === 'density'
        ? { object, output: 'value' }
        : { object, kind: 'scalar', output: 'named', name: shows },
    ),
  );
  return {
    send: () => session!.gridInput(object, { pokes: [], event: 'shock' }),
    async run(seconds: number) {
      for (let left = seconds; left > 1e-9; left -= 0.1) {
        commit = await session!.advance(Math.min(left, 0.1));
      }
    },
    async read(points: readonly (readonly [number, number])[]) {
      const { descriptor } = commit.outputs.find(
          ({ descriptor: { ref } }) =>
            ref.object === object &&
            (shows === 'density' ? ref.output === 'value' : 'name' in ref && ref.name === shows),
        )!,
        observed = await session!.observe(
          {
            view: 0,
            kind: 'samples',
            output: descriptor.ref,
            latticeId: descriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points,
          },
          commit.generation.document,
        );
      if (observed.kind !== 'samples') {
        throw Error('Missing samples');
      }
      return observed.samples.map(({ components }) => components[0]);
    },
  };
}
const line = (from: number, to: number, count: number) =>
  Array.from({ length: count }, (_, k) => from + ((to - from) * k) / (count - 1));
const degrees = 180 / Math.PI;
const rest = 0.2 ** 2 / 1.4;

const boom = async (mach: number, seconds: number) => {
  const scene = await open('grid-gas-sonic-boom', 'pressure', [
    {
      kind: 'patch-grid-parameter',
      target: 'grid-gas-sonic-boom-grid',
      parameter: 'inflowSpeed',
      value: mach * 0.2,
    },
  ]);
  await scene.run(seconds);
  const along = line(-0.3, 1.35, 600);
  return {
    /** The pressure along a height, against the air at rest. */
    row: async (y: number) =>
      (await scene.read(along.map((x) => [x, y] as const))).map((value, k) => ({
        at: along[k],
        push: value / rest,
      })),
  };
};

test.each([1.3, 1.8])(
  'at Mach %s the jet trails a shock as slanted as its strength asks, and is heard twice',
  async (mach) => {
    const { row } = await boom(mach, 11),
      [high] = jumps(await row(0.62), shockWidth),
      [low] = jumps(await row(0.72), shockWidth),
      angle = Math.atan(0.1 / (low.at - high.at)) * degrees,
      // The pressure right behind it.
      peak = Math.max(...(await row(0.67)).filter(({ at }) => at < low.at + 0.05).map(({ push }) => push)),
      shockAngle = Math.asin(Math.sqrt(1 + ((peak - 1) * 2.4) / 2.8) / mach) * degrees;
    // The faintest shock stands at the Mach angle, asin(1/M); one of some strength is steeper, by the shock relation.
    expect(peak).toBeGreaterThan(1.03);
    expect(angle).toBeGreaterThan(Math.asin(1 / mach) * degrees);
    expect(Math.abs(angle - shockAngle)).toBeLessThan(2.5);
    // On the ground it is heard twice.
    expect(jumps(await row(0.83), shockWidth)).toHaveLength(2);
  },
);

test('the open sky throws no shock back', async () => {
  // At this speed what the ground throws back stays below the row.
  const { row } = await boom(1.8, 14),
    top = await row(0.1);
  expect(Math.max(...top.map(({ push }) => push))).toBeGreaterThan(1.2);
  expect(Math.max(...top.filter(({ at }) => at > 0.95).map(({ push }) => Math.abs(push - 1)))).toBeLessThan(
    0.005,
  );
});

test('slower than sound the jet passes without a bang', async () => {
  const { row } = await boom(0.8, 24),
    ground = await row(0.83);
  expect(jumps(ground, shockWidth)).toHaveLength(0);
  expect(Math.max(...ground.map(({ push }) => Math.abs(push - 1)))).toBeLessThan(0.03);
});

test('a shock sets off a helium bubble at the speeds Haas and Sturtevant measured', async () => {
  // J. Fluid Mech. 181 (1987): a shock of 410 m/s, Mach 1.22, on a cylinder of helium with 28% of air by mass, 0.182 times
  // as dense as air. The table is in Quirk and Karni, NASA CR-194978: its front side sets off at 170 m/s (within 11%).
  const grid = 'grid-gas-shock-bubble-grid',
    scene = await open('grid-gas-shock-bubble', 'density', [
      { kind: 'patch-grid-parameter', target: grid, parameter: 'shock', value: 1.22 },
      { kind: 'patch-grid-parameter', target: grid, parameter: 'burstDensity', value: 0.182 },
      { kind: 'set-enabled', targets: ['ring-1', 'ring-2'], enabled: false },
    ]),
    wind = 0.001,
    xs = line(0.2, 1, 1600),
    axis = xs.map((x) => [x, 0.45] as const),
    side = async () => {
      const values = await scene.read(axis);
      return xs[values.findIndex((value) => value < 0.6)];
    },
    shock = async () => {
      const values = await scene.read(axis);
      return xs[values.findIndex((value) => value < 1.18)];
    };
  await scene.send();
  await scene.run(2.6);
  const early = await shock();
  await scene.run(1);
  const incident = (await shock()) - early;
  // At first: later the jet through its middle makes it faster.
  await scene.run(0.6);
  const before = await side();
  await scene.run(0.4);
  const set = (await side()) - before;
  expect(incident - wind).toBeCloseTo(1.22 * 0.2, 2);
  expect(((set / 0.4 - wind) / (1.22 * 0.2)) * 410).toBeGreaterThan(0.89 * 170);
  expect(((set / 0.4 - wind) / (1.22 * 0.2)) * 410).toBeLessThan(1.11 * 170);
});
