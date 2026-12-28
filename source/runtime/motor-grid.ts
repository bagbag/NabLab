import type { GridFieldObject } from '../model/field-document';
import { gridLattice } from '../model/grid-field';
import {
  fanDrag,
  lampGlow,
  lampWatts,
  motorAtRest,
  motorSlowdown,
  motorTurns,
  runMotor,
  sceneMachine,
  type Supply,
} from '../model/motor';
import {
  fieldGrid,
  fieldShares,
  machineScale,
  magnetPotential,
  readFields,
  type MachineFields,
} from '../model/motor-field';
import fieldsFile from '../model/motor-fields.bin?url';
import type { GridAdapter } from './grid-webgpu';
import type { WebGpuContext } from './webgpu-context';

/** Watts of the machine as it runs, over about the last second of the picture, and its turns a minute. */
export type MotorReading = Readonly<{
  hand: number;
  battery: number;
  lamps: number;
  fan: number;
  lost: number;
  rpm: number;
}>;
/** What draws the machine (runtime/field-motor.ts) and its readout. Borrowed until the grid's next advance. */
export type MotorPicture = Readonly<{
  angle: number;
  /** Seconds since the start. */
  time: number;
  /** Lamps on each coil, or -1 on the battery. */
  lamps: number;
  lines: boolean;
  /** Ampere-turns of each coil, and what has come through it, in steps of the marks that show it. */
  currents: readonly [number, number, number];
  passed: readonly [number, number, number];
  /** How brightly each coil's lamps are lit, 0 to 1. */
  glow: readonly [number, number, number];
  /** Where the hand took hold of the magnet, and where it is by now. */
  hand: Readonly<{ took: number; now: number }> | undefined;
  /** What iron and coils add to A at each node of `fieldGrid`. */
  added: Float32Array<ArrayBuffer>;
  reading: MotorReading;
}>;

let kept: Promise<MachineFields> | undefined,
  /** Whether a machine can be made without waiting for its file. */
  loaded = false;
export const motorFieldsLoaded = () => loaded;
/** The solved fields, fetched once. */
export function loadMotorFields(): Promise<MachineFields> {
  return (kept ??= fetch(fieldsFile)
    .then(async (answer) => {
      if (!answer.ok) {
        throw Error(`The machine's fields did not load (${answer.status})`);
      }
      const fields = readFields(await answer.arrayBuffer());
      loaded = true;
      return fields;
    })
    .catch((error) => {
      // The next scene with a machine tries again.
      kept = undefined;
      throw error;
    }));
}

const /** Set: marks that go by for each coulomb through a wire. Fewer would hardly stir, more would seem to go backwards. */
  marks = 200,
  /** Set: seconds in which the hand's grip follows the pointer, which comes in jerks; and how close to the middle it cannot turn. */
  follow = 0.05,
  dead = 2 / (machineScale * 1000),
  /** Beyond a quarter turn ahead the hand slips. */
  furthest = Math.PI / 2;
const still: MotorReading = { hand: 0, battery: 0, lamps: 0, fan: 0, lost: 0, rpm: 0 };
const nearest = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

/**
 * An electric machine as a grid. The CPU turns the magnet and moves the currents, a dozen numbers in all; the field is a sum
 * of six solved ones (model/motor-field.ts). The grid's nodes publish the flux density in tesla.
 */
