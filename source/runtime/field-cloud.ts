import { createSampler } from 'vgpu/core';

import cloudWgsl from '../fields/field-cloud.wgsl?raw';
import type { Vec3 } from '../model/complex-field';
import type { FieldDocument } from '../model/field-document';
import { cloudOrbitals, measureCloud, type CloudState, type OrbitalCloud } from '../model/orbital-cloud';
import { cloudCut, tiltFit } from '../model/view-tilt';
import type { ViewTransform } from '../model/view-transform';
import { complexComputeWgsl } from './complex-compute';
import { complexTermBytes, packComplexProducer, wrapAtomicTime } from './complex-plan';
import { composeSceneFormat } from './field-compose';
import { spatialWorldFrames, type SpatialRuntimeState } from './spatial-state';
import type { WebGpuContext } from './webgpu-context';

/** The states of a scene's orbitals at one moment, as the renderer draws them. */
export type FieldCloud = Readonly<{ records: ArrayBuffer; states: readonly CloudState[] }>;

/** The third axis of an orbital's record: toward the viewer of the flat picture, as long as the other two. */
function toward(dx: Vec3, dy: Vec3): Vec3 {
  const scale = Math.hypot(...dx);
  return [
    (dy[1] * dx[2] - dy[2] * dx[1]) / scale,
    (dy[2] * dx[0] - dy[0] * dx[2]) / scale,
    (dy[0] * dx[1] - dy[1] * dx[0]) / scale,
  ];
}

/** The orbitals of a scene in its own frames and phases; empty where they make no one cloud (`cloudOrbitals`). */
export function fieldCloud(document: FieldDocument, state: SpatialRuntimeState): FieldCloud {
  const orbitals = cloudOrbitals(document, state.poses),
    frames = spatialWorldFrames(document.root, state),
    packed =
      typeof orbitals === 'string'
        ? []
        : orbitals.map(({ id, producer }) =>
            packComplexProducer(
              producer,
              frames.get(id)!,
              wrapAtomicTime(state.time * producer.modelTimeRate),
            ),
          ),
    records = new Uint8Array(packed.reduce((sum, { records }) => sum + records.byteLength, 0));
  let at = 0;
  for (const { records: own } of packed) {
    records.set(new Uint8Array(own), at);
    at += own.byteLength;
  }
  const view = new DataView(records.buffer);
  return {
    records: records.buffer,
    states: Array.from({ length: at / complexTermBytes }, (_, i) => {
      const offset = i * complexTermBytes,
        vector = (lane: number) =>
          [0, 4, 8].map((axis) => view.getFloat32(offset + lane + axis, true)) as unknown as Vec3,
        [dx, dy] = [vector(48), vector(64)];
      return {
        n: view.getInt32(offset + 4, true),
        l: view.getInt32(offset + 8, true),
        m: view.getInt32(offset + 12, true),
        coefficient: [view.getFloat32(offset + 16, true), view.getFloat32(offset + 20, true)],
        origin: vector(32),
        dx,
        dy,
        dz: toward(dx, dy),
      };
    }),
  };
}

/** The records with their origin at the cloud's centre and the third axis in the lanes no orbital uses. */
function centred({ records, states }: FieldCloud, centre: Vec3): ArrayBuffer {
  const moved = records.slice(0),
    view = new DataView(moved);
  states.forEach(({ origin, dx, dy, dz }, i) => {
    for (let axis = 0; axis < 3; axis++) {
      const offset = i * complexTermBytes + 4 * axis;
      view.setFloat32(
        offset + 32,
        origin[axis] + dx[axis] * centre[0] + dy[axis] * centre[1] + dz[axis] * centre[2],
        true,
      );
      view.setFloat32(i * complexTermBytes + 44 + 16 * axis, dz[axis], true);
    }
  });
  return moved;
}

const uniformFloats = 36;
/** The density counted as 1, which the cut shows at full strength, over the density at the skin that holds this share. */
const strong = { share: 0.8, over: 12 };

/** The uniform `Cloud` and the states it goes with, for a view and the cloud measured from the same field. */
export function cloudNumbers(
  { raster, center, camera, pixelsPerWorld }: ViewTransform,
  field: FieldCloud,
  { centre, axis, skin }: OrbitalCloud,
) {
  const { turn, pitch, cloud } = camera.tilt!,
    { share, whole, opened = 1 } = cloud!;
  const coefficients = field.states.map(({ coefficient }) => coefficient),
    { level, reach } = skin(coefficients, share),
    one = strong.over * skin(coefficients, strong.share).level,
    dense = raster.width / raster.cssWidth,
    fit = tiltFit({ raster, center, camera, pixelsPerWorld }, camera.tilt!),
    [cos, sin, flat, steep] = [Math.cos(turn), Math.sin(turn), Math.cos(pitch), Math.sin(pitch)],
    [first, second] = cloudCut(axis);
  const numbers = new Float32Array(
    [
      [cos, -sin, 0, 1 / (pixelsPerWorld * fit * dense)],
      [sin * flat, cos * flat, -steep, reach],
      [sin * steep, cos * steep, flat, level / one],
      [...first, one],
      [...second, whole ? 0 : 1],
      [...centre, field.states.length],
      [raster.width, raster.height, center.x * dense, center.y * dense],
      // Where a CSS pixel is several, every other pixel is enough: the picture between them is smooth.
      [camera.x, camera.y, opened, dense >= 1.5 ? 2 : 1],
      [pixelsPerWorld * dense, dense, 0, 0],
    ].flat(),
  );
  return { numbers, records: centred(field, centre) };
}

