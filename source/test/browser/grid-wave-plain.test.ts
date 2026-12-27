// The short way of the wave grids' step in plain air (fields/grid-wave.wgsl) against the general one, which is right
// everywhere: the same scene runs in two sessions, one with the branch taken out of the shader, and both hold the same
// waves within rounding. The nodes that go the short way are worked out again from the medium after every change, since a
// mark left from before would bend the waves without a sign.
import { afterEach, expect, test, vi } from 'vite-plus/test';

import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import type { FieldEditOperation } from '../../model/field-edits';
import { createFieldScene, type FieldScene } from '../../model/field-scenes';
import { viewQuantities } from '../../model/field-workspace';
import { defaultGridDefinition, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession } from '../../runtime/field-session';
import { radarHeard } from '../../runtime/grid-solvers/radar';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';

vi.mock('../../runtime/grid-webgpu', { spy: true });

let session: FieldSession | undefined;
afterEach(() => {
  session?.dispose();
  vi.restoreAllMocks();
});

/** Rounding leaves about 1e-4 of a wave after 1200 slices (grid-wave.test.ts). */
const rounding = 2e-4;
const branch = 'let plain = medium[3u * count + index] > 0.0;';

type Reading = Readonly<{ waves: Float32Array; kept: Float32Array; plain: number; nodes: number }>;
type Run = Readonly<{
  seconds(time: number): Promise<void>;
  edit(...operations: FieldEditOperation[]): Promise<void>;
  input(input: Parameters<FieldSession['gridInput']>[1]): Promise<void>;
  /** Reads the waves, checks where the short way is open and returns it: 1 at each such node. */
  look(): Promise<Float32Array>;
}>;

/** What `script` sees at each look, with the short way or without. */
async function readings(
  { document, workspace }: Pick<FieldScene, 'document' | 'workspace'>,
  id: string,
  short: boolean,
  script: (run: Run) => Promise<void>,
): Promise<readonly Reading[]> {
  const proto = GPUDevice.prototype,
    create = proto.createShaderModule,
    seen: Reading[] = [];
  let taken = 0;
  if (!short) {
    vi.spyOn(proto, 'createShaderModule').mockImplementation(function (this: GPUDevice, descriptor) {
      const code = descriptor.code.replace(branch, 'let plain = false;');
      taken += code === descriptor.code ? 0 : 1;
      return create.call(this, { ...descriptor, code });
    });
  }
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  vi.mocked(createGridAdapter).mockClear();
  session = new FieldSession(canvas, {});
  await session.ready;
  await session.replace(document, workspace);
  const grid = (await vi
      .mocked(createGridAdapter)
      .mock.results.find((_, k) => vi.mocked(createGridAdapter).mock.calls[k][1].id === id)!
      .value) as GridAdapter,
    [context] = vi.mocked(createGridAdapter).mock.calls[0],
    read = async (source: GPUBuffer) => {
      const device = context.device.gpu,
        staging = device.createBuffer({ size: source.size, usage: 0x01 | 0x08 }),
        encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(source, 0, staging, 0, source.size);
      device.queue.submit([encoder.finish()]);
      await staging.mapAsync(0x01);
      const values = new Float32Array(staging.getMappedRange().slice(0));
      staging.destroy();
      return values;
    };
  const running = session;
  await script({
    seconds: async (time) => {
      for (let left = time; left > 1e-9; left -= 0.05) {
        await running.advance(Math.min(left, 0.05));
      }
    },
    edit: async (...operations) => void (await running.edit(operations)),
    input: async (input) => void (await running.gridInput(id, input)),
    look: async () => {
      const { current, medium, meanSquare } = grid.inspect(),
        [waves, planes, all] = await Promise.all([read(current), read(medium), read(meanSquare)]),
        expected = plainAir(planes, grid),
        marks = planes.subarray(3 * expected.length);
      expect(marks.length).toBe(expected.length);
      expect(marks.findIndex((mark, k) => mark !== expected[k])).toBe(-1);
      seen.push({
        waves,
        kept: grid.definition.solver === 'radar' ? all.subarray(radarHeard) : all,
        plain: expected.reduce((sum, mark) => sum + mark, 0),
        nodes: expected.length,
      });
      return expected;
    },
  });
  expect(grid.halted).toBe(false);
  expect(taken).toBe(short ? 0 : 1);
  session.dispose();
  session = undefined;
  vi.restoreAllMocks();
  return seen;
}

