// Grids under symmetry (fx-9awl1, fx-2wk9l): a bound emitter drives the simulation through its mirror images as
// real emitters, and a walls input is mirrored, solid under Alternating too.
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook } from '../../looks';
import type { EmitterProducer } from '../../model/complex-field';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../../model/field-document';
import { defaultMainWorkspace, defaultViewBinding } from '../../model/field-workspace';
import { defaultGridDefinition, waveSpeed, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import type { FieldSymmetry } from '../../model/symmetry';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { FieldSession, gridEmitters } from '../../runtime/field-session';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createGridAdapter } from '../../runtime/grid-webgpu';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext } from '../../runtime/webgpu-context';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const group = (id: string, children: FieldGroupDefinition['children']): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate: null,
  children,
});
const wall: ScalarFieldObject = {
  ...scalarObjectDefaults('wall'),
  frame: { x: 0.7, y: 0.5, size: 0.1, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
};
const wavelength = 12 / 128,
  antenna = (x: number, y: number, id = 'router'): ScalarFieldObject =>
    ({
      ...scalarObjectDefaults(id),
      frame: { x, y, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'complex-field',
      producer: {
        kind: 'emitter',
        waveform: { kind: 'steady' },
        frequency: waveSpeed / wavelength,
        amplitude: [1, 0],
        phaseRate: 0,
        start: 0,
        detail: 16,
      } satisfies EmitterProducer,
    }) as unknown as ScalarFieldObject;

/** A one-pond Living scene with `members` beside it and the grid reading the bound inputs. */
function scene(members: ScalarFieldObject[], inputs: GridDefinition['inputs'], symmetry?: FieldSymmetry) {
  const pond: GridFieldObject = {
    ...scalarObjectDefaults('pond'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('wave'),
      size: 128,
      // 129 nodes from 0 to 1: the lattice is symmetric about the scene centre (an even count sits a cell off it).
      extent: { width: 129 / 128, height: 129 / 128 },
      params: { ...defaultGridDefinition('wave').params, averaging: 1 },
      inputs,
    },
  };
  const antennas: FieldGroupDefinition = {
    ...group(
      'antennas',
      members.filter((member) => member.kind === ('complex-field' as string)),
    ),
    aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
  };
  const source: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: group('$document', [
      {
        ...scalarObjectDefaults('$painted'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
      },
      group('$living', [
        pond,
        antennas,
        ...members.filter((member) => member.kind !== ('complex-field' as string)),
      ]),
    ]),
    ...(symmetry ? { symmetry } : {}),
  };
  return { source, pond };
}

/** The scene opened in a session, with the pond's published samples. */
async function open(
  members: ScalarFieldObject[],
  inputs: GridDefinition['inputs'],
  symmetry?: FieldSymmetry,
) {
  const { source } = scene(members, inputs, symmetry);
  const look = createLook('color-field'),
    workspace = defaultMainWorkspace(
      { painted: '$painted', living: '$living', scalarAggregate: null },
      { painted: look, living: look },
      defaultViewBinding({ object: 'pond', kind: 'scalar', output: 'value' }),
    );
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  const commit = await session.replace(source, workspace, false);
  const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === 'pond')!.descriptor;
  const samples = async (points: readonly (readonly [number, number])[]) => {
    const observed = await session.observe(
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
    return observed.samples;
  };
  return { session, samples };
}

test('a grid reads each bound emitter and its images as emitters: id#k, mirrored pose, amplitude times the sign', () => {
  const inputs = { emitters: { object: 'antennas', mapping: {} } },
    frame = { x: 0.625, y: 0.375, size: 1, rotation: 0 };
  const read = (symmetry?: FieldSymmetry) => {
    const { source, pond } = scene([antenna(frame.x, frame.y)], inputs, symmetry);
    return gridEmitters(source, pond, new Map([['router', frame]])).map(({ id, producer, world }) => ({
      id,
      amplitude: producer.amplitude[0],
      at: [world.x, world.y],
    }));
  };
  expect(read()).toEqual([{ id: 'router', amplitude: 1, at: [0.625, 0.375] }]);
  expect(read({ mirrors: 2, twins: 'alternating' })).toEqual([
    { id: 'router', amplitude: 1, at: [0.625, 0.375] },
    { id: 'router#1', amplitude: 1, at: [0.375, 0.625] },
    { id: 'router#2', amplitude: -1, at: [0.375, 0.375] },
    { id: 'router#3', amplitude: -1, at: [0.625, 0.625] },
  ]);
  expect(read({ mirrors: 6, twins: 'same' })).toHaveLength(12);
});

// Four images of (0.7, 0.3) under Quad: the rotation by pi, then the two reflections. The emitter sits on a node
// (80/128, 48/128) whose images are nodes too, so the lattice adds no offset between the images.
const point = [0.7, 0.3] as const,
  images = { turned: [0.3, 0.7], flippedX: [0.3, 0.3], flippedY: [0.7, 0.7] } as const;

for (const twins of ['same', 'alternating'] as const) {
  test(`one emitter under Quad (${twins}) drives the grid as four emitters, mirrored in value${twins === 'same' ? '' : ' and sign'}`, async () => {
    const inputs = { emitters: { object: 'antennas', mapping: {} } };
    const run = async (symmetry?: FieldSymmetry) => {
      const { session, samples } = await open([antenna(0.625, 0.375)], inputs, symmetry);
      for (let t = 0; t < 6; t += 0.5) {
        await session.advance(0.5);
      }
      const [origin, turned, flippedX, flippedY] = (
        await samples([point, images.turned, images.flippedX, images.flippedY])
      ).map((sample) => sample.components[0]);
      return { origin, turned, flippedX, flippedY };
    };
    const plain = await run(),
      mirrored = await run({ mirrors: 2, twins });
    const scale = Math.max(...Object.values(mirrored).map(Math.abs));
    expect(scale).toBeGreaterThan(1e-3);
    // Without symmetry one emitter makes an asymmetric picture; the sign of a reflection is -1 under Alternating.
    expect(Math.abs(plain.flippedX - plain.origin)).toBeGreaterThan(0.1 * scale);
    const reflected = twins === 'same' ? 1 : -1;
    expect(Math.abs(mirrored.turned - mirrored.origin)).toBeLessThan(0.03 * scale);
    expect(Math.abs(mirrored.flippedX - reflected * mirrored.origin)).toBeLessThan(0.03 * scale);
    expect(Math.abs(mirrored.flippedY - reflected * mirrored.origin)).toBeLessThan(0.03 * scale);
  }, 90_000);
}

for (const twins of ['same', 'alternating'] as const) {
  test(`a wall under Mirror (${twins}) is solid in its image too`, async () => {
    const inputs = { walls: { object: 'wall', mapping: { level: 0.5 } } };
    const valid = async (symmetry?: FieldSymmetry) => {
      const { samples } = await open([wall], inputs, symmetry);
      return (
        await samples([
          [0.7, 0.5],
          [0.3, 0.5],
          [0.5, 0.5],
        ])
      ).map((sample) => sample.nativeValid);
    };
    expect(await valid()).toEqual([false, true, true]);
    expect(await valid({ mirrors: 1, twins })).toEqual([false, false, true]);
  }, 60_000);
}

for (const twins of ['same', 'alternating'] as const) {
  test(`the medium pass writes a wall at the node of its image under Mirror (${twins})`, async () => {
    const { source, pond } = scene(
      [wall],
      { walls: { object: 'wall', mapping: { level: 0.5 } } },
      { mirrors: 1, twins },
    );
    const references = { painted: '$painted', living: '$living', scalarAggregate: null },
      program = createOrderedFieldProgram(
        source,
        validateFieldDocument(source, references),
        references,
        'living',
        [],
      ),
      prepared = prepareFieldWgsl(prepareFieldProgram(program, source, createSpatialState(source.root), [])),
      library = prepared.bound.get('wall')!;
    const context = await createWebGpuContext();
    try {
      const wave = await createGridAdapter(context, pond, 0),
        [nx] = wave.nodes;
      await wave.prepareMedium([library, undefined, undefined]);
      const target = context.device.createBuffer({
        size: nx * wave.nodes[1] * 32,
        usage: ['storage', 'copy_src'],
      });
      wave.advance(wave.slice, target.gpu, 0, {
        roles: [library, undefined, undefined],
        params: prepared.params,
        inputs: undefined,
        world: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      });
      const { medium, mediumStride } = wave.inspect(),
        staging = context.device.createBuffer({ size: medium.size, usage: ['copy_dst', 'copy_src'] }),
        encoder = context.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(medium, 0, staging.gpu, 0, medium.size);
      context.device.gpu.queue.submit([encoder.finish()]);
      const walls = new Float32Array(await staging.read(medium.size)).slice(0, mediumStride / 4);
      // The walls plane holds input - level: positive in a wall. Node x sits at x * 128 along a row of the 129 nodes.
      const row = Math.round(0.5 * 128) * nx;
      expect(walls[row + Math.round(0.7 * 128)]).toBeGreaterThan(0);
      expect(walls[row + Math.round(0.3 * 128)]).toBeGreaterThan(0);
      expect(walls[row + Math.round(0.5 * 128)]).toBeLessThan(0);
      wave.dispose();
      staging.destroy();
      target.destroy();
    } finally {
      context.dispose();
    }
  }, 60_000);
}
