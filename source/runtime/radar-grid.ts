import {
  beamWidth,
  radarPulse,
  radarTrace,
  sweepAims,
  type RadarPulse,
  type RadarTrace,
} from '../model/radar';
import { radarHeard, radarItems, radarPeriods, radarRoom } from './grid-solvers/radar';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** What one pulse brought back from its direction, and the scene second it was all in. */
export type RadarBeam = Readonly<{ aim: number; trace: RadarTrace; at: number }>;
/** The last pulse and what came back of it so far, a few frames late, and the last beam in every direction. */
export type RadarReading = Readonly<{
  pulse: RadarPulse;
  trace: RadarTrace;
  done: boolean;
  beams: readonly RadarBeam[];
  /** The scene second. */
  now: number;
  sweeping: boolean;
}>;

const still = { x: 0, y: 0, size: 1, rotation: 0 };
const degree = Math.PI / 180;

/**
 * A wave grid with a radar in it (`grid-solvers/radar.ts`): the event `pulse` fires one along the beam's setting; while
 * `sweep` is on, one beam follows the other from left to right, over and over. What the radar knows of the world is only
 * what its emitters felt, read back after every advance.
 */
export function withRadar(grid: GridAdapter, context: WebGpuContext): GridAdapter {
  const { gpu } = context.device;
  let wanted = false,
    number = 0,
    pulse: RadarPulse | undefined,
    room = 0,
    slice = 0,
    /** Slices since the pulse began. */
    taken = 0,
    /** All of the pulse is on its way back from the graphics chip. */
    asked = false,
    beam = -1,
    now = 0,
    heardOf: Pick<RadarReading, 'pulse' | 'trace' | 'done'> | undefined,
    beams: readonly RadarBeam[] = [],
    age = 0,
    pending = 0,
    disposed = false;
  const spare: GPUBuffer[] = [];
  const forget = () => {
    age++;
    number++;
    pulse = heardOf = undefined;
    beams = [];
    beam = -1;
  };
  const send = (aim: number) => {
    const { definition, band } = grid,
      { emitters, pulse: length } = definition.params;
    pulse = radarPulse(emitters, length, aim);
    room = radarRoom(definition, pulse);
    slice = radarPeriods(definition);
    taken = 0;
    asked = false;
    grid.poke([{ x: 0, y: 0, amplitude: 1, items: radarItems(definition, band, pulse, ++number) }], still);
  };
  const read = () => {
    const last = taken >= room;
    if (!pulse || asked || (pending && !last)) {
      return;
    }
    asked = last;
    const size = 4 * (radarHeard + pulse.emitters.length * room),
      of = { pulse, number, room, slice, age, at: now };
    const kept = spare.pop();
    if (kept && kept.size < size) {
      kept.destroy();
    }
    // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
    const staging = kept && kept.size >= size ? kept : gpu.createBuffer({ size, usage: 0x01 | 0x08 }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(grid.inspect().meanSquare, 0, staging, 0, size);
    context.submit(encoder);
    pending++;
    staging.mapAsync(0x01, 0, size).then(
      () => {
        pending--;
        if (disposed) {
          staging.destroy();
          return;
        }
        const words = new Float32Array(staging.getMappedRange(0, size).slice(0));
        staging.unmap();
        spare.push(staging);
        if (of.age !== age || words[1] !== of.number) {
          return;
        }
        const heard = Math.min(words[0], of.room),
          done = heard === of.room,
          trace = radarTrace(words.subarray(radarHeard), of.room, heard, of.slice, of.pulse);
        if (done) {
          const { aim } = of.pulse;
          beams = [
            ...beams.filter((other) => Math.abs(other.aim - aim) > beamWidth / 2),
            { aim, trace, at: of.at },
          ];
        }
        // A sweep shows only whole beams: they follow each other too fast to watch one grow.
        if (done || (of.number === number && !grid.definition.params.sweep)) {
          heardOf = { pulse: of.pulse, trace, done };
        }
      },
      // Disposal destroys the device under a pending read.
      () => pending--,
    );
  };
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get radar() {
        return heardOf && { ...heardOf, beams, now, sweeping: grid.definition.params.sweep === 1 };
      },
      // A click sets the beam and sends the event.
      preparePokes: () => () => undefined,
      poke: () => undefined,
      trigger() {
        wanted = true;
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
        wanted = false;
        forget();
        grid.restart(sceneTime);
      },
      advance(...[seconds, ...rest]: Parameters<GridAdapter['advance']>) {
        const { definition } = grid,
          { sweep, turn, aim } = definition.params;
        let quick = 1;
        now += seconds;
        if (sweep) {
          if (seconds && (beam < 0 || !pulse || taken >= room)) {
            beam = (beam + 1) % sweepAims.length;
            send(sweepAims[beam]);
          }
          wanted = false;
          // As fast as it takes for all beams to fit into one turn.
          quick = (room * grid.slice * sweepAims.length) / turn;
        } else {
          beam = -1;
          if (wanted) {
            send(aim * degree);
            wanted = false;
          }
        }
        const slices = grid.advance(seconds * quick, ...rest);
        taken += slices;
        read();
        return slices;
      },
      dispose() {
        disposed = true;
        spare.forEach((buffer) => buffer.destroy());
        grid.dispose();
      },
    }),
  ) as GridAdapter;
}