/** Draws the electron cloud of a tilted orbital scene; built by the first such frame. */
export async function createFieldCloud(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(`${complexComputeWgsl}\n${cloudWgsl}`).gpu,
    states = gpu.createBindGroupLayout({
      entries: (['uniform', 'read-only-storage'] as const).map((type, binding) => ({
        binding,
        visibility: 2,
        buffer: { type },
      })),
    }),
    pictures = gpu.createBindGroupLayout({
      entries: [
        ...[0, 1, 2].map((binding) => ({ binding, visibility: 2, texture: {} })),
        { binding: 3, visibility: 2, sampler: {} },
      ],
    }),
    pipeline = (entryPoint: string, layouts: GPUBindGroupLayout[], formats: GPUTextureFormat[]) =>
      gpu.createRenderPipelineAsync({
        label: entryPoint,
        layout: gpu.createPipelineLayout({ bindGroupLayouts: layouts }),
        vertex: { module, entryPoint: 'cloud_vertex' },
        fragment: { module, entryPoint, targets: formats.map((format) => ({ format })) },
      }),
    [march, compose] = await Promise.all([
      pipeline('cloud_march', [states], [composeSceneFormat, composeSceneFormat]),
      pipeline('cloud_compose', [states, pictures], [composeSceneFormat]),
    ]),
    smoothly = createSampler(shared.device, { magFilter: 'linear', minFilter: 'linear' }),
    uniform = gpu.createBuffer({ size: 4 * uniformFloats, usage: 0x40 | 0x08 });
  shared.assertAlive();
  let storage = gpu.createBuffer({ size: complexTermBytes, usage: 0x80 | 0x08 });
  const textures = new Map<string, GPUTexture>(),
    target = (name: string, width: number, height: number) => {
      const kept = textures.get(name);
      if (kept?.width === width && kept.height === height) {
        return kept.createView();
      }
      if (kept) {
        shared.deferCleanup(() => kept.destroy());
      }
      const texture = gpu.createTexture({
        size: [width, height],
        format: composeSceneFormat,
        usage: 0x10 | 0x04,
      });
      textures.set(name, texture);
      return texture.createView();
    };
  let measured: Readonly<{ key: string; cloud: OrbitalCloud }> | undefined, marched: string | undefined;
  const prepare = (view: ViewTransform, field: FieldCloud) => {
    const key = JSON.stringify(
      field.states.map(({ coefficient, ...state }) => ({
        ...state,
        size: Math.hypot(...coefficient).toFixed(5),
      })),
    );
    if (measured?.key !== key) {
      measured = { key, cloud: measureCloud(field.states) };
    }
    return cloudNumbers(view, field, measured.cloud);
  };
  return {
    /** What the flat picture is drawn into: a single pixel once the cloud hides it. */
    flat: ({ camera, raster }: Pick<ViewTransform, 'camera' | 'raster'>) =>
      (camera.tilt?.cloud?.opened ?? 1) < 0.6
        ? target('flat', raster.width, raster.height)
        : target('flat', 1, 1),
    draw(
      encoder: GPUCommandEncoder,
      frame: GPUTextureView,
      view: ViewTransform,
      field: FieldCloud,
      timestamps: (pass: string) => GPURenderPassTimestampWrites | undefined,
    ) {
      const { numbers, records } = prepare(view, field),
        coarse = numbers[31],
        [front, behind] = ['front', 'behind'].map((name) =>
          target(name, Math.ceil(view.raster.width / coarse), Math.ceil(view.raster.height / coarse)),
        ),
        key = `${numbers.join()} ${new Uint32Array(records).join()}`;
      gpu.queue.writeBuffer(uniform, 0, numbers);
      if (storage.size < records.byteLength) {
        const old = storage;
        shared.deferCleanup(() => old.destroy());
        storage = gpu.createBuffer({ size: records.byteLength, usage: 0x80 | 0x08 });
      }
      gpu.queue.writeBuffer(storage, 0, records);
      const group = gpu.createBindGroup({
        layout: states,
        entries: [uniform, storage].map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      const paint = (
        name: string,
        pipeline: GPURenderPipeline,
        targets: readonly GPUTextureView[],
        pictured?: GPUBindGroup,
      ) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: targets.map((view) => ({ view, loadOp: 'clear', storeOp: 'store' })),
          timestampWrites: timestamps(name),
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        if (pictured) {
          pass.setBindGroup(1, pictured);
        }
        pass.draw(3);
        pass.end();
      };
      // A still cloud seen from the same side keeps its picture.
      if (marched !== key) {
        marched = key;
        paint('march', march, [front, behind]);
      }
      paint(
        'cloud',
        compose,
        [frame],
        gpu.createBindGroup({
          layout: pictures,
          entries: [
            ...[front, behind, textures.get('flat')!.createView()].map((resource, binding) => ({
              binding,
              resource,
            })),
            { binding: 3, resource: smoothly },
          ],
        }),
      );
    },
    dispose() {
      uniform.destroy();
      storage.destroy();
      textures.forEach((texture) => texture.destroy());
    },
  };
}
