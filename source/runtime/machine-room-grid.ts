import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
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
import { machineRoomView, type MachineRoomReading } from '../model/two-machines-scene';
import type { GridAdapter } from './grid-webgpu';
import { createRoomAir, type RoomOnChip } from './room-air';
import type { WebGpuContext } from './webgpu-context';

/** What draws the room (runtime/field-machine-room.ts). Borrowed until the grid's next advance. */
export type MachineRoomPicture = Readonly<{
  /** °C and speed in each cell, and the ribbons that drift with them. */
  air: GPUBuffer;
  trails: GPUBuffer;
  summer: boolean;
  /** Scene seconds, for what flickers. */
  time: number;
  wanted: number;
  /** °C of the floor's water in and back, of the propane pipes, and of the boards. */
  water: readonly [number, number];
  pipes: readonly [number, number];
  boards: number;
  /** How fast the fans in the garden and on the roof turn, and how far each has. */
  fans: readonly [number, number];
  turned: readonly [number, number];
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
    turned: readonly [number, number] = [0, 0],
    fans: readonly [number, number] = [0, 0],
    pipes: readonly [number, number] = [20, 20],
    /** Seconds since a machine was last switched, and what each gave last for a kWh of electricity. */
    ran = 0,
    cop: MachineRoomReading['cop'] = {},
    /** The readings, a little behind. */
    slow!: Record<'head' | 'feels' | 'feet' | 'moves' | 'electric', number>;
  const alive = () => {
      if (disposed) {
        throw Error(`Grid '${node.id}' is disposed`);
      }
    },
    weather = () => ({ ...weatherOf(current.grid.params), runs }),
    tells = () => {
      const news = air.news(),
        { machine, electric } = room.flows;
      return {
        head: news.head,
        feels: felt(room, news),
        feet: news.ankles,
        moves: Math.abs(machine),
        electric,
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
      turned = [0, 0];
      fans = [0, 0];
      pipes = [room.surface.sides, room.surface.sides];
      cop = {};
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
    turned = [turned[0] + 11 * fans[0] * seconds, turned[1] + 11 * fans[1] * seconds];
    if (runs === 'unit' && reading) {
      const coil = reading.heating ? reading.condenser : reading.evaporator;
      pipes = [coil.pipes.compressor.temperature, coil.pipes.valve.temperature];
    } else {
      const rests = room.surface.sides;
      pipes = [pipes[0] + 0.1 * by * (rests - pipes[0]), pipes[1] + 0.1 * by * (rests - pipes[1])];
    }
    ran += seconds;
    // The readings still follow the machine before, and a compressor that stands leaves nothing to divide by.
    if (runs && ran > 4 * follows && slow.electric > 0.1) {
      cop = { ...cop, [runs]: slow.moves / slow.electric };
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
        time: since,
        wanted: now.wanted,
        water: [supply, back] as const,
        pipes,
        boards: room.surface.floor,
        fans,
        turned,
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
          cop,
          floor: room.surface.floor,
          wall: room.surface.left,
          glass: room.surface.glass,
          water: supply,
          dew: dewPoint(now.moisture),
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
