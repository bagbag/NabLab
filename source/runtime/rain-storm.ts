import skyWgsl from '../fields/rain.wgsl?raw';
import hailWgsl from '../fields/storm-hail.wgsl?raw';
import houseWgsl from '../fields/storm-house.wgsl?raw';
import { rainReach } from '../model/rain';
import {
  boltAt,
  coverAt,
  coverWord,
  hailWord,
  drawStorm,
  firstStorm,
  hailHurts,
  houseKinds,
  houseUnit,
  stormAt,
  stormFoot,
  stormPace,
  stormPast,
  stormTown,
  stormVerdict,
  townHouses,
  townSize,
  type HailTally,
  type Storm,
  type StormCloud,
  type StormKind,
} from '../model/rain-storm';
import type { ViewPoint } from '../model/view-transform';
import type { WebGpuContext } from './webgpu-context';

/** What the card and the words over the land say of the storm. */
export type StormReading = Readonly<{
  /** Where the hand takes hold of it, in km east (x) and south (y) of the radar. */
  foot: ViewPoint;
  /** A word on what the player did or how far the town has got, and what became of it once the storm is past. */
  note?: string;
  outcome?: string;
  /** What the radar heard in every direction and gate, a moment late (`rainHeard`). */
  echo?: Float32Array;
}>;
/** What draws the storm and the town (runtime/field-storm.ts). Borrowed until the next advance. */
export type StormPicture = Readonly<{
  clouds: readonly StormCloud[];
  cover: number;
  bolt: ReturnType<typeof boltAt> & ViewPoint;
  houses: GPUBuffer;
  struck: GPUBuffer;
  reading: StormReading;
}>;

/** Numbers of the houses' kinds for the shaders. */
export const houseKindsWgsl = houseKinds
  .map((name, kind) => `const ${name.toUpperCase()}: f32 = ${kind};`)
  .join('\n')
  .concat(`\nconst HOUSE_UNIT: f32 = ${houseUnit};`);
/** Seconds of storm between two counts of the houses. */
const counts = 0.25;

/**
 * A storm that heads for the town once the beam has turned, and what its hail does there. All of it is of the moment: no
 * undo brings a storm back, only Restart, which sends the same one again.
 */