export function createMotorAdapter(
  context: WebGpuContext,
  node: GridFieldObject,
  fields: MachineFields,
): GridAdapter {
  const { gpu } = context.device,
    { nodes: wide, cell } = fieldGrid,
    added = new Float32Array(wide ** 2),
    /** The magnet alone, its north side to the right and down. */
    [right, down] = [0, Math.PI / 2].map((angle) =>
      added.map((_, i) =>
        magnetPotential(
          angle,
          ((i % wide) - (wide - 1) / 2) * cell,
          (Math.floor(i / wide) - (wide - 1) / 2) * cell,
        ),
      ),
    );
  let current = node,
    disposed = false,
    time = 0,
    state = motorAtRest(),
    passed: [number, number, number] = [0, 0, 0],
    /** In the magnet's own turn count: where it was taken, where the hand is and where the pointer has got to. */
    hand: { took: number; now: number; to: number; pointer: number } | undefined,
    reading = still,
    /** What the sum was last made for, and where it was last published. */
    summed: readonly number[] = [],
    written: Readonly<{ of: readonly number[]; outputs: GPUBuffer; offset: number }> | undefined;
  const alive = () => {
    if (disposed) {
      throw Error(`Grid '${node.id}' is disposed`);
    }
  };
  const nodes = (): readonly [number, number] => {
    const { nx, ny } = gridLattice(current.grid, current.frame);
    return [nx, ny];
  };
  const supply = (): Supply => {
    const { battery, volts, lamps } = current.grid.params;
    return battery ? { kind: 'battery', volts } : { kind: 'lamps', lamps };
  };
  const begin = () => {
    state = motorAtRest(Math.PI / 6);
    passed = [0, 0, 0];
    hand = undefined;
    reading = still;
  };
  begin();
  const sum = () => {
    const shares = fieldShares(
      state.angle,
      state.currents.map((amperes) => amperes * motorTurns),
    );
    if (shares.every((share, way) => share === summed[way])) {
      return;
    }
    summed = shares;
    const [a, b, c, d, e, f] = fields,
      [ka, kb, kc, kd, ke, kf] = shares;
    for (let i = 0; i < added.length; i++) {
      added[i] = ka * a[i] + kb * b[i] + kc * c[i] + kd * d[i] + ke * e[i] + kf * f[i];
    }
  };
  /** The flux density at each node of the grid, T. */
  const publish = () => {
    const [nx, ny] = nodes(),
      values = new Float32Array(nx * ny),
      [c, s] = [Math.cos(state.angle), Math.sin(state.angle)],
      potential = added.map((value, i) => value + c * right[i] + s * down[i]);
    for (let j = 1; j < Math.min(wide, ny) - 1; j++) {
      for (let i = 1; i < Math.min(wide, nx) - 1; i++) {
        const at = j * wide + i,
          across = potential[at + 1] - potential[at - 1],
          along = potential[at + wide] - potential[at - wide];
        values[j * nx + i] = Math.sqrt(across * across + along * along) / (2 * cell);
      }
    }
    return values;
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes, world) => {
    alive();
    return () => {
      const poke = pokes.at(-1);
      if (!poke?.holds) {
        hand = poke ? undefined : hand;
        return;
      }
      const c = Math.cos(world.rotation),
        s = Math.sin(world.rotation),
        dx = (poke.x - world.x) / world.size,
        dy = (poke.y - world.y) / world.size,
        perWorld = current.grid.size * fieldGrid.cell,
        x = (c * dx + s * dy) * perWorld,
        y = (c * dy - s * dx) * perWorld,
        pointer = Math.atan2(y, x),
        apart = Math.hypot(x, y);
      if (!hand) {
        // Wherever the hand is put down, it takes the magnet as it stands.
        const took = nearest(pointer - state.angle),
          at = state.angle + took;
        hand = { took, now: at, to: at, pointer };
      } else if (apart > dead) {
        hand.to += nearest(pointer - hand.pointer);
        hand.pointer = pointer;
      }
    };
  };
  return {
    id: node.id,
    get definition() {
      return current.grid;
    },
    slice: 1 / 120,
    get time() {
      return time;
    },
    get nodes() {
      return nodes();
    },
    band: 0,
    halted: false,
    get since() {
      return time;
    },
    crank: undefined,
    cruise: undefined,
    flown: 0,
    chain: undefined,
    atoms: undefined,
    get motor(): MotorPicture {
      const { battery, lamps, lines } = current.grid.params,
        [a, b, c] = state.currents,
        [ga, gb, gc] = lampWatts(state).map((watts) => lampGlow(watts / Math.max(1, lamps)));
      return {
        angle: state.angle,
        time,
        lamps: battery ? -1 : lamps,
        lines: lines === 1,
        currents: [a * motorTurns, b * motorTurns, c * motorTurns],
        passed,
        glow: [ga, gb, gc],
        hand: hand && { took: state.angle + hand.took, now: hand.now },
        added,
        reading,
      };
    },
    fits: ({ grid }) => grid.solver === 'motor',
    update(next) {
      alive();
      current = next;
    },
    reserve: async () => alive(),
    release: () => undefined,
    prepareMedium: async () => alive(),
    mediumReady: () => true,
    planHeat: () => ({ apply: false, remap: false }),
    prepareAdvance: async () => alive(),
    preparePokes,
    poke: (pokes, world) => preparePokes(pokes, world)(),
    restart() {
      alive();
      time = 0;
      begin();
    },
    advance(seconds, outputs, offset) {
      alive();
      time += seconds;
      // In pieces of at most a frame, in which the hand goes on evenly.
      const pieces = Math.ceil(seconds * 60 - 1e-6),
        before = { ...state.energy },
        feeds = supply();
      for (let k = 0; k < pieces; k++) {
        const shown = seconds / pieces,
          real = shown / motorSlowdown;
        let speed = 0;
        if (hand) {
          const held = state.angle + hand.took;
          hand.to = Math.max(held - furthest, Math.min(held + furthest, hand.to));
          speed = ((hand.to - hand.now) * -Math.expm1(-shown / follow)) / real;
        }
        runMotor(state, sceneMachine, feeds, real, {
          hand: hand && { angle: hand.now - hand.took, speed },
          load: feeds.kind === 'battery' ? fanDrag * state.speed ** 2 : 0,
        });
        if (hand) {
          hand.now += speed * real;
        }
        for (const coil of [0, 1, 2] as const) {
          passed[coil] = (passed[coil] + marks * state.currents[coil] * real) % 1;
        }
      }
      if (seconds > 0) {
        const { energy } = state,
          share = -Math.expm1(-seconds),
          watts = (key: keyof typeof energy) => ((energy[key] - before[key]) * motorSlowdown) / seconds,
          near = (old: number, now: number) => old + share * (now - old);
        reading = {
          rpm: near(reading.rpm, (state.speed * 30) / Math.PI),
          hand: near(reading.hand, watts('hand')),
          battery: near(reading.battery, watts('battery')),
          lamps: near(reading.lamps, watts('lamps')),
          fan: near(reading.fan, watts('load')),
          lost: near(reading.lost, watts('wire') + watts('friction')),
        };
      }
      sum();
      if (written?.of !== summed || written.outputs !== outputs || written.offset !== offset) {
        written = { of: summed, outputs, offset };
        gpu.queue.writeBuffer(outputs, 4 * offset, publish());
      }
      return pieces;
    },
    body: () => undefined,
    inspect() {
      throw Error('An electric machine keeps no state on the GPU');
    },
    dispose() {
      disposed = true;
    },
  };
}
