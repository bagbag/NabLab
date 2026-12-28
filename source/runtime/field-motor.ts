import motorWgsl from '../fields/field-motor.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import { fieldGrid, machine, machineScale } from '../model/motor-field';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { MotorPicture } from './motor-grid';
import type { WebGpuContext } from './webgpu-context';

/** A machine to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldMotor = MotorPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

const real = (value: number) => value.toFixed(6),
  mm = 1 / (machineScale * 1000);
/** The machine's sizes in the picture's units, so that the drawn iron is the iron of the field. */
export const motorShader = `
const MM = ${real(mm)};
const OUTSIDE = ${real(machine.outside * mm)};
const YOKE = ${real(machine.yoke * mm)};
const BORE = ${real(machine.bore * mm)};
const MAGNET = ${real(machine.magnet * mm)};
const CORE = ${real(machine.core * mm)};
const SHAFT = ${real(machine.shaft * mm)};
const TOOTH = ${real(machine.tooth * mm)};
const OPENING = ${real(machine.opening * mm)};
const SLOT = ${real(machine.slot * mm)};
const REMANENCE = ${real(machine.remanence)};
const NODES = ${real(fieldGrid.nodes)};
const CELL = ${real(fieldGrid.cell)};
${hashWgsl}
${noiseWgsl}
${motorWgsl}`;

/** Built on first use. */
export async function createFieldMotor(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(motorShader),
    pipeline = await gpu.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'machine_vertex' },
      fragment: { module, entryPoint: 'machine_fragment', targets: [{ format: composeSceneFormat }] },
      primitive: { topology: 'triangle-list' },
    }),
    // GPUBufferUsage values as numbers: the globals are not in this build's types.
    params = gpu.createBuffer({ size: 112, usage: 0x40 | 0x08 }),
    added = gpu.createBuffer({ size: 4 * fieldGrid.nodes ** 2, usage: 0x80 | 0x08 }),
    group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [params, added].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(motor: FieldMotor, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = (dense * view.pixelsPerWorld) / fieldGrid.cell,
        { column, row } = motor,
        [midX, midY] = motor.nodes.map((n) => (n - 1) / 2),
        middle = viewWorldToCss(view, {
          x: motor.origin.x + midX * column.x + midY * row.x,
          y: motor.origin.y + midX * column.y + midY * row.y,
        }),
        across = [scale * column.x, scale * column.y];
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...across,
          scale * row.x,
          scale * row.y,
          dense * middle.x,
          dense * middle.y,
          width,
          height,
          motor.angle,
          1 / Math.hypot(...across),
          motor.lines ? 1 : 0,
          motor.lamps,
          ...motor.currents.map((current) => current / 150),
          motor.time,
          ...motor.passed,
          0,
          ...motor.glow,
          0,
          motor.hand ? 1 : 0,
          motor.hand?.took ?? 0,
          motor.hand?.now ?? 0,
          0,
        ]),
      );
      gpu.queue.writeBuffer(added, 0, motor.added);
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group);
      pass.setPipeline(pipeline);
      pass.draw(3);
    },
    dispose() {
      params.destroy();
      added.destroy();
    },
  };
}