/** 1 at each node whose slice reads no wall, no index, no loss, no open edge and no node past the ends. */
function plainAir(planes: Float32Array, { nodes: [nx, ny], band }: GridAdapter): Float32Array {
  const count = nx * ny,
    result = new Float32Array(count),
    edge = Math.max(band, 2);
  for (let j = edge; j < ny - edge; j++) {
    for (let i = edge; i < nx - edge; i++) {
      const at = j * nx + i;
      let plain = planes[2 * count + at] === 0;
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) {
          const steps = Math.abs(x) + Math.abs(y),
            tap = at + y * nx + x;
          plain &&= steps > 2 || !(planes[tap] > 0);
          plain &&= steps > 1 || planes[count + tap] === 0;
        }
      }
      result[at] = plain ? 1 : 0;
    }
  }
  return result;
}

const peak = (values: Float32Array) => values.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
const apart = (a: Float32Array, b: Float32Array) =>
  a.reduce((most, value, k) => Math.max(most, Math.abs(value - b[k])), 0);

/** Runs `script` both ways and compares every look by the strongest wave of the run; the shares of plain air. */
async function same(
  scene: Pick<FieldScene, 'document' | 'workspace'>,
  id: string,
  script: (run: Run) => Promise<void>,
) {
  const short = await readings(scene, id, true, script),
    general = await readings(scene, id, false, script);
  expect(short.length).toBe(general.length);
  for (const plane of ['waves', 'kept'] as const) {
    const strongest = Math.max(...general.map((reading) => peak(reading[plane])));
    expect(strongest).toBeGreaterThan(0);
    const off = short.map((reading, k) => apart(reading[plane], general[k][plane]) / strongest);
    console.info('WAVE_PLAIN', id, plane, off.map((share) => share.toExponential(1)).join(' '));
    expect(Math.max(...off)).toBeLessThan(rounding);
  }
  return short.map(({ plain, nodes }) => plain / nodes);
}

for (const [id, share, params] of [
  // Metal, and a ball of it that comes closer.
  ['grid-radar-speed', 0.8, {}],
  // The Van Atta row.
  ['grid-radar-answer', 0.8, {}],
  // The skin that swallows the waves.
  ['grid-radar-stealth', 0.8, { aim: -33 }],
] as const) {
  test(
    `${id}: the short way holds the same waves and the radar hears the same`,
    { timeout: 60_000 },
    async () => {
      const shares = await same(
        createFieldScene(id),
        `${id}-grid`,
        async ({ edit, input, seconds, look }) => {
          await edit(
            ...Object.entries(params).map(
              ([parameter, value]) =>
                ({ kind: 'patch-grid-parameter', target: `${id}-grid`, parameter, value }) as const,
            ),
          );
          await input({ event: 'pulse' });
          // A pulse and its echoes, about 1100 slices.
          for (let k = 0; k < 3; k++) {
            await seconds(1);
            await look();
          }
        },
      );
      expect(Math.min(...shares)).toBeGreaterThan(share);
      expect(Math.max(...shares)).toBeLessThan(1);
    },
  );
}

