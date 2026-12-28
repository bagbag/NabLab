import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import { propaneAt, type HeatPumpReading } from '../model/heat-pump';
import {
  airNews,
  dewPoint,
  felt,
  floorWater,
  machineKinds,
  machineRoom,
  machineSlice,
  settledRoom,
  stepMachines,
  type MachineKind,
  type MachineRoom,
  type Machines,
  type RoomWeather,
} from '../model/two-machines';
import { machineRoomView, type LoopReading, type MachineRoomReading } from '../model/two-machines-scene';
import type { GridAdapter } from './grid-webgpu';
import { createLoops } from './machine-loop';
import { createRoomAir, type RoomOnChip } from './room-air';
import type { WebGpuContext } from './webgpu-context';

/** What draws the room (runtime/field-machine-room.ts). Borrowed until the grid's next advance. */
export type MachineRoomPicture = Readonly<{
  /** °C and speed in each cell, and the ribbons that drift with them. */
  air: GPUBuffer;
  trails: GPUBuffer;
  summer: boolean;
  wanted: number;
  /** °C of the floor's water in and back, and of the boards. */
  water: readonly [number, number];
  boards: number;
  /** °C of the middle of the screed. */
  screed: number;
  /** How fast the fans in the garden and on the roof turn. */
  fans: readonly [number, number];
  /** Of each machine in turn what machine-cutaway.wgsl reads: its slots, then its loop; and its parcels. */
  machines: readonly Readonly<{ slots: readonly number[]; tells: Float32Array; specks: Float32Array }>[];
  /** 0 while hours go by in a moment: then nobody could follow the air. */
  calm: number;
  reading: MachineRoomReading;
}>;

/** So much faster the hours go by, and slices that a frame never owes more of. */
const hurry = 45,
  mostSlices = 16,
  /** Scene seconds in which the floor and the walls live through six hours. */
  hours = (6 * 3600) / 60,
  /** Seconds that it takes the readings to follow. */
  follows = 0.5;

const weatherOf = ({
  season,
  outside,
  wanted,
  sun,
  moisture,
}: Readonly<Record<string, number>>): RoomWeather => ({
  heating: season < 0.5,
  outside,
  wanted,
  sun,
  moisture,
});

/** What the labels at the parts and the diagram tell of a machine that runs. */
function loopReading(
  room: Machines,
  kind: MachineKind,
  now: HeatPumpReading,
  intake: number,
  weather: RoomWeather,
): LoopReading {
  const { condenser, evaporator, heating } = now,
    { supply, back } = floorWater(room, weather);
  return {
    heating,
    pressure: [evaporator.pressure, condenser.pressure],
    boils: [evaporator.boiling, condenser.boiling],
    suction: {
      celsius: propaneAt(evaporator.pressure, now.suction).temperature,
      enthalpy: now.suction,
    },
    discharge: { celsius: now.discharge.temperature, enthalpy: now.discharge.enthalpy },
    beforeValve: {
      celsius: propaneAt(condenser.pressure, now.beforeValve).temperature,
      enthalpy: now.beforeValve,
    },
    flash: Math.max(0, now.flash.vapour),
    opening: room.machine[kind].valve,
    flow: 1000 * machineRoom.size * now.compressorFlow,
    turns: room.machine[kind].speed,
    leaves: kind === 'floor' ? [back, supply] : [intake, now.leaving.indoor],
    drips: 60 * room.flows.dries,
  };
}

/**
 * A room and its two machines as a grid: machines, water and surfaces on the processor, the air on the graphics chip, which
 * tells them how warm it is a few frames late. The grid's nodes publish the mean temperature of the air at their height.
 */