export async function createRainStorm(context: WebGpuContext, rain: GPUTextureView, sampler: GPUSampler) {
  const { gpu } = context.device,
    code = [skyWgsl, houseKindsWgsl, `const HAIL_HURTS: f32 = ${hailHurts};`, houseWgsl, hailWgsl].join('\n'),
    pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: context.device.createShader(code).gpu, entryPoint: 'storm_hail' },
    }),
    // GPUBufferUsage values as numbers: the globals are not in this build's types.
    now = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    houses = gpu.createBuffer({ size: townHouses.byteLength, usage: 0x80 | 0x08 }),
    struck = gpu.createBuffer({ size: 16 * townSize, usage: 0x80 | 0x08 | 0x04 }),
    staging = gpu.createBuffer({ size: 16 * townSize, usage: 0x01 | 0x08 }),
    group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ buffer: now }, { buffer: houses }, { buffer: struck }, rain, sampler].map(
        (resource, binding) => ({ binding, resource }),
      ),
    });
  gpu.queue.writeBuffer(houses, 0, townHouses);
  let bag: readonly StormKind[] = [],
    drawn: Storm = firstStorm,
    // The same with where the hand has put it.
    storm = drawn,
    gone = 0,
    since = 0,
    going = false,
    warned: number | undefined,
    note: string | undefined,
    grip: ViewPoint | undefined,
    hail = false,
    tally: HailTally = { hit: 0, ready: 0 },
    // Said once, when the houses have been counted after the last hail.
    outcome: string | undefined,
    // Seconds of storm at that moment.
    ended = 0,
    reading = false,
    copied = false,
    read = 0,
    cleared = true,
    begins = 0,
    disposed = false;
  const begin = (next: Storm) => {
      drawn = storm = next;
      gone = since = read = 0;
      going = false;
      warned = note = grip = outcome = undefined;
      tally = { hit: 0, ready: 0 };
      cleared = true;
      begins++;
    },
    // The town opens again once the storm is past.
    cover = () =>
      warned === undefined
        ? 0
        : outcome === undefined
          ? coverAt(since - warned)
          : Math.max(0, 1 - (since - ended) / 2);
  return {
    restart: () => begin(drawn),
    trigger(event: string) {
      if (event === 'next') {
        const next = drawStorm(bag, Math.random);
        ({ bag } = next);
        begin(next.storm);
      } else if (event === 'warn' && !going) {
        note = 'No storm is on its way yet. Turn the beam first.';
      } else if (event === 'warn' && !stormPast(storm, gone)) {
        warned ??= since;
      }
    },
    /** The hand on the storm at a place in km; it lets go without one. */
    hold(at: ViewPoint | undefined) {
      if (!at) {
        grip = undefined;
        return;
      }
      const foot = stormFoot(storm, gone);
      grip ??= { x: foot.x - at.x, y: foot.y - at.y };
      const to = { x: at.x + grip.x, y: at.y + grip.y },
        // It stays where the radar can hear it.
        share = Math.min(1, (rainReach - 6) / Math.hypot(to.x, to.y));
      storm = {
        ...storm,
        east: storm.east + share * to.x - foot.x,
        south: storm.south + share * to.y - foot.y,
      };
    },
    /** What rains in it now. */
    cells: () => stormAt(storm, gone).cells,
    advance(seconds: number, turning: boolean, params: Readonly<Record<string, number>>) {
      if (turning && !going) {
        going = true;
        note = undefined;
      }
      hail = params.hail! > 0;
      if (going) {
        since += seconds;
        if (!grip) {
          gone += stormPace * params.wind! * seconds;
        }
      }
      gpu.queue.writeBuffer(now, 0, new Float32Array([stormTown.east, stormTown.south, seconds, cover()]));
    },
    count(encoder: GPUCommandEncoder) {
      if (cleared) {
        encoder.clearBuffer(struck);
        cleared = false;
      }
      if (!going || outcome !== undefined) {
        return;
      }
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(townSize / 32));
      pass.end();
      const past = stormPast(storm, gone);
      if (!reading && (past || since - read >= counts)) {
        encoder.copyBufferToBuffer(struck, 0, staging, 0, 16 * townSize);
        copied = true;
        read = since;
      }
    },
    /** Reads what `count` has copied, once that is submitted. */
    listen() {
      if (!copied) {
        return;
      }
      copied = false;
      reading = true;
      const issued = begins,
        at = since,
        past = stormPast(storm, gone);
      staging.mapAsync(0x01).then(
        () => {
          reading = false;
          if (disposed) {
            return;
          }
          const seen = new Float32Array(staging.getMappedRange().slice(0));
          staging.unmap();
          if (issued !== begins) {
            return;
          }
          let [hit, ready] = [0, 0];
          for (let k = 0; k < townSize; k++) {
            if (seen[4 * k]! > 0) {
              hit++;
              ready += seen[4 * k + 1] ? 0 : 1;
            }
          }
          tally = { hit, ready, first: tally.first ?? (hit ? at : undefined) };
          if (past) {
            ended = since;
            outcome = stormVerdict(tally, warned, { kind: storm.kind, hail });
          }
        },
        () => {
          reading = false;
        },
      );
    },
    picture(showers: readonly StormCloud[]): StormPicture {
      const { cells, clouds } = stormAt(storm, gone),
        bolt = boltAt(since),
        [, , core] = cells;
      return {
        clouds: [...clouds, ...showers],
        cover: cover(),
        bolt: {
          ...bolt,
          // Somewhere under its heart, and none before it has grown.
          light: core!.share > 0.7 ? bolt.light : 0,
          x: core!.east + 5 * Math.sin(3 * bolt.seed),
          y: core!.south + 5 * Math.cos(5 * bolt.seed),
        },
        houses,
        struck,
        reading: {
          foot: stormFoot(storm, gone),
          note:
            note ??
            (tally.hit ? hailWord(tally) : warned === undefined ? undefined : coverWord(since - warned)),
          outcome,
        },
      };
    },
    dispose() {
      disposed = true;
      [now, houses, struck, staging].forEach((item) => item.destroy());
    },
  };
}