for (const id of ['grid-double-slit', 'grid-glass-lens'] as const) {
  test(`${id}: the short way holds the same waves past ${id === 'grid-glass-lens' ? 'glass' : 'walls'}`, async () => {
    const shares = await same(createFieldScene(id), `${id}-grid`, async ({ seconds, look }) => {
      for (let k = 0; k < 3; k++) {
        await seconds(1);
        await look();
      }
    });
    expect(Math.min(...shares)).toBeGreaterThan(0.2);
    expect(Math.max(...shares)).toBeLessThan(1);
  });
}

test('the nodes that go the short way follow every change of the medium', { timeout: 60_000 }, async () => {
  const disc = (id: string, x: number, y: number): FieldObjectDefinition => ({
      ...scalarObjectDefaults(id),
      frame: { x, y, size: 0.1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'field',
      gain: 10,
      offset: 0,
      producer: { kind: 'shape', shape: 'circle' },
    }),
    bound: GridDefinition['inputs'] = {
      walls: { object: 'metal', mapping: { level: 0.5 } },
      index: { object: 'glass', mapping: {} },
      loss: { object: 'fog', mapping: { scale: 2 } },
    },
    air: GridDefinition = {
      ...defaultGridDefinition('wave'),
      size: 128,
      edges: 'open',
      extent: { width: 1, height: 1 },
      inputs: bound,
    },
    pond: FieldObjectDefinition = {
      ...scalarObjectDefaults('pond'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: air,
    },
    root: FieldGroupDefinition = {
      ...scalarObjectDefaults('$document'),
      kind: 'group',
      motion: { mode: 'still' },
      memberMotion: { mode: 'still' },
      aggregate: null,
      children: [disc('metal', 0.25, 0.3), disc('glass', 0.7, 0.35), disc('fog', 0.4, 0.75), pond],
    },
    { workspace } = createFieldScene('grid-double-slit'),
    [view] = workspace.viewState.views,
    scene = {
      document: { format: 'nablab', version: 3, root },
      workspace: {
        ...workspace,
        viewState: {
          ...workspace.viewState,
          views: [{ ...view, ...viewQuantities({ object: 'pond', output: 'value' }) }],
        },
      },
    } as const,
    set = (grid: Partial<GridDefinition>) =>
      ({ kind: 'replace-grid', target: 'pond', grid: { ...air, ...grid } }) as const,
    move = (target: string, x: number, y: number) =>
      ({ kind: 'patch-spatial-transform', target, patch: { frame: { x, y } } }) as const,
    drop = { pokes: [{ x: 0.5, y: 0.5, amplitude: 1 }] };
  await same(scene, 'pond', async ({ edit, input, seconds, look }) => {
    let before: Float32Array = new Float32Array();
    /** Looks after the first slices under a change, and after more; the change opens or closes the short way somewhere. */
    const changed = async (...operations: FieldEditOperation[]) => {
      await edit(...operations);
      await seconds(0.05);
      const now = await look();
      expect(now.length !== before.length || now.some((mark, k) => mark !== before[k])).toBe(true);
      before = now;
      await seconds(0.3);
      await look();
    };
    await input(drop);
    await changed();
    await changed(move('metal', 0.45, 0.35));
    await changed(move('glass', 0.6, 0.6), move('fog', 0.2, 0.2));
    await changed(set({ inputs: { ...bound, walls: { object: 'metal', mapping: { level: 0.1 } } } }));
    await changed(set({ inputs: { ...bound, loss: { object: 'fog', mapping: { scale: 0 } } } }));
    await changed(set({ inputs: { index: bound.index } }));
    await changed(set({ inputs: {} }));
    await input(drop);
    await changed(set({}));
    await changed(set({ size: 192 }));
    await changed(set({ size: 96, edges: 'reflect' }));
    await changed(set({ size: 96, edges: 'wrap' }), move('glass', 0.95, 0.6));
    await changed({ kind: 'set-enabled', targets: ['metal'], enabled: false });
    await changed({ kind: 'set-enabled', targets: ['metal'], enabled: true });
    await input({ restart: true, ...drop });
    await seconds(0.35);
    await look();
  });
});
