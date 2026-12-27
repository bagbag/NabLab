import { antennaUp, radarPulse, radarTrace, type RadarPulse, type RadarTrace } from '../model/radar';
import { radarHeard, radarItems, radarPeriods, radarRoom } from './grid-solvers/radar';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** The last pulse and what came back of it so far, a few frames late. */
export type RadarReading = Readonly<{ pulse: RadarPulse; trace: RadarTrace; done: boolean }>;

const still = { x: 0, y: 0, size: 1, rotation: 0 };
const degree = Math.PI / 180;

/**
 * A wave grid with a radar in it (`grid-solvers/radar.ts`): `send` fires a pulse along the beam's setting, a click one
 * towards its place. What the radar knows of the world is only what its emitters felt, read back after every advance.
 */
export function withRadar(grid: GridAdapter, context: WebGpuContext): GridAdapter {
  const { gpu } = context.device;
  let wanted: number | undefined,
    number = 0,
    pulse: RadarPulse | undefined,
    room = 0,
    slice = 0,
    reading: RadarReading | undefined,
    staging: GPUBuffer | undefined,
    pending = false,
    disposed = false;
  const forget = () => {
    number++;
    pulse = reading = undefined;
  };
  const send = (aim: number) => {
    const { definition, band } = grid,
      { emitters, pulse: length } = definition.params;
    pulse = radarPulse(emitters, length, aim);
    room = radarRoom(definition, pulse);
    slice = radarPeriods(definition);
    reading = undefined;
    grid.poke([{ x: 0, y: 0, amplitude: 1, items: radarItems(definition, band, pulse, ++number) }], still);
  };
  const read = () => {
    if (!pulse || pending || reading?.done) {
      return;
    }
    const floats = radarHeard + pulse.emitters.length * room,
      of = { pulse, number, room, slice };
    if (staging?.size !== 4 * floats) {
      staging?.destroy();
      // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
      staging = gpu.createBuffer({ size: 4 * floats, usage: 0x01 | 0x08 });
    }
    const target = staging,
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(grid.inspect().meanSquare, 0, target, 0, 4 * floats);
    context.submit(encoder);
    pending = true;
    target.mapAsync(0x01).then(
      () => {
        pending = false;
        if (disposed) {
          return;
        }
        const words = new Float32Array(target.getMappedRange().slice(0));
        target.unmap();
        if (of.number === number && words[1] === number) {
          const heard = Math.min(words[0], of.room);
          reading = {
            pulse: of.pulse,
            trace: radarTrace(words.subarray(radarHeard), of.room, heard, of.slice, of.pulse),
            done: heard === of.room,
          };
        }
      },
      // Disposal destroys the buffer under a pending read.
      () => (pending = false),
    );
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => () => {
    const { extent, params } = grid.definition;
    for (const { x, y } of pokes) {
      const dx = (x - world.x) / world.size,
        dy = (y - world.y) / world.size - extent.height / 2 + antennaUp * params.wavelength;
      wanted = Math.max(-60, Math.min(60, Math.atan2(dx, -dy) / degree));
    }
  };
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get radar() {
        return reading;
      },
      preparePokes,
      poke(...[pokes, world]: Parameters<GridAdapter['poke']>) {
        preparePokes(pokes, world)();
      },
      trigger() {
        wanted = grid.definition.params.aim;
      },
      update(...args: Parameters<GridAdapter['update']>) {
        const before = grid.definition;
        grid.update(...args);
        const { size, extent, timeStep, params } = grid.definition;
        // The waves on their way, or the notebook itself, no longer fit what the pulse was sent as.
        if (
          size !== before.size ||
          timeStep !== before.timeStep ||
          extent.width !== before.extent.width ||
          extent.height !== before.extent.height ||
          ['wavelength', 'bandWidth'].some((key) => params[key] !== before.params[key])
        ) {
          forget();
        }
      },
      restart(sceneTime: number) {
        wanted = undefined;
        forget();
        grid.restart(sceneTime);
      },
      advance(...args: Parameters<GridAdapter['advance']>) {
        if (wanted !== undefined) {
          send(wanted * degree);
          wanted = undefined;
        }
        const slices = grid.advance(...args);
        read();
        return slices;
      },
      dispose() {
        disposed = true;
        staging?.destroy();
        grid.dispose();
      },
    }),
  ) as GridAdapter;
}