export async function createMachineRoomAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
): Promise<GridAdapter> {
  const air: RoomOnChip = await createRoomAir(context);
  let current = node,
    disposed = false,
    room!: Machines,
    start: Readonly<{ key: string; room: MachineRoom }> | undefined,
    runs: MachineKind | undefined,
    time = 0,
    since = 0,
    owed = 0,
    /** Scene seconds of the six hours that are still to come, and those lived through. */
    ahead = 0,
    lived = 0,
    calm = 1,
    fans: readonly [number, number] = [0, 0],
    loops!: ReturnType<typeof createLoops>,
    /** Of each machine how far fan, compressor and pump have turned, and metres that the water has gone. */
    moved: Record<MachineKind, [fan: number, compressor: number, pump: number, water: number]>,
    /** Water on the wall unit's coil, 0 to 1, how far its drops have run, and °C of the air it blows. */
    wet = 0,
    drips = 0,
    blown = 0,
    /** Seconds since a machine was last switched, and what each gave last for a kWh of electricity. */
    ran = 0,
    cop: MachineRoomReading['cop'] = {},
    told: MachineRoomReading['loops'] = {},
    /** The readings, a little behind. */
    slow!: Record<'head' | 'feels' | 'feet' | 'moves' | 'electric' | 'outdoors' | 'moist' | 'brings', number>;
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    weather = () => ({ ...weatherOf(current.grid.params), runs }),
    tells = () => {
      const news = air.news(),
        { machine, electric, outdoors, moist, brings } = room.flows;
      return {
        head: news.head,
        feels: felt(room, news),
        feet: news.ankles,
        moves: Math.abs(machine),
        electric,
        outdoors: Math.abs(outdoors),
        moist: Math.abs(moist),
        brings: Math.abs(brings),
      };
    },
    begin = () => {
      const now = weatherOf(current.grid.params),
        key = JSON.stringify(now);
      // Minutes of air: worked out once for the same weather.
      if (start?.key !== key) {
        start = { key, room: settledRoom(now) };
      }
      const settled = structuredClone(start.room);
      room = settled;
      air.fill(settled.air, airNews(settled.air));
      runs = undefined;
      time = 0;
      since = 0;
      owed = 0;
      ahead = 0;
      lived = 0;
      calm = 1;
      fans = [0, 0];
      loops = createLoops(room.machine);
      moved = { floor: [0, 0, 0, 0], unit: [0, 0, 0, 0] };
      wet = 0;
      drips = 0;
      blown = airNews(settled.air).intake;
      cop = {};
      told = {};
      slow = tells();
    };
  begin();
  const nodes = () => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny] as const;
  };
  const publish = () => {
    const [nx, ny] = nodes(),
      { left, right, top, bottom } = machineRoomView.shows,
      values = new Float32Array(nx * ny),
      rows = air.rows(),
      { width, height } = machineRoom;
    for (let j = 0; j < ny; j++) {
      const y = top - ((j + 0.5) / ny) * (top - bottom);
      for (let i = 0; i < nx; i++) {
        const x = left + ((i + 0.5) / nx) * (right - left);
        values[j * nx + i] =
          x > 0 && x < width && y > 0 && y < height
            ? rows[Math.min(rows.length - 1, Math.floor((y / height) * rows.length))]
            : current.grid.params.outside;
      }
    }
    return values;
  };
  /** What follows the machines and the air in the picture. */
  const show = (seconds: number) => {
    const now = tells(),
      { reading } = room,
      by = 1 - Math.exp(-seconds / follows);
    for (const key of Object.keys(slow) as (keyof typeof slow)[]) {
      slow[key] += by * (now[key] - slow[key]);
    }
    const speeds = machineKinds.map((kind) =>
      runs === kind ? Math.min(1, 0.3 + room.machine[kind].speed / 90) : 0,
    );
    fans = [fans[0] + by * (speeds[0] - fans[0]), fans[1] + by * (speeds[1] - fans[1])];
    machineKinds.forEach((kind, k) => {
      const turns = runs === kind ? room.machine[kind].speed : 0,
        by = [11 * fans[k], turns / 5, 9 * fans[k], 0.35 * fans[k]];
      moved[kind].forEach((value, n) => (moved[kind][n] = value + by[n] * seconds));
    });
    if (runs && reading) {
      loops[runs].advance(reading, seconds);
      told = { ...told, [runs]: loopReading(room, runs, reading, air.news().intake, weather()) };
      if (runs === 'unit') {
        blown += by * (reading.leaving.indoor - blown);
      }
    }
    // A few tenths of a gram a second wet the whole coil within some seconds; what stands on it dries slowly.
    wet +=
      (1 - Math.exp(-seconds / (room.flows.dries > 0.01 ? 4 : 30))) *
      (Math.min(1, room.flows.dries / 0.15) - wet);
    drips += (0.1 + Math.min(1, room.flows.dries / 0.3)) * Number(room.flows.dries > 0.01) * seconds;
    ran += seconds;
    // The readings still follow the machine before, and a compressor that stands leaves nothing to divide by.
    if (runs && ran > 4 * follows && slow.electric > 0.1) {
      cop = { ...cop, [runs]: slow.brings / slow.electric };
    }
    calm += (1 - Math.exp(-seconds / 0.25)) * (Number(ahead <= 0) - calm);
    air.show(seconds, {
      machine: runs === 'unit' ? 2 : runs === 'floor' ? 1 : 0,
      fans,
      leaves: reading?.leaving.outdoor ?? current.grid.params.outside,
      cold: room.surface.glass < air.news().mean - 1,
    });
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: machineSlice,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return since;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get machineRoom() {
      const now = weather(),
        { supply, back } = floorWater(room, now);
      return {
        ...air.picture,
        summer: !now.heating,
        wanted: now.wanted,
        water: [supply, back] as const,
        boards: room.surface.floor,
        screed: room.screed,
        fans,
        machines: machineKinds.map((kind, k) => {
          const [fan, compressor, pump, run] = moved[kind];
          return {
            // As machine-cutaway.wgsl names them.
            slots: [
              Math.min(1, fans[k] / 0.3),
              fan,
              compressor,
              pump,
              room.machine[kind].valve,
              Number(now.heating),
              run,
              supply,
              back,
              wet,
              drips,
              fans[k],
            ],
            tells: loops[kind].tells,
            specks: loops[kind].specks,
          };
        }),
        calm,
        reading: {
          runs,
          heating: now.heating,
          minutes: lived,
          hurries: ahead > 0,
          wanted: now.wanted,
          head: slow.head,
          feels: slow.feels,
          feet: slow.feet,
          moves: slow.moves,
          electric: slow.electric,
          outdoors: slow.outdoors,
          moist: slow.moist,
          metal: runs ? slow.brings - slow.moves - (runs === 'unit' ? slow.moist : 0) : 0,
          cop,
          loops: told,
          outside: now.outside,
          screed: room.screed,
          back,
          toFloor: room.flows.toFloor,
          floor: room.surface.floor,
          wall: room.surface.left,
          glass: room.surface.glass,
          water: supply,
          dew: dewPoint(now.moisture),
          blown: runs === 'unit' ? blown : undefined,
        },
      };
    },
    fits: ({ grid }) => grid.solver === 'machine-room',
    update(next) {
      alive();
      const other = next.grid.params.season !== current.grid.params.season;
      const before = JSON.stringify(weatherOf(current.grid.params));
      current = next;
      if (other) {
        begin();
      } else if (JSON.stringify(weatherOf(next.grid.params)) !== before) {
        // Only what both machines gave in the same weather can be compared.
        cop = {};
        ran = 0;
      }
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes: () => () => undefined,
    poke: () => undefined,
    trigger(event) {
      alive();
      if (event === 'hours') {
        ahead = hours;
      } else if (event === 'unit' || event === 'floor') {
        runs = runs === event ? undefined : event;
        ran = 0;
      }
    },
    restart() {
      alive();
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      since += seconds;
      const extra = Math.min(ahead, (hurry - 1) * seconds),
        due = Math.min(mostSlices, owed + (seconds + extra) / machineSlice),
        slices = Math.floor(due);
      owed = due - slices;
      // What a slow machine leaves out is still to come of the hours.
      ahead = ahead > 0 ? Math.max(0, ahead - Math.min(slices * machineSlice, seconds + extra)) : 0;
      lived += slices * machineSlice;
      time += slices * machineSlice;
      const now = weather();
      air.run(slices, () => stepMachines(room, now, air.news(), machineSlice));
      if (seconds > 0) {
        show(seconds);
      }
      context.device.gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      return slices;
    },
    body: () => undefined,
    inspect() {
      alive();
      const { air: cells, told, shown, trails } = air.inspect();
      return {
        current: cells,
        previous: shown,
        third: trails,
        meanSquare: told,
        medium: cells,
        mediumStride: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        air.dispose();
      }
    },
  };
}
